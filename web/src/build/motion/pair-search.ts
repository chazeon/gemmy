// The run's neighbor search (phase-4 contract R24.1): the engine's `PairSearch` (build/engine/run-candidates.ts) made from
// fastatoms. The engine never imports fastatoms; the worker does, here, through the reader's search over points
// (read/structure/neighbors.ts, which imports no engine type), and gives the engine this object. fastatoms must be ready
// (initStructureReader) before the first search.
//
// The far rule runs on every frame, and fastatoms builds a whole atom set to answer it, which costs more than the pair search
// of a skin list. Almost every frame has no far atom, so the rule is answered here first, for the frames where it is plain: when
// every coordinate is finite and within NEAR_CUTOFFS cutoffs of the origin, no atom is far by any of fastatoms' rules (a
// non-finite coordinate, a rounding error of a thousandth of the cutoff, a fraction past 1e6 cells, an atom outside the best
// window of 1e6 cutoffs on an open axis), and the cell is a sound one. Every other frame goes to fastatoms.

import { type PairSearch, type SearchCell } from "@/build/engine/run-candidates";
import { farAmong, neighborPairsBatch, pairsAmong } from "@/read/structure/neighbors";

// The points that are plainly near: within this many cutoffs of the origin on each axis. The farthest two are 2e5 cutoffs apart,
// inside the window of 1e6, and the rounding error of a coordinate is about 1e-16 of it, far below a thousandth of the cutoff.
const NEAR_CUTOFFS = 1e5;
// The cell's fractions of such points stay below this many cells (fastatoms refuses 1e6), and the cutoff stays within this many
// cell heights (fastatoms refuses 16).
const NEAR_CELLS = 1e5;
const MAX_HEIGHTS = 16;
const AXES = 3;
const LATTICE_VALUES = 9;

const NO_ATOMS = new Int32Array(0);

// The Frobenius norm of the inverse of a lattice (flat rows), Infinity when the cell is singular.
function inverseNorm(m: Float64Array): number {
  const c00 = m[4] * m[8] - m[5] * m[7];
  const c01 = m[5] * m[6] - m[3] * m[8];
  const c02 = m[3] * m[7] - m[4] * m[6];
  const determinant = m[0] * c00 + m[1] * c01 + m[2] * c02;
  const cofactors = [
    c00,
    m[2] * m[7] - m[1] * m[8],
    m[1] * m[5] - m[2] * m[4],
    c01,
    m[0] * m[8] - m[2] * m[6],
    m[2] * m[3] - m[0] * m[5],
    c02,
    m[1] * m[6] - m[0] * m[7],
    m[0] * m[4] - m[1] * m[3],
  ];
  let sum = 0;
  for (let k = 0; k < LATTICE_VALUES; k++) sum += cofactors[k] * cofactors[k];
  return Math.sqrt(sum) / Math.abs(determinant);
}

// Whether no atom of the cell can be far at this cutoff, by the bounds in the header.
function fastFar(cell: SearchCell, cutoff: number): Int32Array {
  const bound = NEAR_CUTOFFS * cutoff;
  let largest = 0;
  for (let k = 0; k < cell.points.length; k++) {
    const magnitude = Math.abs(cell.points[k]);
    if (!(magnitude <= bound)) return farAmong(cell, cutoff);
    if (magnitude > largest) largest = magnitude;
  }
  const norm = inverseNorm(cell.lattice);
  if (!(AXES * largest * norm <= NEAR_CELLS && cutoff * norm <= MAX_HEIGHTS)) {
    return farAmong(cell, cutoff);
  }
  return NO_ATOMS;
}

export function fastatomsSearch(): PairSearch {
  return {
    batch: neighborPairsBatch,
    pairs: pairsAmong,
    far: fastFar,
  };
}
