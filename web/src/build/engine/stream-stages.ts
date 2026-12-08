// Advances finalized machine, image, and hull decisions into assembly.
import { wholeMoleculesOf } from "@/build/config/config-kind";
import { type Frame } from "@/core/model/frames";
import { referenceGroup } from "./centering";
import { limitsOf, windowFor } from "./frame-facts";
import { type ImageIds } from "./interval-ids";
import { type StageChanges } from "./interval-mirror";
import { frameSourceOf, type PreparedFrame } from "./run";
import { maxDistanceOf } from "./run-facts";
import { type RunMeasurement } from "./run-measurement";
import { EpochStream } from "./stream-epochs";
import { type FrameBuffer, type StreamFrame } from "./stream-frames";
import { ImagePlacement } from "./stream-image-placed";
import { ImageRuns } from "./stream-image-runs";
import { ImageUnits } from "./stream-image-units";
import { type StreamSeed } from "./stream-seed";
import { TranslationStream } from "./stream-translation";

// A frame ready for the producer's step: the frame and what the stages change on it.
export interface ReadyFrame {
  k: number;
  frame: StreamFrame;
  changes: StageChanges;
}

type StageOptions = {
  history: boolean;
  measurement?: RunMeasurement;
  warmFrom: number;
  standalone?: boolean;
  reusePlacement?: boolean;
};

export class StageStream {
  readonly frames: FrameBuffer;
  // The frames the producer has taken, and the frames final in every stage.
  stepped = 0;
  limit = 0;
  // What each stage emitted: image-run and placement changes and occurrence changes, counted as the producer takes them.
  readonly emitted = { bonds: 0, placed: 0, occurrences: 0 };
  private readonly skin: StreamSeed["skin"];
  private readonly machines: StreamSeed["machines"];
  private readonly partition: StreamSeed["partition"];
  private readonly translation: TranslationStream;
  private readonly images?: ReturnType<typeof imageStages>;
  private readonly epochs: EpochStream;
  constructor(seed: StreamSeed, images: ImageIds, options: StageOptions) {
    const { history, measurement, warmFrom, standalone } = options;
    const { prepared, machineOptions } = seed;
    const { config, context } = prepared;
    this.frames = seed.frames;
    this.skin = seed.skin;
    this.machines = seed.machines;
    this.partition = seed.partition;
    this.translation = new TranslationStream(
      context,
      referenceGroup(context),
      history ? machineOptions.window : Infinity,
    );
    const { window } = machineOptions;
    const warmFromIndex = warmFrom - seed.origin;
    const windowLead = window - 1;
    if (!options.reusePlacement) this.images = imageStages(seed, images, options);
    this.epochs = new EpochStream(config.polyhedra, {
      perFrame: !history,
      stableKeys: options.reusePlacement,
      standalone,
      window: machineOptions.window,
      origin: seed.origin,
      firstHull: Math.max(0, warmFromIndex - windowLead),
      measurement,
    });
  }

  push(frames: readonly (Frame | PreparedFrame)[]): void {
    const pending = frames.map((frame) =>
      "candidates" in frame ? frame : { source: frameSourceOf(frame), candidates: undefined },
    );
    const inputs = pending.flatMap(({ source, candidates }) =>
      candidates === undefined ? [{ fractional: source.fractions, lattice: source.lattice }] : [],
    );
    if (inputs.length > 0) this.skin.prepare?.(inputs);
    for (const { source, candidates } of pending) {
      const found = candidates ?? this.skin.next({ fractional: source.fractions, lattice: source.lattice });
      const k = this.frames.count;
      this.frames.push(source, found);
      this.machines.step(k, found, candidates === undefined ? this.skin : undefined);
    }
    this.advance();
  }

  // The read is over: every frame is final.
  finish(): void {
    this.machines.finish(this.frames.count);
    this.advance(true);
  }

  private advance(finishing = false): void {
    const count = this.frames.count;
    // Pass the machine watermark to partition and centering, then collect finished placement and hulls.
    const through = finishing ? count : this.machines.finalThrough;
    this.partition.advance(through, { frames: this.frames, machines: this.machines, finishing });
    const settled = Math.min(count, this.partition.through);
    this.translation.advance(settled, this.frames, this.partition);
    this.images?.units.advance(settled, this.frames, this.partition);
    if (finishing) this.images?.runs.finish(count);
    const placed = Math.min(settled, this.images?.runs.through ?? settled);
    this.images?.placement.advance(placed, this.frames);
    this.epochs.advance(through, this.frames, { machines: this.machines, finishing });
    this.limit = Math.min(placed, this.epochs.through, through);
  }

  next(): ReadyFrame | null {
    const k = this.stepped;
    if (k >= this.limit) return null;
    const frame = this.frames.at(k);
    const holds = this.machines.take(k);
    const changes: StageChanges = {
      far: frame.farChanges,
      placed: this.images?.placement.changes.get(k) ?? [],
      bonds: holds?.bonds ?? [],
      clusters: holds?.clusters ?? [],
      occurrences: this.epochs.changes.get(k) ?? [],
    };
    this.emitted.bonds += (holds?.bonds.length ?? 0) + (holds?.clusters.length ?? 0);
    this.emitted.placed += changes.placed.length;
    this.emitted.occurrences += changes.occurrences.length;
    this.images?.placement.changes.delete(k);
    this.epochs.changes.delete(k);
    this.stepped += 1;
    this.frames.release(this.stepped);
    this.partition.release(this.stepped);
    return { k, frame, changes };
  }
}

// Images need one hold window and two debounce margins before assembly reads them.
function imageStages(seed: StreamSeed, images: ImageIds, { warmFrom, standalone }: StageOptions) {
  const { config, structure, periodic, context } = seed.prepared;
  const { window, debounce, hysteresis } = seed.machineOptions;
  const first = Math.max(0, warmFrom - seed.origin - (window - 1) - 2 * Math.max(0, debounce - 1));
  const runs = new ImageRuns(debounce, standalone || seed.origin === 0);
  const units = new ImageUnits(
    {
      context,
      standalone,
      wholeMolecules: wholeMoleculesOf(config, structure),
      window: windowFor(config, periodic),
      eps: config.cell.eps,
      hysteresis,
      holdWindow: window,
      maxDistance: maxDistanceOf(config),
    },
    runs,
  );
  const placement = new ImagePlacement({ context, limits: limitsOf(config), units, runs, images });
  runs.through = units.rawDone = placement.done = first;
  return { runs, units, placement };
}
