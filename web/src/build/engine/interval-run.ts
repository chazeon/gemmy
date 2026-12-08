// Compile a run as stage changes. The interval assembler records transitions as frames become final.

import { type SceneConfig } from "@/build/config/config";
import { type RangeDelta } from "@/build/motion/run-protocol";
import { structureKindOf } from "@/build/schemes/structure-kind";
import { type Frame } from "@/core/model/frames";
import { type Vec3 } from "@/core/model/ids";
import { rulesOf } from "./assemble";
import { BlockCheckpoint } from "./block-checkpoint";
import { blockStart } from "./frame-block";
import { windowFor } from "./frame-facts";
import { ImageIds } from "./interval-ids";
import { type StageChanges } from "./interval-mirror";
import { IntervalCore } from "./interval-step";
import { type PreparedFrame, type RunOptions, type StreamSource } from "./run";
import { bondReachOf } from "./run-facts";
import { type RunMeasurement } from "./run-measurement";
import { type RunStreamHeader } from "./run-types";
import { RunWarnings } from "./run-warnings";
import { rowsOf } from "./sample";
import { type FrameOneContext, type StreamSeed, seedStream } from "./stream-seed";
import { StageSnapshot } from "./stream-snapshot";
import { StageStream } from "./stream-stages";

export interface IntervalOptions extends RunOptions {
  standalone?: boolean;
  drawing?: boolean;
  assemblyConfig?: SceneConfig;
  bondAnchors?: boolean;
  restoredBondLengths?: ReadonlyMap<string, number>;
  pageMasks?: boolean;
  range?: { from: number; to: number };
  measurement?: RunMeasurement;
  startFrame?: Frame | PreparedFrame;
  frameOne?: FrameOneContext;
  restoreHeld?: (images: ImageIds, changes: StageChanges) => StageChanges;
  translation?: Vec3;
  reusePlacement?: boolean;
}

// Owns the stage stream until the final watermark and the emitted columns until delivery.
export class IntervalStream {
  private count = 0;
  private readonly origin: number;
  private readonly clip?: IntervalOptions["range"];
  private readonly warmFrom: number;
  private snapshot: StageSnapshot | null;
  private readonly warnings = new RunWarnings();
  private readonly lattices: Float64Array[] = [];
  private readonly origins: Float64Array[] = [];
  // A flat sequence of [x, y, z] translations in assembly frame order.
  private readonly translations: number[] = [];
  private readonly core: IntervalCore;
  private stages: StageStream | null;
  private readonly bondWindow: number | undefined;
  readonly header: RunStreamHeader;
  private readonly held?: BlockCheckpoint;

  constructor(
    seed: StreamSeed,
    private readonly options: IntervalOptions,
  ) {
    const { prepared } = seed;
    this.origin = seed.origin;
    this.clip = options.range;
    this.snapshot = options.range === undefined ? null : new StageSnapshot(prepared.config.polyhedra.length);
    this.warnings.add(seed.origin, seed.firstFar);
    const images = new ImageIds();
    if (options.captureHeld !== undefined) {
      const { frames, firstFar } = seed;
      const headClear = !firstFar.includes(1);
      this.held = new BlockCheckpoint({ images, farClear: () => headClear && !frames.sawFar });
    }
    this.bondWindow = options.history && options.bondAnchors !== false ? seed.machineOptions.window : undefined;
    const from = options.range?.from ?? seed.origin;
    this.warmFrom = this.bondWindow === undefined ? from : Math.max(seed.origin, blockStart(from, this.bondWindow, 0));
    const assembly = options.assemblyConfig === undefined ? prepared : { ...prepared, config: options.assemblyConfig };
    this.core = new IntervalCore(assembly, images, {
      drawing: options.drawing ?? true,
      pageMasks: options.pageMasks,
      bondWindow: this.bondWindow,
      bondLengths: options.bondAnchors !== false,
      restoredBondLengths: options.restoredBondLengths,
      origin: seed.origin,
    });
    this.stages = new StageStream(seed, images, { ...options, warmFrom: this.warmFrom });
    this.header = intervalHeader(seed, options.history ? options.hysteresis : 0);
  }

  push(frames: Iterable<Frame | PreparedFrame>): void {
    const stages = this.stages!;
    stages.push(Array.isArray(frames) ? frames : [...frames]);
    this.step(stages);
  }

  finish(beforeRelease?: () => void): void {
    const stages = this.stages!;
    stages.finish();
    this.step(stages);
    beforeRelease?.();
    this.stages = null;
    this.core.finish();
  }

  get through(): number {
    return this.origin + this.count;
  }

  range(from: number, to: number, painted = false) {
    if (this.count + this.origin < to) throw new Error(`Compile did not settle through frame ${to}`);
    const range = { from, to, origin: this.origin, standalone: this.options.standalone };
    const tables = Object.fromEntries(
      Object.entries(this.core.stores).map(([name, store]) => [
        name,
        store.takeRange(
          { ...range, paint: painted && name !== "points" && name !== "topologies" },
          name === "bonds" ? this.header.bondReach : undefined,
        ),
      ]),
    );
    const start = from - (this.clip?.from ?? this.origin);
    const end = start + to - from;
    const delta = {
      frameCount: to,
      lattice: concat(this.lattices.slice(start, end)),
      origin: concat(this.origins.slice(start, end)),
      translation: Float64Array.from(this.translations.slice(3 * start, 3 * end)),
      warnings: this.warnings.messages({ from, to }),
      materials: Object.fromEntries(this.core.paint.materials.materials),
      ...tables,
    } as unknown as RangeDelta;
    if (this.held !== undefined) delta.held = this.held.take(from);
    if (!painted) return { delta };
    this.core.releaseWire();
    return { delta, paint: { kind: this.header.kind, bondWindow: this.bondWindow } };
  }

  private step(stages: StageStream): void {
    const limit = this.clip === undefined ? Infinity : this.clip.to - this.origin;
    while (this.count < limit) {
      const ready = stages.next();
      if (ready === null) break;
      const { k, frame } = ready;
      const absolute = k + this.origin;
      this.count += 1;
      const warming = this.clip !== undefined && absolute < this.clip.from;
      let messages: string[] = [];
      frame.translation = this.options.translation ?? frame.translation;
      if (absolute < this.warmFrom) {
        this.snapshot!.take(ready.changes);
      } else {
        this.snapshot?.take(ready.changes);
        let changes =
          this.snapshot?.current(Array.from(frame.farList, (atom) => ({ atom, far: true }))) ?? ready.changes;
        this.snapshot = null;
        if (this.options.restoreHeld !== undefined) changes = this.options.restoreHeld(this.core.model.images, changes);
        messages = this.core.step({
          k,
          lattice: frame.lattice,
          fractions: frame.fractions,
          translation: frame.translation,
          changes,
          warm: warming,
        });
        if (this.held !== undefined && !warming) {
          const anchor = this.options.captureHeld!(absolute);
          this.held.add(absolute, anchor ? this.core.model.mirror.held() : changes, anchor);
        }
      }
      if (frame.farList.length > 0 || messages.length > 0) this.warnings.add(absolute, frame.far, messages);
      if (warming) continue;
      this.lattices.push(frame.lattice);
      this.origins.push(frame.origin);
      this.translations.push(...frame.translation);
    }
  }
}

export function intervalHeader({ prepared, firstLattice }: FrameOneContext, hysteresis: number): RunStreamHeader {
  const { config, structure, periodic } = prepared;
  return {
    rules: rulesOf(config),
    bondReach: bondReachOf(config, hysteresis),
    made_up_box:
      structure.madeUpCorner === null ? null : { origin: structure.madeUpCorner, vectors: rowsOf(firstLattice) },
    source_comment: structure.comment,
    window: windowFor(config, periodic),
    kind: structureKindOf(structure),
  };
}

function concat(parts: readonly Float64Array[]): Float64Array {
  const out = new Float64Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export function openIntervalStream(source: StreamSource, firstFrame: Frame, options: IntervalOptions) {
  const seed = seedStream(source, firstFrame, options);
  const stream = new IntervalStream(seed, options);
  stream.push([]);
  return { stream, header: stream.header };
}
