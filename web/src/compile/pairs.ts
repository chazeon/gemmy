// Candidate pairs: the atom pairs close enough to matter for bonds and polyhedra on one frame, given in the unwrapped
// frame (docs/plans/motion.md §2, §4 and §5.2). compile/candidates.ts makes them and compile/connectivity.ts reads them.
import { type Shift, negateShift } from "./sites";

// The pairs of one frame. Pair p joins atom i[p] to the image of atom j[p] shifted by whole cells
// (shift[3p], shift[3p + 1], shift[3p + 2]), in the unwrapped frame: the shift is the one that keeps this image next to
// atom i in every frame, not the wrapped shift a neighbor list gives on that frame alone. distance[p] is in Å.
export interface CandidatePairs {
  readonly i: Int32Array;
  readonly j: Int32Array;
  readonly shift: Int32Array;
  readonly distance: Float64Array;
}

// A pair's identity across frames: the string pairKey builds.
export type PairKey = string;

// The one rule for which order a pair is written in: the smaller atom first, and for a self pair the positive shift. A pair
// is canonical when it already is in that order.
function isCanonical(i: number, j: number, shift: Shift): boolean {
  return j > i || isSelfPairWithPositiveShift(i, j, shift);
}

// A pair (i, j, S) is the same bond as (j, i, −S), so its identity is the canonical one of the two. An atom bonded to its
// own image is a self pair, and the one of its two orders with the positive shift at its first non-zero axis names it.
export function pairKey(i: number, j: number, shift: Shift): PairKey {
  const pair = canonicalPair(i, j, shift);
  return `${pair.i}-${pair.j}:${pair.shift.join(",")}`;
}

// A pair in the order isCanonical picks: the same bond, written with the smaller atom first (see pairKey).
export interface CanonicalPair {
  i: number;
  j: number;
  shift: Shift;
}

export function canonicalPair(i: number, j: number, shift: Shift): CanonicalPair {
  if (isCanonical(i, j, shift)) return { i, j, shift };
  return { i: j, j: i, shift: negateShift(shift) };
}

function isSelfPairWithPositiveShift(i: number, j: number, shift: Shift): boolean {
  return i === j && firstNonZero(shift) >= 0;
}

function firstNonZero(shift: Shift): number {
  return shift.find((step) => step !== 0) ?? 0;
}
