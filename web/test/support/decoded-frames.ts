// Decode the few drawing frames the stage is sampling. A frame evicted from here must not outlive its draw.
import { type DrawingBatch } from "@/build/trajectory/drawing-frames";
import { type Frame } from "@/core/model/frames";

// Current and adjacent samples can coexist with recent samples used by picking and export.
const DECODED_FRAMES = 8;

export class DecodedFrames {
  private readonly frames = new Map<number, Frame>();

  at(k: number, packed: ReadonlyMap<number, DrawingBatch>, width: number): Frame {
    const cached = this.frames.get(k);
    if (cached !== undefined) {
      this.frames.delete(k);
      this.frames.set(k, cached);
      return cached;
    }
    const batch = packed.get(k);
    if (batch === undefined) throw new Error(`Drawing frame ${k + 1} is outside the loaded window.`);
    let reusable: Frame | undefined;
    if (this.frames.size >= DECODED_FRAMES) {
      const oldest = this.frames.keys().next().value!;
      reusable = this.frames.get(oldest)!;
      this.frames.delete(oldest);
    }
    const frame = batch.decode(
      k,
      reusable?.positions.fractions ?? new Float32Array(width),
      reusable?.positions.imageFlags ?? new Int32Array(width),
    );
    this.frames.set(k, frame);
    return frame;
  }
}
