// The cell as numbers: its rows flat (row-major), its determinant and inverse, and the conversions between fractional and
// Cartesian positions. One definition each, for the compile (compile/motion.ts, candidates.ts), the readers
// (structure/made-up-box.ts, neighbors.ts, binary/steps.ts) and the panel's pair distances. A lattice row is a cell vector, and
// a Cartesian point p is the fraction f times the rows, p = f · M. No three.js: the arithmetic is written out in the order the
// goldens and the Python twins were made with, which Matrix3's determinant and inverse (it multiplies by the reciprocal of the
// determinant) do not keep to the last bit.
import type { Vec3 } from "../types";
import { COORDS } from "./axes";

// The determinant of a 3 × 3 matrix of nine numbers, row-major (a lattice's rows, flat).
export function determinant(matrix: ArrayLike<number>): number {
  return (
    matrix[0] * (matrix[4] * matrix[8] - matrix[5] * matrix[7]) -
    matrix[1] * (matrix[3] * matrix[8] - matrix[5] * matrix[6]) +
    matrix[2] * (matrix[3] * matrix[7] - matrix[4] * matrix[6])
  );
}

// The lattice rows as nine numbers, row-major.
export function flatLattice(rows: readonly (readonly number[])[]): Float64Array {
  const flat = new Float64Array(COORDS * COORDS);
  for (let row = 0; row < COORDS; row++) {
    for (let column = 0; column < COORDS; column++) flat[COORDS * row + column] = rows[row][column];
  }
  return flat;
}

// Cartesian positions of every atom: its fractional coordinates times the flat lattice, COORDS numbers per atom. Written
// into out when given, else into a new array.
export function cartesian(
  fractional: Float64Array,
  lattice: Float64Array,
  out: Float64Array = new Float64Array(fractional.length),
): Float64Array {
  for (let atom = 0; atom < fractional.length / COORDS; atom++) {
    cartesianInto(fractional, COORDS * atom, lattice, out, COORDS * atom);
  }
  return out;
}

// The Cartesian position of a fraction, written into out at `to`: the fraction (the COORDS numbers at `from` in
// `fractions`) times the flat cell's rows, summed over the rows. This is the convention compile/lattice.ts uses for `along`.
// Shared by the point positions here and the candidate distances (compile/candidates.ts).
export function cartesianInto(
  fractions: ArrayLike<number>,
  from: number,
  cell: ArrayLike<number>,
  out: Float32Array | Float64Array,
  to: number,
): void {
  for (let coordinate = 0; coordinate < COORDS; coordinate++) {
    let position = 0;
    for (let row = 0; row < COORDS; row++) position += fractions[from + row] * cell[row * COORDS + coordinate];
    out[to + coordinate] = position;
  }
}

// Cartesian positions (flat, three per atom) as fractional coordinates in the cell, not wrapped. The cell has a volume.
export function fractionalOf(positions: ArrayLike<number>, lattice: readonly Vec3[]): Float64Array {
  const inverse = inverseRows(lattice);
  const count = positions.length / 3;
  const scaled = new Float64Array(3 * count);
  for (let atom = 0; atom < count; atom++) {
    const x = positions[3 * atom];
    const y = positions[3 * atom + 1];
    const z = positions[3 * atom + 2];
    for (let axis = 0; axis < 3; axis++) {
      scaled[3 * atom + axis] = x * inverse[axis] + y * inverse[3 + axis] + z * inverse[6 + axis];
    }
  }
  return scaled;
}

// The inverse of the 3 × 3 matrix whose rows are the lattice vectors, row-major: a Cartesian point p is fractional f when
// p = f · M, so f = p · M⁻¹.
function inverseRows(rows: readonly Vec3[]): number[] {
  const [a, b, c] = rows;
  const cross = (u: Vec3, v: Vec3): Vec3 => [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0],
  ];
  const det = determinant(rows.flat());
  // The inverse's columns are the cross products of the other two rows over the determinant.
  const columns = [cross(b, c), cross(c, a), cross(a, b)].map((v) => v.map((x) => x / det));
  return [0, 1, 2].flatMap((row) => columns.map((column) => column[row]));
}
