// Exact coverage is shared by every drawable revision of a read.
import { signal } from "@preact/signals-core";
import { type DrawingStore } from "@/build/engine/drawing-store";

export type ExactRange = readonly [from: number, to: number];

export interface ExactSource {
  blocks(): readonly ExactRange[];
  request(frame: number, seek: boolean): void;
}

// The drawing coordinates identify the read across installs and edits.
const sources = new WeakMap<DrawingStore, ExactSource>();
const registered = signal(0);

export function bindExactSource(frames: DrawingStore, source: ExactSource): void {
  sources.set(frames, source);
  registered.value = registered.peek() + 1;
}

export function exactSourceOf(frames: DrawingStore | undefined): ExactSource | null {
  registered.value;
  return frames === undefined ? null : (sources.get(frames) ?? null);
}

export function addExactRange(ranges: readonly ExactRange[], added: ExactRange): readonly ExactRange[] {
  let [from, to] = added;
  const first = ranges.findIndex((range) => range[1] >= from);
  if (first === -1) return [...ranges, added];
  const existing = ranges[first];
  if (existing[0] <= from && to <= existing[1]) return ranges;
  let after = first;
  while (after < ranges.length && ranges[after][0] <= to) {
    from = Math.min(from, ranges[after][0]);
    to = Math.max(to, ranges[after][1]);
    after++;
  }
  return [...ranges.slice(0, first), [from, to], ...ranges.slice(after)];
}
