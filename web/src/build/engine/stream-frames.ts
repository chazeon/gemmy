// Each stage can release its input once the next stage has consumed it.
import { type Vec3 } from "@/core/model/ids";
import { type FrameCandidates } from "./run-candidates";
import { type FrameSource } from "./run-facts";
import { farMaskOf } from "./run-machines";

export interface FarChange {
  atom: number;
  far: boolean;
}

export interface StreamFrame {
  lattice: Float64Array;
  fractions: Float64Array;
  origin: Float64Array;
  // 1 for an atom that is far on the frame, and the same atoms as a sorted list.
  far: Uint8Array;
  farList: Int32Array;
  // The atoms whose far flag differs from the frame before's (all far atoms on frame 1), ascending.
  farChanges: FarChange[];
  translation: Vec3;
}

// The atoms in `now` and not in `before`, far, and those in `before` and not in `now`, not far, ascending (both lists sorted).
function farChangesOf(before: Int32Array, now: Int32Array): FarChange[] {
  const changes: FarChange[] = [];
  let b = 0;
  let n = 0;
  while (b < before.length || n < now.length) {
    const x = b < before.length ? before[b] : Number.POSITIVE_INFINITY;
    const y = n < now.length ? now[n] : Number.POSITIVE_INFINITY;
    if (x === y) {
      b += 1;
      n += 1;
    } else if (x < y) {
      changes.push({ atom: x, far: false });
      b += 1;
    } else {
      changes.push({ atom: y, far: true });
      n += 1;
    }
  }
  return changes;
}

export class FrameBuffer {
  private first = 0;
  private items: StreamFrame[] = [];
  private farBefore = new Int32Array(0);
  sawFar = false;

  // The number of frames pushed so far.
  get count(): number {
    return this.first + this.items.length;
  }

  push(source: FrameSource, candidates: FrameCandidates): StreamFrame {
    const frame: StreamFrame = {
      lattice: source.lattice,
      fractions: source.fractions,
      origin: Float64Array.from(source.origin),
      far: farMaskOf(candidates, source.fractions.length / 3),
      farList: candidates.far,
      farChanges: farChangesOf(this.farBefore, candidates.far),
      translation: [0, 0, 0],
    };
    this.farBefore = candidates.far;
    this.sawFar ||= candidates.far.length > 0;
    this.items.push(frame);
    return frame;
  }

  at(k: number): StreamFrame {
    return this.items[k - this.first];
  }

  // Drops the frames before k.
  release(k: number): void {
    if (k <= this.first) return;
    this.items.splice(0, k - this.first);
    this.first = k;
  }
}
