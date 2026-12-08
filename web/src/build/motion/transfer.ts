import { type Frame } from "@/core/model/frames";

// The transfer list of a message: the buffers of its arrays, each once, so a buffer that two arrays share is not listed
// twice (a repeated buffer is an error when it is transferred).

// The buffers of the given views (any number: they are not spread), without repeats, in the order they are given.
export function transferList(views: Iterable<ArrayBufferView>): ArrayBuffer[] {
  const buffers = new Set<ArrayBufferLike>();
  for (const view of views) buffers.add(view.buffer);
  return [...buffers] as ArrayBuffer[];
}

// The typed arrays of native frames (R24.2): each one's lattice, origin, fractions and image flags.
export function frameViews(frames: readonly Frame[]): ArrayBufferView[] {
  return frames.flatMap(({ cell, positions }) => [
    cell.lattice,
    cell.origin,
    positions.fractions,
    positions.imageFlags,
  ]);
}
