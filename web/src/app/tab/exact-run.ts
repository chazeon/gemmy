import { signal } from "@preact/signals-core";
import { type SceneConfig } from "@/build/config/config";
import { type CompileRange } from "@/build/engine/compile-range";
import { type DrawingStore } from "@/build/engine/drawing-store";
import { translationAt } from "@/build/engine/run-types";
import { type RangeAcknowledgement, type RunRange } from "@/build/motion/run-protocol";
import { type RuleIds } from "@/core/model/session";
import { CheckpointCache } from "@/view/draw-data/checkpoint-cache";
import { ExactNames } from "@/view/draw-data/exact-names";
import { ExactStore, type ExactTables } from "@/view/draw-data/exact-store";
import { RangeInstaller } from "@/view/draw-data/range-install";
import { restyle } from "@/view/draw-data/range-paint";
import { type RunPublication } from "@/view/draw-data/run-publication";
import { createSlotLayout, joinLayout } from "@/view/draw-data/slot-layout";
import { acquireVisibleSolids } from "@/view/draw-data/solid-slots";
import { addExactRange, bindExactSource, type ExactRange } from "@/view/playback/exact-blocks";

interface ExactPicture {
  store: ExactStore;
  styleRevision: number;
  publication: RunPublication;
  layout?: RunPublication["layout"];
}

interface Revision {
  kind: RunRange["header"]["kind"];
  blocks: Set<Block>;
  picture: ExactPicture;
}

interface Block {
  from: number;
  to: number;
  liveFrames: number;
  revision: Revision;
  tables: ExactTables;
}

type Layout = RunPublication["layout"];
const LAYOUT_FRAMES = 256;
// One byte budget for all tabs; a dead block releases its entry before its revision goes away.
const heldBlocks = new CheckpointCache<Block>(16 * 1024 * 1024);

interface LayoutWindow {
  start: number;
  picture: ExactPicture;
  layout: Layout;
  blocks: Map<Block, boolean>;
  retired?: boolean;
}

interface InstallInput {
  reply: RunRange;
  installed?: RangeAcknowledgement;
  ids: RuleIds;
  topologyRevision: number;
  current: () => boolean;
  look: () => { config: SceneConfig; styleRevision: number };
  ready: (publication: RunPublication, installed?: RangeAcknowledgement) => void;
}

// Owns frame coverage and the active layout across exact revisions.
export class ExactRun {
  private readonly names = new ExactNames();
  private readonly installer = new RangeInstaller();
  private readonly revisions = new Map<number, Revision>();
  private readonly exact: (Block | undefined)[] = [];
  readonly coverage = signal<readonly ExactRange[]>([]);
  // The active layout draws while the spare is built in slices. A request activates only after its slots are ready.
  private active?: { block: Block; frame: number; window: LayoutWindow };
  private spare?: LayoutWindow;
  private requested?: {
    block: Block;
    frame: number;
    show: (publication?: RunPublication) => void;
    installed: RangeAcknowledgement[];
  };
  // Coverage can have gaps. The prefix ends at the first missing frame.
  private prefix = 0;
  private playing = false;
  // The seek borrows the last drawn records until the target positions have been on screen for a draw.
  private seek?: { frame: number; recordsK: number; waiting: boolean };

  constructor(
    private readonly frames: DrawingStore,
    request: (frame: number, seek: boolean) => void,
    private openingLayout: Layout | undefined,
  ) {
    bindExactSource(frames, { blocks: () => this.coverage.value, request });
  }

  add({ reply, installed, ids, topologyRevision, current, look, ready }: InstallInput): void {
    const { tags, header, from, to } = reply;
    let revision = this.revisions.get(tags.configRevision);
    if (revision === undefined) {
      const store = new ExactStore(header, this.frames, this.names);
      revision = {
        kind: header.kind,
        blocks: new Set(),
        picture: this.picture(store, { ...tags, ruleIds: ids, topologyRevision }, look().styleRevision),
      };
      this.revisions.set(tags.configRevision, revision);
    }
    this.installer.enqueue(
      () => {
        if (!current() || (reply.publisher < 0 && this.exact[from]?.revision === revision)) {
          installed?.();
          return true;
        }
        this.installBlock(revision, reply, look);
        ready(revision.picture.publication, installed);
        this.warm();
        return true;
      },
      installed !== undefined && to === from + 1,
      installed,
    );
  }

  private picture(
    store: ExactStore,
    {
      read,
      configRevision,
      ruleIds,
      topologyRevision,
    }: Pick<RunPublication, "read" | "configRevision" | "ruleIds" | "topologyRevision">,
    styleRevision: number,
  ): ExactPicture {
    const picture: ExactPicture = {
      store,
      styleRevision,
      publication: {
        read,
        configRevision,
        ruleIds,
        topologyRevision,
        store,
        loaded: null,
        get frames() {
          return store.metadata.frameCount;
        },
        get styleRevision() {
          return picture.styleRevision;
        },
        get layout() {
          return picture.layout!;
        },
        exactSample: (frame) => this.sample(configRevision, frame),
      },
    };
    return picture;
  }

  // Adopt the transferred columns, then move frame ownership. Active records may outlive the coverage switch.
  private installBlock(revision: Revision, reply: RunRange, look: InstallInput["look"]): void {
    const { from, to } = reply;
    const { store } = revision.picture;
    const block: Block = { from, to, revision, liveFrames: to - from, tables: store.adopt(reply) };
    if (reply.delta.held !== undefined) heldBlocks.put(block, reply.delta.held);
    const { config, styleRevision } = look();
    if (styleRevision !== reply.tags.styleRevision)
      restyle(store, config, { kind: revision.kind, blocks: [block.tables] });
    if (revision.blocks.size === 0) revision.picture.styleRevision = styleRevision;
    revision.blocks.add(block);
    for (let frame = from; frame < to; frame++) {
      const previous = this.exact[frame];
      if (previous !== undefined && --previous.liveFrames === 0 && previous !== this.active?.block) this.drop(previous);
      this.exact[frame] = block;
    }
    while (this.exact[this.prefix] !== undefined) this.prefix++;
    this.coverage.value = addExactRange(this.coverage.peek(), [from, to]);
  }

  restyle(
    styleRevision: number,
    config: (publication: RunPublication) => SceneConfig,
    ready: (held?: RunPublication) => void,
  ): void {
    this.afterPending(() => {
      for (const revision of this.revisions.values()) {
        const { picture, kind, blocks } = revision;
        if (picture.styleRevision === styleRevision) continue;
        const { store, replacements } = picture.store.forkPaint(blocks.values().map(({ tables }) => tables));
        restyle(store, config(picture.publication), { kind, blocks: replacements.values() });
        for (const block of blocks) block.tables = replacements.get(block.tables)!;
        revision.picture = this.picture(store, picture.publication, styleRevision);
      }
      this.repaintHeld(ready);
    });
  }

  // A seek can keep drawing an earlier block even after the paint for that block is ready.
  private repaintHeld(ready: (held?: RunPublication) => void): void {
    const active = this.active;
    if (
      this.seek === undefined ||
      active === undefined ||
      active.window.retired ||
      active.window.picture === active.block.revision.picture
    ) {
      ready();
      return;
    }
    const { block, frame } = active;
    const window = this.newWindow(block, active.window.start);
    const wanted = () => this.active === active && this.seek !== undefined && window.picture === block.revision.picture;
    const paintSteps = this.layoutSteps(window, block);
    this.installer.enqueue(() => {
      if (!wanted()) {
        ready();
        return true;
      }
      if (!paintSteps.next().done) return false;
      window.blocks.set(block, true);
      this.active = { block, frame, window };
      window.picture.layout = window.layout;
      ready(window.picture.publication);
      return true;
    });
  }

  afterPending(action: () => void): void {
    this.installer.enqueue(() => {
      queueMicrotask(action);
      return true;
    });
  }

  reject(revision: number): CompileRange[] {
    const rejected = this.revisions.get(revision);
    if (rejected === undefined) return [];
    for (const block of rejected.blocks) this.drop(block);
    this.revisions.delete(revision);
    const lost: CompileRange[] = [];
    for (let frame = 0; frame < this.exact.length; frame++) {
      if (this.exact[frame]?.revision !== rejected) continue;
      const fallback = this.previousAt(frame);
      this.exact[frame] = fallback;
      if (fallback !== undefined) fallback.liveFrames++;
      else if (lost.at(-1)?.to === frame) lost.at(-1)!.to++;
      else lost.push({ from: frame, to: frame + 1 });
    }
    if (lost.length > 0) this.rebuildCoverage();
    return lost;
  }

  private previousAt(frame: number): Block | undefined {
    let latest: Block | undefined;
    for (const { blocks } of this.revisions.values()) {
      for (const block of blocks) {
        if (
          block.from <= frame &&
          frame < block.to &&
          (latest === undefined ||
            latest.revision.picture.publication.configRevision < block.revision.picture.publication.configRevision)
        )
          latest = block;
      }
    }
    return latest;
  }

  private rebuildCoverage(): void {
    this.prefix = 0;
    while (this.exact[this.prefix] !== undefined) this.prefix++;
    const ranges: ExactRange[] = [];
    for (let from = 0; from < this.exact.length; from++) {
      if (this.exact[from] === undefined) continue;
      let to = from + 1;
      while (this.exact[to] !== undefined) to++;
      ranges.push([from, to]);
      from = to - 1;
    }
    this.coverage.value = ranges;
  }

  private drop(block: Block): void {
    heldBlocks.drop(block);
    const { revision } = block;
    revision.blocks.delete(block);
    revision.picture.store.drop(block, block.tables);
    if (this.active?.block === block) {
      revision.picture.layout = undefined;
      this.active = undefined;
    }
    if (revision.blocks.size === 0) this.revisions.delete(revision.picture.publication.configRevision);
  }

  get installedThrough(): number {
    return this.prefix;
  }

  stop(): void {
    for (const { blocks } of this.revisions.values()) for (const block of blocks) heldBlocks.drop(block);
    this.seek = undefined;
    this.installer.stop();
  }

  finishRead(): void {
    for (const { picture } of this.revisions.values()) picture.store.orderWarnings();
  }

  hasRevision(revision: number): boolean {
    return this.revisions.has(revision);
  }

  revisionAt(frame: number): number | undefined {
    return this.exact[frame]?.revision.picture.publication.configRevision;
  }

  previewSeed(frame: number) {
    const exact = this.exact[frame];
    if (exact === undefined) return;
    const { publication, store } = exact.revision.picture;
    const block = heldBlocks.get(exact);
    const bonds = exact.tables.bonds;
    const bondLengths: { key: string; rule: number; length: number }[] = [];
    for (let index = 0; index < bonds.length; index++) {
      const span = bonds.at(index, frame);
      if (span === null || span.payload.line_style === "solid" || span.run.firstLength === undefined) continue;
      const { key, rule } = bonds.record(index);
      bondLengths.push({ key, rule, length: span.run.firstLength });
    }
    if (block === undefined && bondLengths.length === 0) return;
    return {
      checkpoint: block === undefined ? undefined : { block, translation: translationAt(store.metadata, frame) },
      bondLengths,
      revision: publication.configRevision,
    };
  }

  forgetLayout(layout: RunPublication["layout"]): void {
    const window = this.active?.window;
    if (window?.layout !== layout) return;
    window.retired = true;
    window.picture.layout = undefined;
  }

  heldPicture(): RunPublication | undefined {
    const window = this.active?.window;
    if (window !== undefined && !window.retired) return window.picture.publication;
  }

  holdSeek(sample: { frame: number; recordsK?: number }, drawn: Promise<void>, resume: () => void): void {
    const seek = { frame: sample.frame, recordsK: sample.recordsK ?? this.active?.frame ?? 0, waiting: true };
    this.seek = seek;
    void drawn.then(() => {
      if (this.seek !== seek) return;
      seek.waiting = false;
      resume();
    });
  }

  present(frame: number, show: (publication?: RunPublication) => void, installed?: RangeAcknowledgement): void {
    if (this.seek !== undefined && !this.seek.waiting && this.seek.frame !== frame) this.seek = undefined;
    const k = this.frames.nearest(frame);
    const block = this.seek === undefined ? this.recordsAt(k) : k === frame ? this.exact[k] : undefined;
    if (this.requested?.block !== block) {
      for (const done of this.requested?.installed ?? []) done();
      this.requested = undefined;
    }
    if (block === undefined) {
      if (this.seek === undefined) show();
      installed?.();
      return;
    }
    const callbacks = this.requested?.installed ?? [];
    if (installed !== undefined) callbacks.push(installed);
    this.requested = { block, frame: k, show, installed: callbacks };
    if (this.seek?.waiting) return;
    const window = this.windowFor(block);
    if (
      this.seek === undefined &&
      !window.blocks.get(block) &&
      (this.active === undefined || this.active.block.from > k)
    )
      show();
    this.prepare(window, block);
  }

  private windowFor(block: Block): LayoutWindow {
    const { picture } = block.revision;
    const start = Math.floor(block.from / LAYOUT_FRAMES) * LAYOUT_FRAMES;
    for (const window of [this.active?.window, this.spare])
      if (window?.start === start && !window.retired && window.picture === picture) return window;
    const opening =
      block.from === 0 && this.openingLayout?.styleRevision === picture.styleRevision ? this.openingLayout : undefined;
    this.openingLayout = undefined;
    this.spare = this.newWindow(block, start, opening);
    return this.spare;
  }

  private newWindow({ revision: { picture } }: Block, start: number, opening?: Layout): LayoutWindow {
    const layout = opening ?? createSlotLayout(picture.store.metadata, picture.styleRevision, { ranged: true });
    return { start, picture, layout, blocks: new Map() };
  }

  private prepare(window: LayoutWindow, block: Block, ready = () => this.activate(window, block)): void {
    const { blocks } = window;
    if (blocks.has(block)) {
      if (blocks.get(block)) ready();
      return;
    }
    blocks.set(block, false);
    const steps = this.layoutSteps(window, block);
    this.installer.enqueue(
      () => {
        if (
          window.retired ||
          window.picture !== block.revision.picture ||
          block.liveFrames === 0 ||
          (window !== this.active?.window && window !== this.spare)
        )
          return true;
        if (!steps.next().done) return false;
        blocks.set(block, true);
        ready();
        return true;
      },
      !!this.requested?.installed.length && block.to === block.from + 1,
      (error) => {
        blocks.delete(block);
        const pending = this.requested;
        if (pending?.block !== block || pending.installed.length === 0) throw error;
        this.requested = undefined;
        for (const done of pending.installed) done(error);
      },
    );
  }

  private *layoutSteps(window: LayoutWindow, block: Block): Generator<void> {
    const { blocks, layout, picture } = window;
    yield* layout.build(picture.store, block.tables);
    for (const edge of [block.from, block.to]) {
      const neighbor = this.exact[edge === block.from ? edge - 1 : edge];
      if (neighbor !== undefined && blocks.get(neighbor)) yield* joinLayout(layout, edge);
    }
    const pending = this.requested;
    if (this.seek && pending?.block === block && this.active !== undefined && window !== this.active.window)
      yield* acquireVisibleSolids(layout, Math.min(pending.frame, block.to - 1));
  }

  private activate(window: LayoutWindow, block: Block): void {
    const pending = this.requested;
    if (pending?.block !== block || this.seek?.waiting) return;
    this.seek = undefined;
    this.requested = undefined;
    const before = this.active;
    const old = before?.block;
    if (old !== undefined && old !== block && old.liveFrames === 0) this.drop(old);
    if (old !== undefined && old.revision !== block.revision) old.revision.picture.layout = undefined;
    if (this.spare === window)
      this.spare = before?.window.picture === before?.block.revision.picture ? before?.window : undefined;
    this.active = { block, frame: Math.min(pending.frame, block.to - 1), window };
    block.revision.picture.layout = window.layout;
    try {
      pending.show(block.revision.picture.publication);
    } catch (error) {
      this.requested = pending;
      throw error;
    }
    for (const done of pending.installed) done();
    if (before?.block !== block || before.window !== window) this.warm();
  }

  setPlaying(playing: boolean): void {
    this.playing = playing;
    this.warm();
  }

  private warm(): void {
    if (!this.playing || this.active === undefined) return;
    const { block } = this.active;
    const next = this.exact[block.to];
    if (next?.revision === block.revision) this.prepare(this.windowFor(next), next);
  }

  private recordsAt(frame: number): Block | undefined {
    const range = this.coverage.peek().findLast(([from]) => from <= frame);
    if (range !== undefined) return this.exact[Math.min(frame, range[1] - 1)];
  }

  private sample(configRevision: number, frame: number): ReturnType<NonNullable<RunPublication["exactSample"]>> {
    const k = this.frames.nearest(frame);
    const active = this.active!;
    const { from, to } = active.block;
    // A seek from a preview can carry a record index outside this fallback block.
    const recordsK = Math.max(from, Math.min(this.seek?.recordsK ?? k, to - 1));
    const next = this.exact[k + 1];
    return recordsK !== k || (next === undefined && this.frames.has(k + 1))
      ? { k, recordsK, interpolate: true }
      : { k, interpolate: next?.revision.picture.publication.configRevision === configRevision };
  }
}
