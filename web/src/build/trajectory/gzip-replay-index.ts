import { copyFrame, type Frame } from "@/core/model/frames";
import { type NormalizeState } from "@/read/structure/read-types";
import { CHECKPOINT_INTERVAL } from "./frame-replay";

const CARRY_BYTES = 64 * 1024 * 1024;

export interface ReplayCheckpoint {
  state: NormalizeState;
  nextBatch: number;
}

// Owns the live batch boundaries and small, independently owned snapshots of normalization carry.
export class GzipReplayIndex {
  private cuts = new Uint32Array(256);
  private textSizes = new Float64Array(256);
  private exactFrames = new Uint32Array(256);
  private count = 0;
  private spacing = CHECKPOINT_INTERVAL;
  private readonly checkpoints: ReplayCheckpoint[];
  private readonly checkpointBytes: number;

  constructor(head: Frame) {
    const { fractions, imageFlags } = head.positions;
    const { lattice, origin } = head.cell;
    this.checkpointBytes =
      2 * (fractions.byteLength + imageFlags.byteLength + lattice.byteLength + origin.byteLength + 256);
    this.checkpoints = [{ state: { last: head, lastExact: head }, nextBatch: 0 }];
  }

  add(
    { end, independent, textBytes }: { end: number; independent: boolean; textBytes: number },
    state: NormalizeState,
  ): void {
    if (this.count === this.cuts.length) this.grow();
    // The low bit records independent normalization; the upper 31 bits are the exclusive frame end.
    this.cuts[this.count] = end * 2 + Number(independent);
    const { last, lastExact } = state;
    this.exactFrames[this.count] = lastExact!.index;
    this.textSizes[this.count++] = textBytes;
    if (last!.index - this.checkpoints.at(-1)!.state.last!.index < this.spacing) return;
    if (this.retainedBytes + this.checkpointBytes > CARRY_BYTES) this.thin();
    const copy = copyFrame(last!);
    const exact = lastExact === last ? copy : lastExact === null ? null : copyFrame(lastExact);
    this.checkpoints.push({ state: { last: copy, lastExact: exact }, nextBatch: this.count });
  }

  get retainedBytes(): number {
    return this.checkpointBytes * this.checkpoints.length;
  }

  checkpoint(first: number): ReplayCheckpoint {
    return this.checkpoints.findLast(({ state }) => state.last!.index < Math.max(first, 1))!;
  }

  batch(index: number) {
    const cut = this.cuts[index];
    return {
      end: cut >>> 1,
      independent: (cut & 1) === 1,
      textBytes: this.textSizes[index],
      lastExact: this.exactFrames[index],
    };
  }

  private grow(): void {
    const cuts = new Uint32Array(this.count * 2);
    const textSizes = new Float64Array(this.count * 2);
    const exactFrames = new Uint32Array(this.count * 2);
    cuts.set(this.cuts);
    textSizes.set(this.textSizes);
    exactFrames.set(this.exactFrames);
    this.cuts = cuts;
    this.textSizes = textSizes;
    this.exactFrames = exactFrames;
  }

  private thin(): void {
    this.spacing *= 2;
    let kept = 1;
    for (let i = 2; i < this.checkpoints.length; i += 2) this.checkpoints[kept++] = this.checkpoints[i];
    this.checkpoints.length = kept;
  }
}
