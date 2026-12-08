// Positions and lattices between frames (phase-4 contract §2, "Changing cells and the effective sample"). A lattice is nine
// numbers, row-major, its rows the cell vectors (core/geom/lattice.ts). Pure: no state, no DOM.

import { cartesianInto, determinant, inverse3 } from "@/core/geom/lattice";
import { type Vec3 } from "@/core/model/ids";

// The cell and the run's translation of one frame: what a fraction needs to become a Cartesian position.
export interface FrameCell {
  lattice: Float64Array;
  // t(k), the keep-centered translation in fractions (§2, "Changing cells"); zero for a structure.
  translation: Vec3;
}

// The effective sample of an interval (§2): the frame k and the interpolation alpha every drawn position uses.
export interface EffectiveSample {
  k: number;
  alphaEff: number;
}

// Three numbers built from a function of the axis (0, 1, 2).
export function fromAxes(value: (axis: number) => number): Vec3 {
  return [value(0), value(1), value(2)];
}

// The Cartesian position of a fraction: p · L, the row vector of fractions times the cell's rows (§2).
function positionOf(fraction: Vec3, lattice: Float64Array): Vec3 {
  const out = new Float64Array(3);
  cartesianInto(fraction, 0, lattice, out, 0);
  return fromAxes((axis) => out[axis]);
}

// An image's position on a frame: (p + n + t) · L, with p the atom's fraction, n its integer shift and t the run's translation.
export function placedPosition(fraction: Vec3, shift: Vec3, cell: FrameCell): Vec3 {
  return positionOf(
    fromAxes((axis) => fraction[axis] + shift[axis] + cell.translation[axis]),
    cell.lattice,
  );
}

// The fractions of a Cartesian position in the cell: f = p · L⁻¹, the inverse of the same lattice (§2).
export function fractionsOf(position: Vec3, lattice: Float64Array): Vec3 {
  const inverse = inverse3(lattice);
  return fromAxes(
    (axis) => position[0] * inverse[axis] + position[1] * inverse[3 + axis] + position[2] * inverse[6 + axis],
  );
}

// A vector at alpha between two frames, linear in alpha (§2: p and t are interpolated linearly).
export function interpolateVector(from: Vec3, to: Vec3, alpha: number): Vec3 {
  return fromAxes((axis) => from[axis] + (to[axis] - from[axis]) * alpha);
}

// A lattice at alpha between two frames, linear entry by entry (§2: L is interpolated linearly).
export function interpolateLattice(from: Float64Array, to: Float64Array, alpha: number): Float64Array {
  return Float64Array.from(from, (entry, index) => entry + (to[index] - entry) * alpha);
}

// Row r of a flat lattice as a vector.
function latticeRow(lattice: ArrayLike<number>, row: number): Vec3 {
  return [lattice[3 * row], lattice[3 * row + 1], lattice[3 * row + 2]];
}

// The determinant of the matrix whose rows are the three given vectors.
function rowsDeterminant(first: Vec3, second: Vec3, third: Vec3): number {
  return determinant(Float64Array.from([...first, ...second, ...third]));
}

// The coefficients c0..c3 of det L(α) = c0 + c1 α + c2 α² + c3 α³ with L(α) = A + α (B - A), by row linearity (§2).
// Each row of L(α) is a row of A plus α times the matching row of E = B - A.
function determinantCubic(from: Float64Array, to: Float64Array): number[] {
  const a = [0, 1, 2].map((row) => latticeRow(from, row));
  const e = [0, 1, 2].map((row) => {
    const target = latticeRow(to, row);
    return [target[0] - a[row][0], target[1] - a[row][1], target[2] - a[row][2]] as Vec3;
  });
  const c0 = rowsDeterminant(a[0], a[1], a[2]);
  const c3 = rowsDeterminant(e[0], e[1], e[2]);
  const c1 = rowsDeterminant(e[0], a[1], a[2]) + rowsDeterminant(a[0], e[1], a[2]) + rowsDeterminant(a[0], a[1], e[2]);
  const c2 = rowsDeterminant(a[0], e[1], e[2]) + rowsDeterminant(e[0], a[1], e[2]) + rowsDeterminant(e[0], e[1], a[2]);
  return [c0, c1, c2, c3];
}

// The cubic's value at alpha (Horner's rule).
function cubicAt(coefficients: readonly number[], alpha: number): number {
  const [c0, c1, c2, c3] = coefficients;
  return c0 + alpha * (c1 + alpha * (c2 + alpha * c3));
}

// The roots of the derivative c1 + 2 c2 α + 3 c3 α² that lie strictly inside (0, 1): the cubic's turning points.
function turningPoints(coefficients: readonly number[]): number[] {
  const [, c1, c2, c3] = coefficients;
  const a = 3 * c3;
  const b = 2 * c2;
  let roots: number[];
  if (a === 0) {
    roots = b === 0 ? [] : [-c1 / b];
  } else {
    const discriminant = b * b - 4 * a * c1;
    if (discriminant < 0) roots = [];
    else roots = [(-b - Math.sqrt(discriminant)) / (2 * a), (-b + Math.sqrt(discriminant)) / (2 * a)];
  }
  return roots.filter((root) => root > 0 && root < 1);
}

// Whether the interval from frame k to k+1 steps (§2): det L(α) has a root in [0, 1], or its smallest |det| over [0, 1]
// is below 1e-6 · min(|det L_k|, |det L_k+1|). The smallest is taken at the endpoints and the turning points, where the
// cubic's |value| is extreme when it has no sign change.
export function intervalSteps(from: Float64Array, to: Float64Array): boolean {
  const coefficients = determinantCubic(from, to);
  const points = [0, ...turningPoints(coefficients).sort((x, y) => x - y), 1];
  const values = points.map((alpha) => cubicAt(coefficients, alpha));
  const crossesZero =
    values.includes(0) ||
    values.some((value, index) => index > 0 && Math.sign(values[index - 1]) * Math.sign(value) < 0);
  if (crossesZero) return true;
  const smallest = Math.min(...values.map(Math.abs));
  const scale = Math.min(Math.abs(determinant(from)), Math.abs(determinant(to)));
  return smallest < 1e-6 * scale;
}

// The effective sample of the interval at alpha (§2). A stepping interval is drawn at frame k for every alpha below 1, so
// its alpha is 0; otherwise the sample is (k, alpha).
export function effectiveSample(k: number, alpha: number, from: Float64Array, to: Float64Array): EffectiveSample {
  return { k, alphaEff: intervalSteps(from, to) ? 0 : alpha };
}

// Which intervals of a run step, found when the head first asks and kept: the main thread asks for the interval under the play
// head on every tick, and the answer is a cubic's roots. The run's frames only grow, so an interval's answer never changes.
export class SteppingIntervals {
  private readonly steps = new Map<number, boolean>();

  constructor(private readonly lattices: (k: number) => Float64Array) {}

  // The effective sample of the head at frame k and share alpha, for a run of `frames` frames.
  at(k: number, alpha: number, frames: number): EffectiveSample {
    return { k, alphaEff: alpha === 0 || k + 1 >= frames || this.stepsAt(k) ? 0 : alpha };
  }

  // Whether the interval from frame k to frame k + 1 steps (intervalSteps).
  stepsAt(k: number): boolean {
    const known = this.steps.get(k);
    if (known !== undefined) return known;
    const step = intervalSteps(this.lattices(k), this.lattices(k + 1));
    this.steps.set(k, step);
    return step;
  }
}
