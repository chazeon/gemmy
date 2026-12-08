import { batchesOf, CHECKPOINT_INTERVAL, decodeIndexedBatches } from "@/build/trajectory/frame-replay";
import { type FrameSource } from "@/build/trajectory/frame-source";
import { type ImageEvents, ImageEventsBuilder } from "@/build/trajectory/image-events";
import { type Ref } from "@/build/trajectory/refs";
import { type Frame, type FramePositions } from "@/core/model/frames";
import { type Bool3, type FrameIndex } from "@/core/model/ids";
import { movedFractions, normalizeDecodedNative } from "@/read/structure/normalize/normalize";
import { type Decoder, type NormalizeContext, type NormalizeState } from "@/read/structure/read-types";

// A frame's position in the file: its index (0 for frame 1), and its ref (a text frame's byte range with its governing header, or
// a binary frame's step).
export interface ReadCheckpoint {
  readonly frame: FrameIndex;
  readonly ref: Ref;
}

export class CheckpointTable {
  readonly interval: number;
  private readonly points: ReadCheckpoint[] = [];

  constructor(interval: number = CHECKPOINT_INTERVAL) {
    this.interval = interval;
  }

  get size(): number {
    return this.points.length;
  }

  // Whether frame `frame` is due for a cadence checkpoint: at least `interval` frames past the last one (or none is held yet).
  isDue(frame: FrameIndex): boolean {
    if (this.points.length === 0) return true;
    return frame - this.points[this.points.length - 1].frame >= this.interval;
  }

  // A cadence checkpoint. Checkpoints are added in frame order.
  add(point: ReadCheckpoint): void {
    this.points.push(point);
  }

  // A checkpoint forced on a burst of changes (a frame where many records change at once). It is kept in frame order, so it can
  // come between the cadence checkpoints; the cadence counts from the last checkpoint, which is the highest frame. A frame that
  // already has a checkpoint keeps the one it has.
  addAdaptive(point: ReadCheckpoint): void {
    const after = this.upperBound(point.frame);
    if (after > 0 && this.points[after - 1].frame === point.frame) return;
    this.points.splice(after, 0, point);
  }

  // The last checkpoint at or before `frame`, or null when there is none.
  nearestAtOrBefore(frame: FrameIndex): ReadCheckpoint | null {
    const after = this.upperBound(frame);
    return after === 0 ? null : this.points[after - 1];
  }

  // The number of checkpoints at or before `frame`: the index of the first one after it.
  private upperBound(frame: FrameIndex): number {
    let low = 0;
    let high = this.points.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (this.points[middle].frame <= frame) low = middle + 1;
      else high = middle;
    }
    return low;
  }
}

// The whole cells of a stored frame, the inverse of storedPositions for the same base (its base being the fractions movedFractions
// gives): what the image events record. A frame's stored form follows from its base and these cells alone.
export function cellsOfStored(stored: FramePositions, base: Float64Array, periodic: Bool3): Int32Array {
  const cells = new Int32Array(base.length);
  for (let k = 0; k < base.length; k++) {
    if (!periodic[k % 3]) continue;
    const whole = Math.floor(base[k]);
    const bump = Math.fround(base[k] - whole) >= 1 ? 1 : 0;
    cells[k] = stored.imageFlags[k] - whole - bump;
  }
  return cells;
}

export interface EventsInput {
  readonly source: FrameSource;
  readonly decoder: Decoder;
  // Every frame's ref, frame k at refs[k] (frame 0 included; its counts are zero and it records nothing).
  readonly refs: readonly Ref[];
  readonly context: NormalizeContext;
  // Frame 0's normalized state (normalizeHead's), from which the sequential pass goes on.
  readonly head: NormalizeState;
  readonly batchBytes?: number;
}

// The image events of a run, from one sequential pass of the normalizer over frames 1 onward. Each frame's whole cells are the
// cells its stored form takes from its base (cellsOfStored), so the events hold exactly what the sequential read stores.
export async function imageEventsOf(input: EventsInput): Promise<ImageEvents> {
  const { context } = input;
  const builder = new ImageEventsBuilder(context.atoms.count);
  builder.record(0, new Int32Array(3 * context.atoms.count));
  let state = input.head;
  const batches = await batchesOf(input.source, input.refs.slice(1), input.batchBytes);
  for (const batch of batches) {
    const decoded = await input.decoder.decode(batch);
    const normalized = normalizeDecodedNative({ decoded, first: batch.first, context, state });
    if (normalized.failure !== null) throw new Error(normalized.failure.text);
    state = normalized.state;
    let k = 0;
    for (const run of decoded.runs) {
      for (let f = 0; f < run.frames.count; f++, k++) {
        const frame = normalized.frames[k];
        const base = movedFractions(run, f, context);
        if ("text" in base) throw new Error(base.text);
        builder.record(frame.index, cellsOfStored(frame.positions, base.moved, context.periodic));
      }
    }
  }
  return builder.finish();
}

export interface DecodeInput {
  readonly source: FrameSource;
  readonly decoder: Pick<Decoder, "decode">;
  readonly refs: readonly Ref[];
  readonly context: NormalizeContext;
  readonly events: Pick<ImageEvents, "cellsAt">;
  // The live read records the normalized frame's absolute image flags.
  readonly absoluteFlags?: boolean;
  // The frames to decode, inclusive, as frame indices.
  readonly from: FrameIndex;
  readonly to: FrameIndex;
  // The batch size in bytes (the tests cut smaller batches).
  readonly batchBytes?: number;
}

// Frames from..to (inclusive), each decoded from its own bytes and its image events, in order. A text file that is not seekable (a
// gzip file) cannot be read at a frame's bytes: that is an error, and step 6 decides what a seek into it does.
export async function decodeFrames(input: DecodeInput): Promise<Frame[]> {
  const { source, from, to } = input;
  if (!source.seekable && "start" in input.refs[from]) {
    throw new Error(
      "a gzip trajectory cannot be read at one frame: its stream is not seekable, so a frame is reached only from the start",
    );
  }
  const batches = await batchesOf(source, input.refs.slice(from, to + 1), input.batchBytes);
  const frames: Frame[] = [];
  for await (const decoded of decodeIndexedBatches(batches, input)) frames.push(...decoded);
  return frames;
}
