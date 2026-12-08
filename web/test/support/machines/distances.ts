// The keys of the machines' pairs and links (phase-4 contract §5), as strings, "<i>|<j>|<S0>,<S1>,<S2>". A bond, cluster or
// ring pair is keyed canonically (pairKey): the smaller atom first and, for a self pair (i = j), the shift whose first
// non-zero axis is positive, so (i, j, S) and (j, i, -S) are one key. A polyhedron link is keyed by its direction
// (directedKey): the center first, never canonicalized, so the directed and the reciprocal rule of one pair keep their
// identity. S is the image of j on the unwrapped basis relative to i. The machines run on integer ids (pair-table.ts); these
// keys are made once for each machine that has a run, as the run's name.

import { type AtomImage } from "@/build/engine/types";

export type PairKey = string;
export type Shift = readonly [number, number, number];

export function pairKey(i: number, j: number, shift: Shift): PairKey {
  const flip = j < i || (i === j && firstNonZero(shift) < 0);
  const [s0, s1, s2] = flip ? [-shift[0], -shift[1], -shift[2]] : shift;
  return `${flip ? j : i}|${flip ? i : j}|${s0},${s1},${s2}`;
}

// A link's key, directed: the center image first, the ligand's shift relative to the center. Not canonicalized.
export function directedKey(center: AtomImage, ligand: AtomImage): PairKey {
  const n0 = ligand.n[0] - center.n[0];
  const n1 = ligand.n[1] - center.n[1];
  const n2 = ligand.n[2] - center.n[2];
  return `${center.atom}|${ligand.atom}|${n0},${n1},${n2}`;
}

function firstNonZero(shift: Shift): number {
  return shift.find((step) => step !== 0) ?? 0;
}
