// The made-up cell of a structure with no cell (reader contract R27): an axis-aligned box around the atoms' extent, with
// NO_CELL_MARGIN on every side. readers/record.py's box_around is the Python twin.
import { determinant } from "../geom/lattice";
import type { Vec3 } from "../types";
import type { Structure } from "./structure";

// The space the box leaves between its atoms and each of its six faces, in angstroms. The same value as NO_CELL_MARGIN in
// readers/record.py (tests/test_shared_constants.py checks they match).
export const NO_CELL_MARGIN = 2.0;
// A cell with less volume than this has no cell. The same bound as NO_VOLUME in readers/record.py.
const NO_VOLUME = 1e-9;

// The refusal of a read that has neither a cell nor an atom to put a made-up cell around.
export function noCellError(name: string): Error {
  return new Error(`${name} has no cell; give it a lattice (non-periodic axes can be a box around the atoms).`);
}

// The refusal of a file whose positions are fractions of its cell (a POSCAR, an XDATCAR, a CIF) when the cell is zero: the
// fractions have no place. readers/record.py's zero_cell_error is the Python twin.
export function zeroCellError(name: string): Error {
  return new Error(`${name}: its cell is zero, so its fractional positions have no place`);
}

// What the page says about a structure whose cell was made up, in its details card's notes.
export const NO_CELL_NOTE = "No cell in the file: shown in a non-periodic box around its atoms.";

// A made-up box: its three lattice rows, and its corner in the file's coordinates. The atoms are measured from the corner
// (the box's origin), so they keep their distances.
export interface MadeUpBox {
  lattice: [Vec3, Vec3, Vec3];
  corner: Vec3;
}

// Frame 1's cell for the frames after it: the file's own (corner zero), or the made-up box.
export function boxOf(first: Structure): MadeUpBox {
  return { lattice: first.lattice, corner: first.madeUpCorner ?? [0, 0, 0] };
}

// Whether the cell's three rows enclose a volume.
export function hasVolume(cell: ArrayLike<number>): boolean {
  return Math.abs(determinant(cell)) >= NO_VOLUME;
}

// The box around atoms at these Cartesian positions (flat, three per atom; at least one atom): each side is the extent
// plus two margins.
export function boxAround(positions: ArrayLike<number>): MadeUpBox {
  const low: Vec3 = [Infinity, Infinity, Infinity];
  const high: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < positions.length; k++) {
    const axis = k % 3;
    low[axis] = Math.min(low[axis], positions[k]);
    high[axis] = Math.max(high[axis], positions[k]);
  }
  const corner = low.map((value) => value - NO_CELL_MARGIN) as Vec3;
  const sides = high.map((value, axis) => value + NO_CELL_MARGIN - corner[axis]);
  return {
    lattice: [
      [sides[0], 0, 0],
      [0, sides[1], 0],
      [0, 0, sides[2]],
    ],
    corner,
  };
}

// The fractional coordinates (flat) of Cartesian positions in a made-up box.
export function fractionalIn(box: MadeUpBox, positions: ArrayLike<number>): Float64Array {
  const fractional = new Float64Array(positions.length);
  for (let k = 0; k < positions.length; k++) {
    const axis = k % 3;
    fractional[k] = (positions[k] - box.corner[axis]) / box.lattice[axis][axis];
  }
  return fractional;
}
