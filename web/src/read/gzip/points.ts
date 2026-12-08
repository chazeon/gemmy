// An access point of a gzip file: where a deflate block begins, and what a restart there needs.

export interface AccessPoint {
  // The compressed offset a restart reads from: the byte before the block's first byte when the block starts mid-byte.
  readonly inOffset: number;
  // How many high bits of the byte at inOffset belong to the block before; they are replayed first. 0 to 7.
  readonly bits: number;
  // The plain offset of the block's first byte.
  readonly plainOffset: number;
  // The plain bytes just before plainOffset (up to 32 KB, fewer near the start of a member): the restart's dictionary.
  readonly window: Uint8Array;
}

// What an index holds, in bytes: the windows, and 24 bytes a point for its numbers.
export function indexBytes(points: readonly AccessPoint[]): number {
  return points.reduce((total, point) => total + point.window.length + 24, 0);
}

// The last point at or before a plain offset (the points are in plain order, the first at offset 0).
export function pointFor(points: readonly AccessPoint[], plainOffset: number): AccessPoint {
  let low = 0;
  let high = points.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (points[middle].plainOffset <= plainOffset) low = middle;
    else high = middle - 1;
  }
  return points[low];
}
