// R17 for the normalizer: a wrapped frame's unwrapped fractions from the previous frame's. The previous frame is first
// expressed in the current frame's cell through Cartesian, so a cell that changes (an NPT step, a LAMMPS tilt flip) never
// makes the step a minimum image of scaled coordinates across two different cells. Then the molecule-aware step (unwrapStep)
// is taken on the periodic axes. Inputs are in canonical atom order.
import { COORDS } from "@/core/geom/axes";
import { inverse3 } from "@/core/geom/lattice";
import { type Cell } from "@/core/model/frames";
import { type Bool3 } from "@/core/model/ids";
import { type UnwrapForest } from "../unwrap-forest";

// A bonded pair whose vector changes by this fraction of a cell or more between two frames (after its minimum image) may
// have been reconstructed wrongly: the caller names those atoms in a `half-cell` note.
export const HALF_CELL_WARNING = 0.25;

// The previous frame's unwrapped fractions, in the current frame's cell: the same Cartesian positions, measured from the
// current origin along the current lattice. In fractions that is one affine map, u' = u M + d, with M = L_prev L_cur^-1 and
// d = (origin_prev - origin_cur) L_cur^-1 (rows of L are a, b, c), worked out once per frame; each atom then costs nine
// products. Written into `out`, returned.
export function carriedInto(
  previousCell: Cell,
  previousUnwrapped: Float64Array,
  currentCell: Cell,
  out: Float64Array,
): Float64Array {
  const inverse = inverse3(currentCell.lattice);
  const L = previousCell.lattice;
  const m = new Float64Array(9);
  const d = new Float64Array(3);
  for (let j = 0; j < COORDS; j++) {
    for (let i = 0; i < COORDS; i++) {
      let sum = 0;
      for (let k = 0; k < COORDS; k++) sum += L[COORDS * i + k] * inverse[COORDS * k + j];
      m[COORDS * i + j] = sum;
    }
    let shift = 0;
    for (let k = 0; k < COORDS; k++)
      shift += (previousCell.origin[k] - currentCell.origin[k]) * inverse[COORDS * k + j];
    d[j] = shift;
  }
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8] = m;
  const [d0, d1, d2] = d;
  for (let at = 0; at < previousUnwrapped.length; at += COORDS) {
    const x = previousUnwrapped[at];
    const y = previousUnwrapped[at + 1];
    const z = previousUnwrapped[at + 2];
    out[at] = x * m0 + y * m3 + z * m6 + d0;
    out[at + 1] = x * m1 + y * m4 + z * m7 + d1;
    out[at + 2] = x * m2 + y * m5 + z * m8 + d2;
  }
  return out;
}

// A wrapped frame's unwrapped fractions in its own cell, and the atoms whose bond to their parent in the forest changed by
// HALF_CELL_WARNING of a cell or more on a periodic axis. Open axes are taken as read.
export function unwrapFrame(
  previousCell: Cell,
  previousUnwrapped: Float64Array,
  currentCell: Cell,
  wrapped: Float64Array,
  periodic: Bool3,
  forest: UnwrapForest,
): { unwrapped: Float64Array; halfCell: number[] } {
  const previous = carriedInto(
    previousCell,
    previousUnwrapped,
    currentCell,
    new Float64Array(previousUnwrapped.length),
  );
  const unwrapped = unwrapStep(previous, wrapped, periodic, forest);
  return { unwrapped, halfCell: jumpedLinks(previous, wrapped, periodic, forest) };
}

// The atoms with a parent whose link vector, from the previous frame to this one, moved by HALF_CELL_WARNING or more of a
// cell on a periodic axis once taken by its minimum image.
function jumpedLinks(previous: Float64Array, wrapped: Float64Array, periodic: Bool3, forest: UnwrapForest): number[] {
  const jumped: number[] = [];
  const { parent } = forest;
  for (let atom = 0; atom < parent.length; atom++) {
    const from = parent[atom];
    if (from < 0) continue;
    for (let axis = 0; axis < COORDS; axis++) {
      if (!periodic[axis]) continue;
      const a = COORDS * atom + axis;
      const b = COORDS * from + axis;
      const change = wrapped[a] - wrapped[b] - (previous[a] - previous[b]);
      if (Math.abs(change - Math.floor(change + 0.5)) >= HALF_CELL_WARNING) {
        jumped.push(atom);
        break;
      }
    }
  }
  return jumped;
}

// R17: a frame's unwrapped coordinates, one molecule at a time (forest, from frame 1). Inside a molecule each atom keeps its
// place relative to its parent: the parent-to-atom vector changes by its minimum image from the previous frame's. A
// molecule's root steps by its own minimum image. Then the molecule moves by whole cells, so that the step of its center
// (the mean of its atoms) from the previous frame is in [-0.5, 0.5). The steps are in fractional coordinates, so a cell that
// changes from frame to frame still unwraps (once the previous frame is carried into the cell, `carriedInto`). A non-periodic
// axis is as read. `raw` is the frame as read (wrapped) and `previous` the previous frame's unwrapped coordinates, which
// already carry the whole cells of every earlier step.
export function unwrapStep(
  previous: Float64Array,
  raw: Float64Array,
  pbc: readonly boolean[],
  forest: UnwrapForest,
): Float64Array {
  const unwrapped = raw.slice();
  const stepSums = new Float64Array(forest.size.length);
  for (let axis = 0; axis < COORDS; axis++) {
    if (pbc[axis]) unwrapAxis(previous, raw, axis, forest, unwrapped, stepSums);
  }
  return unwrapped;
}

// One periodic axis of unwrapStep, written into `unwrapped` (which holds `raw`). `stepSums` is scratch, one per molecule.
function unwrapAxis(
  previous: Float64Array,
  raw: Float64Array,
  axis: number,
  forest: UnwrapForest,
  unwrapped: Float64Array,
  stepSums: Float64Array,
): void {
  const { order, parent, molecule, size } = forest;
  stepSums.fill(0);
  for (const atom of order) {
    const at = COORDS * atom + axis;
    const parentAt = COORDS * parent[atom] + axis;
    unwrapped[at] =
      parent[atom] < 0
        ? previous[at] + minimumImage(raw[at] - previous[at])
        : unwrapped[parentAt] +
          (previous[at] - previous[parentAt]) +
          minimumImage(raw[at] - raw[parentAt] - (previous[at] - previous[parentAt]));
    stepSums[molecule[atom]] += unwrapped[at] - previous[at];
  }
  for (let atom = 0; atom < molecule.length; atom++) {
    const m = molecule[atom];
    unwrapped[COORDS * atom + axis] -= Math.floor(stepSums[m] / size[m] + 0.5);
  }
}

// The step moved into [-0.5, 0.5) by a whole number. Math.floor(x + 0.5) is the whole number that does it, and it keeps
// a step of exactly half a cell at -0.5, as R17 says.
function minimumImage(step: number): number {
  return step - Math.floor(step + 0.5);
}

// The whole cells the read's unwrap is ahead of a batch's own unwrap, per atom and axis: the batch's first frame's
// unwrapped fractional coordinates less its raw ones, rounded (both are the raw plus whole cells, so the rounding is exact).
// Every frame of the batch is ahead by the same whole cells, because a batch's unwrap steps are the same either way.
export function batchOffset(unwrapped: ArrayLike<number>, raw: ArrayLike<number>): Int32Array {
  const offset = new Int32Array(raw.length);
  for (let k = 0; k < raw.length; k++) offset[k] = Math.round(unwrapped[k] - raw[k]);
  return offset;
}
