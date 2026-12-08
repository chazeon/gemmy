import { reopened } from "../reopened-run";
// The streaming compile (phase-4 contract R26, R27.1, R28.1, R29.2, R30.2): the history-off run, one pushed frame at a time. It
// is opened on frame 1, which fixes the placement context (membership, offsets, wrapShift, reference, target); `push(frames)`
// searches each new frame once, carries t(k-1) for a frame whose reference is all far (R13.3), assembles the frame alone
// (machines of one frame with no history, the images by their one-step hold state, a hull per frame) and returns what the push
// added to the run as a delta. Nothing in a frame depends on a later one, so the run after any push equals compileRun with
// history off on the frames so far. Work per push is in the new frames and the records they touch.

import { type SceneConfig } from "@/build/config/config";
import { wholeMoleculesOf } from "@/build/config/config-kind";
import { CenterHistory, type ReferenceGroup, referenceGroup } from "@/build/engine/centering";
import { limitsOf, windowFor } from "@/build/engine/frame-facts";
import { frameSourceOf, NO_HISTORY, type StreamSource } from "@/build/engine/run";
import {
  type CandidatePolicy,
  candidatePolicyOf,
  type FrameCandidates,
  type PairSearch,
} from "@/build/engine/run-candidates";
import { bondReachOf, maxDistanceOf, type PreparedRun } from "@/build/engine/run-facts";
import {
  type RunArrow,
  type RunAtom,
  type RunBond,
  type RunCluster,
  type RunPoint,
  type RunPolyhedron,
  type RunScene,
  type RunSegment,
  type RunStreamHeader,
  type RunTopology,
} from "@/build/engine/run-types";
import { RunWarnings } from "@/build/engine/run-warnings";
import { type FrameDraft } from "@/build/engine/style-facts";
import { type FactSegment, type UnstyledRun } from "@/build/engine/style-run";
import { type Window } from "@/build/engine/window";
import { structureKindOf } from "@/build/schemes/structure-kind";
import { sameValue } from "@/core/lib/same-value";
import { type Frame } from "@/core/model/frames";
import { type Vec3 } from "@/core/model/ids";
import { type Material } from "@/core/model/scene-shapes";
import { type RecordDelta, type RunDelta } from "../run-delta";
import { joinRun, paintRun } from "../whole-run-style";
import { frameCandidates } from "./candidates";
import { stagesOf } from "./compile-run";
import { type Collection, type Merged, RunBuilder } from "./run-assemble";
import { createRunCache } from "./run-cache";
import { epochsOf } from "./run-epochs";
import { frameDraft, type RunSettled, unsplitPartition } from "./run-facts";
import { ImageStream } from "./run-image-stream";
import { machinesFrom } from "./run-machines";

// A record's segments joined by payload as the page reads them (style-run.ts joinRun), kept between pushes: how many of the
// merge's segments are in, and the joined segments themselves.
interface Joined {
  folded: number;
  segments: RunSegment<unknown>[];
  statics: object;
  // Whether the last segment was sent open (end null), so the page extends it until a later push closes it (R51.1).
  open: boolean;
}

// The joined segments of the collections' records, by key.
class JoinedCollection {
  private readonly records = new Map<string, Joined>();

  // Folds the records again from their segments after a paint (RunStream.restyle): the folds are those of the painted run.
  refold(entries: Merged<object, unknown, unknown>[], count: number): void {
    this.records.clear();
    this.deltas(entries, count);
  }

  isOpen(key: string): boolean {
    return this.records.get(key)?.open ?? false;
  }

  // The delta of the records a push touched: their static fields, whether each is new, and the joined segments from the first
  // that changed (the last one before the push may have been extended).
  // The segment that reaches the run's frame count `count` is open (end null); a record that was open and is not touched has
  // ended, and its last segment is sent again with its end.
  deltas<R extends { key: string; segments: RunSegment<unknown>[] }>(
    touched: Merged<object, unknown, unknown>[],
    count: number,
  ): RecordDelta<R>[] {
    const seen = new Set(touched.map((entry) => entry.key));
    const ended: RecordDelta<R>[] = [];
    for (const [key, joined] of this.records) {
      if (!joined.open || seen.has(key)) continue;
      joined.open = false;
      const last = joined.segments[joined.segments.length - 1];
      ended.push({
        record: { key, ...joined.statics },
        isNew: false,
        writes: [{ ...last.run, payload: last.payload }],
      } as unknown as RecordDelta<R>);
    }
    const written = touched.map((entry) => {
      const known = this.records.get(entry.key);
      const joined: Joined = known ?? { folded: 0, segments: [], statics: entry.statics as object, open: false };
      this.records.set(entry.key, joined);
      const first = Math.max(joined.segments.length - 1, 0);
      if (joined.folded > 0) {
        const last = joined.segments[joined.segments.length - 1];
        last.run = { ...last.run, end: entry.segments[joined.folded - 1].run.end };
      }
      for (const { run, payload } of entry.segments.slice(joined.folded)) {
        const last = joined.segments[joined.segments.length - 1];
        if (last !== undefined && last.run.end === run.start && sameValue(last.payload, payload)) {
          last.run = { ...last.run, end: run.end };
        } else {
          joined.segments.push({ run: { ...run }, payload });
        }
      }
      joined.folded = entry.segments.length;
      joined.open = joined.segments[joined.segments.length - 1].run.end === count;
      return {
        record: { key: entry.key, ...entry.statics },
        isNew: known === undefined,
        writes: joined.segments.slice(first).map(({ run, payload }, i, list) => ({
          ...run,
          end: joined.open && i === list.length - 1 ? null : run.end,
          payload,
        })),
      } as unknown as RecordDelta<R>;
    });
    return [...written, ...ended];
  }
}

// The builder's records take the painted segments (the same keys, statics and frame runs), and its materials the painted run's.
function repaint(builder: RunBuilder, painted: UnstyledRun): void {
  repaintRecords(builder.atoms, painted.atoms);
  repaintRecords(builder.bonds, painted.bonds);
  repaintRecords(builder.polyhedra, painted.polyhedra);
  repaintRecords(builder.clusters, painted.clusters);
  repaintRecords(builder.arrows, painted.arrows);
  for (const id of Object.keys(builder.materials)) delete builder.materials[id];
  Object.assign(builder.materials, painted.materials);
}

function repaintRecords<S, P, F>(
  collection: Collection<S, P, F>,
  painted: readonly { key: string; segments: FactSegment<P, F>[] }[],
): void {
  for (const record of painted) {
    (collection.records.get(record.key) as Merged<S, P, F>).segments = record.segments;
  }
}

// The streaming compile of one run.
export class RunStream {
  private readonly builder = new RunBuilder();
  private readonly joined = {
    points: new JoinedCollection(),
    topologies: new JoinedCollection(),
    atoms: new JoinedCollection(),
    bonds: new JoinedCollection(),
    polyhedra: new JoinedCollection(),
    clusters: new JoinedCollection(),
    arrows: new JoinedCollection(),
  };
  private count = 0;
  private readonly centering = new CenterHistory(Infinity);
  private readonly warnings = new RunWarnings();
  private readonly sentMaterials = new Set<string>();
  // The frames the run covers and their t(k), as the merge's inputs read them (RunBuilder.toRun).
  private readonly frames: Frame[] = [];
  private readonly translations: number[] = [];
  private readonly window: Window;
  private readonly policy: CandidatePolicy;
  private readonly reference: ReferenceGroup;
  header: RunStreamHeader | null = null;

  constructor(
    private readonly search: PairSearch,
    private prepared: PreparedRun,
    private readonly opening: FrameCandidates,
    private readonly images: ImageStream,
  ) {
    this.window = windowFor(prepared.config, prepared.periodic);
    this.policy = candidatePolicyOf(prepared.config, prepared.sites, prepared.periodic, 0);
    this.reference = referenceGroup(prepared.context);
  }

  // A paint edit (the config changes styles only, edit-class.ts): the frames already in the run and the frames pushed after it take
  // the new config's look. Nothing is searched, machined or assembled again: the unstyled run is resolved again (paintRun), the
  // builder takes the painted segments, and the folds start over from them. Returns the run's look for the page to install (R29.1).
  // The stream's one config changes only after the painting has worked (R38.3), so a failure leaves the stream as it was.
  restyle(config: SceneConfig): RunScene {
    const painted = paintRun(this.unstyledRun(), config);
    this.prepared = { ...this.prepared, config };
    repaint(this.builder, painted);
    this.joined.atoms.refold(this.builder.atoms.all(), this.count);
    this.joined.bonds.refold(this.builder.bonds.all(), this.count);
    this.joined.polyhedra.refold(this.builder.polyhedra.all(), this.count);
    this.joined.clusters.refold(this.builder.clusters.all(), this.count);
    this.joined.arrows.refold(this.builder.arrows.all(), this.count);
    this.sentMaterials.clear();
    for (const id of Object.keys(painted.materials)) this.sentMaterials.add(id);
    const { joined } = this;
    return reopened(joinRun(painted), {
      atoms: (key) => joined.atoms.isOpen(key),
      bonds: (key) => joined.bonds.isOpen(key),
      polyhedra: (key) => joined.polyhedra.isOpen(key),
      clusters: (key) => joined.clusters.isOpen(key),
      arrows: (key) => joined.arrows.isOpen(key),
    });
  }

  // The run before the join, as the merge leaves it (run-assemble.ts): what paintRun reads.
  private unstyledRun(): UnstyledRun {
    const header = this.header as RunStreamHeader;
    return this.builder.toRun(this.frames, {
      ...header,
      warnings: this.warnings.messages(),
      translation: Float64Array.from(this.translations),
    });
  }

  // Compiles the new frames (each searched once) and returns what they add to the run.
  push(frames: readonly Frame[]): RunDelta {
    const first = this.count;
    const warnings: string[] = [];
    const added: { lattice: Float64Array[]; origin: Float64Array[]; translation: Float64Array[] } = {
      lattice: [],
      origin: [],
      translation: [],
    };
    for (const frame of frames) {
      const translation = this.settle(frame, warnings);
      added.lattice.push(frame.cell.lattice);
      added.origin.push(frame.cell.origin);
      added.translation.push(Float64Array.from(translation));
    }
    const { builder } = this;
    const count = first + frames.length;
    const flat = (parts: Float64Array[]) => Float64Array.from(parts.flatMap((part) => [...part]));
    const materials: Record<string, Material> = {};
    for (const [id, material] of Object.entries(builder.materials)) {
      if (this.sentMaterials.has(id)) continue;
      this.sentMaterials.add(id);
      materials[id] = material;
    }
    return {
      frameCount: count,
      lattice: flat(added.lattice),
      origin: flat(added.origin),
      translation: flat(added.translation),
      warnings,
      materials,
      points: this.joined.points.deltas<RunPoint>(builder.points.takeTouched(), count),
      topologies: this.joined.topologies.deltas<RunTopology>(builder.topologies.takeTouched(), count),
      atoms: this.joined.atoms.deltas<RunAtom>(builder.atoms.takeTouched(), count),
      bonds: this.joined.bonds.deltas<RunBond>(builder.bonds.takeTouched(), count),
      polyhedra: this.joined.polyhedra.deltas<RunPolyhedron>(builder.polyhedra.takeTouched(), count),
      clusters: this.joined.clusters.deltas<RunCluster>(builder.clusters.takeTouched(), count),
      arrows: this.joined.arrows.deltas<RunArrow>(builder.arrows.takeTouched(), count),
    };
  }

  // One new frame: its candidates, t(k), its one-frame settled stages and its draft, added to the builder. Returns t(k).
  private settle(frame: Frame, warnings: string[]): Vec3 {
    const { config, sites, context } = this.prepared;
    const k = this.count;
    const source = frameSourceOf(frame);
    // Frame 1's candidates were searched when the context was fixed on it.
    const candidates =
      k === 0
        ? this.opening
        : frameCandidates({ fractional: source.fractions, lattice: source.lattice }, this.policy, this.search);
    const machines = machinesFrom(config, sites, [candidates], NO_HISTORY);
    const [far] = machines.far;
    const translation = this.translationOf(source.fractions, far, k);
    const one: PreparedRun = {
      ...this.prepared,
      frames: [source],
      context: { ...context, frameCount: 1, translation: Float64Array.from(translation) },
    };
    const settled: RunSettled = {
      prepared: one,
      machines,
      window: this.window,
      images: this.images.step(source, far, translation),
      epochs: epochsOf({
        frameCount: 1,
        links: machines.links,
        far: machines.far,
        positions: [source.fractions],
        lattices: [source.lattice],
        rules: config.polyhedra,
        perFrame: true,
        window: 1,
      }),
    };
    const messages: string[] = [];
    const draft: FrameDraft = frameDraft(0, settled, messages);
    warnings.push(...this.warnings.add(k, far, messages));
    this.builder.addFrame(k, draft);
    this.frames.push(frame);
    this.translations.push(...translation);
    if (k === 0) this.header = this.headerOf(draft);
    this.count += 1;
    return translation;
  }

  // The history-off reader keeps its existing centering policy.
  private translationOf(fractions: Float64Array, far: Uint8Array, k: number): Vec3 {
    const { context } = this.prepared;
    if (context.centerTarget === null) return [0, 0, 0];
    return this.centering.step(k, {
      reference: this.reference,
      target: context.centerTarget,
      offset: context.offset,
      partition: null,
      frame: 0,
      positions: fractions,
      far,
    });
  }

  private headerOf(first: FrameDraft): RunStreamHeader {
    return {
      rules: first.doc.rules,
      bondReach: bondReachOf(this.prepared.config, 0),
      made_up_box: first.doc.made_up_box,
      source_comment: first.doc.source_comment,
      window: this.window,
      kind: structureKindOf(this.prepared.structure),
    };
  }
}

// Opens the streaming compile on frame 1: the context is fixed there, and the run's header and the first delta come back
// together, one publication (R30.2).
export function openRunStream(
  source: StreamSource,
  firstFrame: Frame,
): { stream: RunStream; header: RunStreamHeader; delta: RunDelta } {
  const { prepared, machines } = stagesOf(
    { ...source, frames: [firstFrame] },
    { hysteresis: 0, debounce: 0, history: false },
    createRunCache(0),
  );
  const { config, structure, context } = prepared;
  const images = new ImageStream(
    {
      context,
      wholeMolecules: wholeMoleculesOf(config, structure),
      window: windowFor(config, prepared.periodic),
      limits: limitsOf(config),
      eps: config.cell.eps,
      maxDistance: maxDistanceOf(config),
    },
    unsplitPartition(context.group, 1),
  );
  const stream = new RunStream(source.search, prepared, machines.candidates[0], images);
  const delta = stream.push([firstFrame]);
  return { stream, header: stream.header as RunStreamHeader, delta };
}
