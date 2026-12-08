// Half-open interval algebra over typed arrays (phase-4 contract R47; v5's motion-runs.ts is the model). An interval list is an
// Int32Array of [start, end) pairs, flat, sorted, disjoint and never adjacent: [0, 3, 3, 5] is not a list, [0, 5] is. Every
// function returns a list in that form. Pure.

import { type Run } from "@/build/engine/types";

export type Intervals = Int32Array;

export const EMPTY: Intervals = new Int32Array(0);

// Sorts flat pairs and joins the overlapping and adjacent ones; empty pairs go.
export function join(pairs: ArrayLike<number>): Intervals {
  const count = pairs.length / 2;
  const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => pairs[2 * a] - pairs[2 * b]);
  const out: number[] = [];
  for (const at of order) {
    const start = pairs[2 * at];
    const end = pairs[2 * at + 1];
    if (end <= start) continue;
    if (out.length > 0 && start <= out[out.length - 1]) out[out.length - 1] = Math.max(out[out.length - 1], end);
    else out.push(start, end);
  }
  return Int32Array.from(out);
}

// The list of the runs (any order; overlapping or adjacent runs are joined).
export function fromRuns(runs: readonly Run[]): Intervals {
  return join(runs.flatMap((run) => [run.start, run.end]));
}

export function toRuns(list: Intervals): Run[] {
  const runs: Run[] = [];
  for (let i = 0; i < list.length; i += 2) runs.push({ start: list[i], end: list[i + 1] });
  return runs;
}

// The frames in both lists.
export function intersect(a: Intervals, b: Intervals): Intervals {
  const out: number[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const start = Math.max(a[i], b[j]);
    const end = Math.min(a[i + 1], b[j + 1]);
    if (start < end) out.push(start, end);
    if (a[i + 1] < b[j + 1]) i += 2;
    else j += 2;
  }
  return Int32Array.from(out);
}

// The frames in either list.
export function union(a: Intervals, b: Intervals): Intervals {
  const both = new Int32Array(a.length + b.length);
  both.set(a);
  both.set(b, a.length);
  return join(both);
}

// The frames of `a` that are not in `b`.
export function subtract(a: Intervals, b: Intervals): Intervals {
  const out: number[] = [];
  let j = 0;
  for (let i = 0; i < a.length; i += 2) {
    let start = a[i];
    const end = a[i + 1];
    while (j < b.length && b[j + 1] <= start) j += 2;
    let at = j;
    while (at < b.length && b[at] < end) {
      if (b[at] > start) out.push(start, b[at]);
      start = Math.max(start, b[at + 1]);
      at += 2;
    }
    if (start < end) out.push(start, end);
  }
  return Int32Array.from(out);
}

export function contains(list: Intervals, k: number): boolean {
  for (let i = 0; i < list.length; i += 2) {
    if (k < list[i]) return false;
    if (k < list[i + 1]) return true;
  }
  return false;
}

// The frames where membership changes (every start and every end), ascending.
export function boundaries(list: Intervals): number[] {
  return Array.from(list);
}
