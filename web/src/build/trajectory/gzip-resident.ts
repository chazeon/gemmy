import { type Frame } from "@/core/model/frames";

// Holds accepted native frames, with ordered keys so the farthest frame is always at an end.
export class GzipResident {
  private readonly frames = new Map<number, Frame>();
  private keys: number[] = [];
  private first = 0;
  head = 0;
  bytes = 0;

  has(from: number, to: number): boolean {
    for (let frame = from; frame < to; frame++) if (!this.frames.has(frame)) return false;
    return true;
  }

  read(from: number, to: number): Frame[] {
    return Array.from({ length: to - from }, (_, i) => this.frames.get(from + i)!);
  }

  keep(frames: readonly Frame[], limit: number): void {
    for (const frame of frames) {
      const { index } = frame;
      if (this.frames.has(index)) continue;
      const bytes = residentFrameBytes(frame);
      while (this.bytes + bytes > limit && this.frames.size > 0) {
        const farthest = this.farthest();
        if (Math.abs(farthest - this.head) < Math.abs(index - this.head)) break;
        this.drop(farthest);
      }
      if (this.bytes + bytes > limit) continue;
      this.frames.set(index, frame);
      this.keys.splice(this.lowerBound(index), 0, index);
      this.bytes += bytes;
    }
  }

  trim(limit: number): void {
    while (this.bytes > limit) this.drop(this.farthest());
  }

  private farthest(): number {
    const first = this.keys[this.first];
    const last = this.keys.at(-1)!;
    return this.head - first >= last - this.head ? first : last;
  }

  private drop(index: number): void {
    this.bytes -= residentFrameBytes(this.frames.get(index)!);
    this.frames.delete(index);
    if (index === this.keys[this.first]) this.first++;
    else this.keys.pop();
    if (this.first >= 1024 && 2 * this.first >= this.keys.length) {
      this.keys = this.keys.slice(this.first);
      this.first = 0;
    }
  }

  private lowerBound(index: number): number {
    let from = this.first;
    let to = this.keys.length;
    while (from < to) {
      const at = (from + to) >>> 1;
      if (this.keys[at] < index) from = at + 1;
      else to = at;
    }
    return from;
  }
}

export function residentFrameBytes({ cell, positions }: Frame): number {
  return (
    cell.lattice.byteLength +
    cell.origin.byteLength +
    positions.fractions.byteLength +
    positions.imageFlags.byteLength +
    512
  );
}
