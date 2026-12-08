// One page-side trajectory read. Exact blocks may coexist across geometry revisions until their frames are replaced.
import { type SceneConfig } from "@/build/config/config";
import { type RunInputs } from "@/build/derived/nodes";
import { type CompileRange } from "@/build/engine/compile-range";
import { type DrawingStore } from "@/build/engine/drawing-store";
import { FrameWindow, type FrameWindowPort } from "@/build/engine/frame-window";
import { changedStages, stageDigests } from "@/build/engine/restart-reach";
import { type RunStreamHeader } from "@/build/engine/run-types";
import { visibilityInputs } from "@/build/engine/stage-inputs";
import { columnsOfRun } from "@/build/motion/column-delta";
import { drawingConfig } from "@/build/motion/drawing-config";
import {
  type RangeAcknowledgement,
  type Revisions,
  type RunEdit,
  type RunEditRejected,
  type RunFramesDecoded,
  type RunOpened,
  type RunProvisional,
  type RunRange,
  type RunReply,
  type RunSetup,
  type Tuning,
} from "@/build/motion/run-protocol";
import { type WindowReply } from "@/build/motion/window-protocol";
import { sameValue } from "@/core/lib/same-value";
import { type Scene } from "@/core/model/scene";
import { type Structure } from "@/read/structure/structure";
import { DecodedCoordinates } from "@/view/draw-data/decoded-coordinates";
import { ExactStore } from "@/view/draw-data/exact-store";
import { publicationOf, type RunPublication } from "@/view/draw-data/run-publication";
import { oneFrameRunOf } from "@/view/draw-data/slot-from-scene";
import { buildLayoutNow, createSlotLayout } from "@/view/draw-data/slot-layout";
import { clearSlotMask, setSlotMask, visibilityChanged } from "@/view/draw-data/slot-mask";
import { ExactRun } from "./exact-run";
import { applyPaint } from "./paint-edit";

export interface PageRunParts {
  read: number;
  first: RunInputs;
  structure: Structure;
  firstScene: Scene;
  compileOpening: (config: SceneConfig) => Scene;
  revision: number;
  show: (publication: RunPublication) => void;
  windowPort: FrameWindowPort;
  onEvent: (event: RunEvent) => void;
  shownFrame: () => number;
  targetFrame: () => number;
  prioritize: (frame: number, seek: boolean) => void;
  replay: (edit: Omit<RunEdit, "kind">) => void;
}

export type RunEvent =
  | { kind: "installed"; publication: RunPublication }
  | { kind: "range-installed"; tags: RunRange["tags"] }
  | { kind: "decoded"; reply: RunFramesDecoded }
  | { kind: "read-ended"; frames: number }
  | { kind: "settled"; publication: RunPublication; error: string | null }
  | { kind: "failed"; message: string }
  | { kind: "rejected"; error: string };

function tuningOf(config: SceneConfig): Tuning {
  return { hysteresis: config.motion.hysteresis, debounce: config.motion.debounce };
}

export function setupOf(inputs: RunInputs, revision: number): RunSetup {
  const { config, labels, vectors } = inputs;
  return { config, labels, vectors, tuning: tuningOf(config), configRevision: revision, styleRevision: revision };
}

export class PageRun {
  publication: RunPublication | null = null;
  private exact: ExactRun | undefined;
  private coordinates: DecodedCoordinates | undefined;
  private opening!: RunPublication;
  private displayed: RunPublication | null = null;
  private shownLayout?: RunPublication["layout"];
  // The no-pre-roll picture belongs to one frame and disappears on seek or when its exact block takes over.
  private provisional?: { frame: number; picture?: RunPublication };
  // One counter issues both revision numbers. Geometry changes advance generation; paint changes advance style.
  private counter: number;
  // Compile inputs and current paint for each geometry revision still in use.
  private readonly revisions = new Map<number, RunInputs>();
  private readonly looks = new Map<number, { config: SceneConfig; styleRevision: number }>();
  // Sent tags name the latest edit, accepted tags name a completed revision that the page can roll back to.
  private sent: Revisions;
  private accepted: Revisions;
  // Visibility can take effect before worker dispatch. Latest is the last config classified by edit.
  private requested: Pick<RunInputs, "config" | "ids">;
  private latest: RunInputs;
  // Identifies a publication to picking and drawing, independently of its edit revision.
  private topology = 0;
  private expectedFrames = 0;

  constructor(private readonly parts: PageRunParts) {
    const { revision, first } = parts;
    this.counter = revision;
    this.sent = { configRevision: revision, styleRevision: revision };
    this.accepted = this.sent;
    this.latest = first;
    this.requested = first;
    this.revisions.set(revision, first);
    this.looks.set(revision, { config: first.config, styleRevision: revision });
  }

  acceptWindow(reply: WindowReply): void {
    this.coordinates!.accept(reply.center, reply);
    if (reply.native !== undefined) this.coordinates!.keepNative(reply.native);
  }

  cachedFrames(first: number, last: number) {
    return this.coordinates!.cachedFrames(first, last);
  }

  count(frames: number): void {
    this.expectedFrames = frames;
    this.coordinates?.count(frames);
  }

  get revision(): number {
    return this.counter;
  }

  get generation(): number {
    return this.sent.configRevision;
  }

  requestVisibility(requested: Pick<RunInputs, "config" | "ids">): boolean {
    const before = this.requested;
    if (before.config === requested.config && before.ids === requested.ids) return false;
    this.requested = requested;
    if (
      sameValue(before.ids, requested.ids) &&
      sameValue(visibilityInputs(before.config), visibilityInputs(requested.config))
    )
      return false;
    if (this.displayed?.layout !== undefined && this.displayed !== this.provisional?.picture) this.mask(this.displayed);
    return this.displayed !== null && visibilityChanged(this.displayed.layout);
  }

  edit(next: RunInputs): Omit<RunEdit, "kind"> | null {
    this.requestVisibility(next);
    const before = this.latest;
    const keys = (inputs: RunInputs) =>
      stageDigests({ ...inputs, structure: this.parts.structure, config: drawingConfig(inputs.config) });
    const stages = changedStages(keys(before), keys(next));
    this.latest = next;
    if (stages.length === 0) return null;
    const discarded = this.provisional?.picture === this.displayed;
    this.provisional = undefined;
    if (discarded) this.presentAt(this.parts.targetFrame());
    const revision = ++this.counter;
    if (stages.every((stage) => stage === "look")) {
      this.restyle(next, before, revision);
      return null;
    }
    return this.reconfigure(next, revision);
  }

  private restyle(next: RunInputs, before: RunInputs, revision: number): void {
    const base = this.generation;
    this.sent = { ...this.sent, styleRevision: revision };
    for (const [geometry, inputs] of this.revisions) {
      const target = this.looks.get(geometry)!;
      const applied = geometry === base ? next.config : applyPaint({ ...inputs, config: target.config }, before, next);
      this.looks.set(geometry, { config: applied, styleRevision: revision });
    }
    if (this.displayed === this.opening) this.display(this.paintedOpening());
    this.exact?.restyle(
      revision,
      (publication) => this.looks.get(publication.configRevision)!.config,
      (held) => {
        const target = this.parts.targetFrame();
        if (held !== undefined) this.displayAt(target, held);
        this.presentAt(target);
      },
    );
  }

  private reconfigure(next: RunInputs, revision: number): Omit<RunEdit, "kind"> {
    const { config, labels, vectors } = next;
    const base = this.generation;
    this.sent = { ...this.sent, configRevision: revision };
    this.revisions.set(revision, next);
    this.looks.set(revision, { config, styleRevision: this.sent.styleRevision });
    this.coordinates?.rebaked();
    const shownFrame = this.parts.shownFrame();
    this.provisional = { frame: shownFrame };
    const seed = this.exact?.previewSeed(shownFrame);
    return {
      config,
      labels,
      vectors,
      tuning: tuningOf(config),
      shownFrame,
      base,
      held: seed && { ...seed, previous: this.revisions.get(seed.revision)! },
      ...this.sent,
    };
  }

  receive(reply: RunReply, installed?: RangeAcknowledgement): RunEvent | null {
    if (reply.kind === "run-failed") return { kind: "failed", message: reply.message };
    if (reply.kind === "run-edit-rejected") return this.reject(reply);
    if (reply.tags.read !== this.parts.read) {
      installed?.();
      return null;
    }
    switch (reply.kind) {
      case "run-opened":
        return this.open(reply);
      case "run-frames-decoded":
        // The coordinator sends the opening before any decoded packets on this channel.
        this.coordinates!.add(reply.frames);
        if (reply.native !== undefined) this.coordinates!.keepNative(reply.native);
        this.presentAt(this.parts.targetFrame());
        return { kind: "decoded", reply };
      case "run-read-ended":
        return { kind: "read-ended", frames: reply.tags.frames };
      case "run-range":
        this.add(reply, installed);
        return null;
      case "run-provisional":
        this.showProvisional(reply);
        return null;
      case "run-edited":
      case "run-settled":
        this.finish(reply);
        return null;
    }
  }

  setPlaying(playing: boolean): void {
    this.exact?.setPlaying(playing);
  }

  holdSeek(seek: { frame: number; recordsK?: number }, drawn: Promise<void>): void {
    this.coordinates?.follow(seek.frame, false);
    this.exact?.holdSeek(seek, drawn, () => this.presentAt(this.parts.targetFrame()));
  }

  presentAt(frame: number): void {
    const preview = this.provisional;
    if (preview !== undefined && frame !== preview.frame) {
      this.provisional = undefined;
      if (preview.picture === this.displayed) this.display(this.exact!.heldPicture() ?? this.paintedOpening());
    }
    this.exact?.present(frame, (publication) => this.displayAt(frame, publication));
  }

  private displayAt(frame: number, publication?: RunPublication): void {
    if (publication !== undefined && this.publication?.configRevision === publication.configRevision)
      this.publication = publication;
    if (this.provisional?.frame === frame) {
      if (
        publication?.configRevision === this.generation &&
        this.exact?.revisionAt(frame) === this.generation &&
        publication.exactSample?.(frame).k === frame
      )
        this.provisional = undefined;
      else publication = this.provisional.picture ?? publication;
    }
    this.display(publication ?? this.paintedOpening());
  }

  private showProvisional(reply: RunProvisional): void {
    const { from, header, tags } = reply;
    const preview = this.provisional;
    if (preview === undefined || this.stalePreview(reply, preview.frame)) return;
    const frames = this.coordinates!;
    const store = new ExactStore(header, frames);
    // The first exact block may still share the opening picture's layout.
    const active = this.displayed?.prepareDraw === undefined ? this.displayed?.layout : undefined;
    const layout =
      active?.shownAt === from && active !== this.opening.layout && active.styleRevision === tags.styleRevision
        ? active
        : createSlotLayout(header, tags.styleRevision, { ranged: true, singleFrame: true });
    const tables = store.adopt(reply);
    preview.picture = {
      ...tags,
      frames: this.exact!.installedThrough,
      topologyRevision: ++this.topology,
      store,
      layout,
      ruleIds: this.revisions.get(tags.configRevision)!.ids,
      loaded: null,
      prepareDraw: () => {
        if (layout.source === store) return;
        this.exact!.forgetLayout(layout);
        buildLayoutNow(layout, store, tables);
        clearSlotMask(layout);
      },
      exactSample: (frame) =>
        frame === from
          ? { k: from, interpolate: false }
          : { k: frames.nearest(frame), recordsK: from, interpolate: false },
    };
    this.display(preview.picture);
  }

  // The preview competes with seeks, paint edits, and the exact result for this frame.
  private stalePreview({ tags, from }: RunProvisional, frame: number): boolean {
    return (
      tags.configRevision !== this.generation ||
      tags.styleRevision !== this.sent.styleRevision ||
      from !== frame ||
      this.parts.targetFrame() !== from ||
      this.exact!.revisionAt(from) === tags.configRevision ||
      !this.coordinates!.has(from)
    );
  }

  stop(): void {
    this.exact?.stop();
  }

  private open({ tags, head, header, translation }: RunOpened): RunEvent {
    const coordinates = new DecodedCoordinates(head, new FrameWindow(this.parts.windowPort));
    coordinates.count(this.expectedFrames);
    this.coordinates = coordinates;
    const { store, layout } = openingSlots(header, coordinates, {
      scene: this.parts.firstScene,
      translation,
      styleRevision: tags.styleRevision,
    });
    this.exact = new ExactRun(coordinates, this.parts.prioritize, layout);
    const { ids } = this.revisions.get(tags.configRevision)!;
    this.opening = publicationOf(tags, {
      topologyRevision: ++this.topology,
      store,
      layout,
      ruleIds: ids,
      loaded: null,
      exactSample: (frame) => ({ k: coordinates.nearest(frame), recordsK: 0, interpolate: true }),
    });
    this.publication = this.opening;
    this.display(this.paintedOpening());
    return { kind: "installed", publication: this.opening };
  }

  private paintedOpening(): RunPublication {
    const opening = this.opening;
    const { config, styleRevision } = this.looks.get(opening.configRevision)!;
    if (styleRevision === opening.styleRevision) return opening;
    const { metadata: header, frames } = opening.store;
    const { store, layout } = openingSlots(header, frames, {
      scene: this.parts.compileOpening(config),
      translation: header.translation,
      styleRevision,
    });
    this.opening = { ...opening, store, layout, styleRevision };
    this.mask(this.opening);
    if (this.publication === opening) this.publication = this.opening;
    return this.opening;
  }

  private add(reply: RunRange, installed?: RangeAcknowledgement): void {
    const { tags } = reply;
    if (tags.configRevision !== this.generation) {
      installed?.();
      return;
    }
    const exact = this.exact!;
    const { ids } = this.revisions.get(tags.configRevision)!;
    exact.add({
      reply,
      installed,
      ids,
      topologyRevision: ++this.topology,
      current: () => tags.configRevision === this.generation,
      look: () => this.looks.get(tags.configRevision)!,
      ready: (publication, acknowledge) => {
        if (publication.configRevision >= this.publication!.configRevision) this.publication = publication;
        const frame = this.parts.targetFrame();
        exact.present(frame, (shown) => this.displayAt(frame, shown), acknowledge);
        this.parts.onEvent({ kind: "range-installed", tags: { ...tags, frames: exact.installedThrough } });
      },
    });
  }

  private finish(reply: Extract<RunReply, { kind: "run-edited" | "run-settled" }>): void {
    const { tags } = reply;
    this.exact!.afterPending(() => {
      this.exact!.finishRead();
      this.accepted = tags;
      if (reply.kind === "run-settled") {
        const publication = { ...this.publication!, frames: tags.frames };
        this.parts.onEvent({ kind: "settled", publication, error: reply.error });
      }
      for (const revision of this.revisions.keys()) {
        if (
          revision !== this.opening.configRevision &&
          revision < tags.configRevision &&
          !this.exact!.hasRevision(revision)
        ) {
          this.revisions.delete(revision);
          this.looks.delete(revision);
        }
      }
    });
  }

  private reject({ revision, error, validBlocks }: RunEditRejected): RunEvent {
    const preview = this.provisional?.picture;
    const lost = validBlocks ? [] : (this.exact?.reject(revision) ?? []);
    if (!this.exact?.hasRevision(revision)) {
      this.revisions.delete(revision);
      this.looks.delete(revision);
    }
    if (revision === this.sent.configRevision) {
      this.provisional = undefined;
      const { configRevision } = this.accepted;
      const { styleRevision } = this.looks.get(configRevision)!;
      this.sent = { configRevision, styleRevision };
      this.latest = this.revisions.get(configRevision)!;
      this.requestVisibility(this.latest);
      this.coordinates?.rebaked();
      if (lost.length > 0) this.replay(lost);
    }
    if (this.exact !== undefined) {
      this.presentAt(this.parts.targetFrame());
      if (this.displayed !== preview) this.publication = this.displayed;
    }
    return { kind: "rejected", error };
  }

  private replay(restore: CompileRange[]): void {
    const base = this.generation;
    const revision = ++this.counter;
    this.revisions.set(revision, this.latest);
    this.looks.set(revision, this.looks.get(base)!);
    this.sent = { ...this.sent, configRevision: revision };
    this.parts.replay({
      ...setupOf(this.latest, revision),
      ...this.sent,
      base,
      restore,
      shownFrame: this.parts.shownFrame(),
    });
  }

  private display(publication: RunPublication): void {
    if (this.displayed === publication && this.shownLayout === publication.layout) return;
    this.displayed = publication;
    this.shownLayout = publication.layout;
    if (publication !== this.opening && publication !== this.provisional?.picture) this.mask(publication);
    this.parts.show(publication);
  }

  private mask(publication: RunPublication): void {
    setSlotMask({
      layout: publication.layout,
      store: publication.store,
      installed: this.revisions.get(publication.configRevision)!,
      requested: this.requested,
    });
  }
}

function openingSlots(
  header: Omit<RunStreamHeader, "kind">,
  frames: DrawingStore,
  { scene, translation, styleRevision }: { scene: Scene; translation: Float64Array; styleRevision: number },
) {
  const store = new ExactStore(header, frames);
  const layout = createSlotLayout(header, styleRevision, { ranged: true });
  const { run } = oneFrameRunOf(scene);
  const delta = columnsOfRun({ ...run, translation });
  const tables = store.adopt({ from: 0, to: 1, publisher: 0, delta });
  buildLayoutNow(layout, store, tables);
  return { store, layout };
}
