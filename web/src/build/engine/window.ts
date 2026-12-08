// The window and the images of one unit (phase-4 contract §2, E§3.5): the band, the start and hold tests per axis, the images
// of an atom placed alone and of a center, the Cartesian limits and the outlines. Pure:
// fractions per axis in, numbers and segments out. Shifts are integer triples; a cell's rows are its vectors.

import { BOX_AXES, cellBox, type LatticeRows, MAX_IMAGES_PER_AXIS } from "@/build/rules/lattice";
import { inverse3 } from "@/core/geom/lattice";
import { type Vec3 } from "@/core/model/ids";
import { type CellBox } from "@/core/model/scene-shapes";
import { type FrameCell, fromAxes, placedPosition } from "./transform";
import { type Run } from "./types";

// "periodic": the axis repeats, so an image may sit at any integer shift. "cut": an open axis the window clips. "uncut": an
// open axis the window does not clip; it admits always (§2, "Open axes").
export type AxisKind = "periodic" | "cut" | "uncut";

// The window of a unit: its bounds per axis as fractions, and each axis's kind.
export interface Window {
  low: Vec3;
  high: Vec3;
  kinds: [AxisKind, AxisKind, AxisKind];
}

// One candidate image of a unit on one frame: its shift, and whether it starts there and whether it holds there (§2).
// Holding includes starting, since the hold test is the wider one (§2, "Start and hold").
export interface ShiftTest {
  shift: Vec3;
  starts: boolean;
  holds: boolean;
}

// A debounced run of one image: its shift and the half-open frame range it is drawn on.
export interface UnitRun extends Run {
  shift: Vec3;
}

// Cartesian limits per axis, inclusive; an open-ended side is ±Infinity (§2, "Cartesian limits").
export interface CartesianLimits {
  low: Vec3;
  high: Vec3;
}

// The floor of the band's length, in Å: above thermal motion, so vibration alone does not end a run (R53).
const BAND_FLOOR = 0.5; // Å, R53: above thermal motion

export function imageHoldLength(hysteresis: number, maxDistance: number): number {
  return hysteresis > 0 ? Math.max(hysteresis * maxDistance, BAND_FLOOR) : 0;
}

// The band per axis (§1.4): b_i = max(eps, λ / ℓ_i), with ℓ_i = 1 / |column i of L⁻¹| the spacing of the lattice planes
// normal to axis i. The length λ = max(h · d, BAND_FLOOR) for h > 0 (d the largest visible max_distance, 0 when there is
// none), and λ = 0 for h = 0 (R53). So with h = 0 the band is eps on every axis; with h > 0 it is at least BAND_FLOOR / ℓ_i.
export function edgeBand(lattice: Float64Array, eps: number, hysteresis: number, maxDistance: number): Vec3 {
  const inverse = inverse3(lattice);
  const length = imageHoldLength(hysteresis, maxDistance);
  const band = (axis: number): number => {
    const columnLength = Math.hypot(inverse[axis], inverse[3 + axis], inverse[6 + axis]);
    const planeSpacing = 1 / columnLength;
    return Math.max(eps, length / planeSpacing);
  };
  return fromAxes(band);
}

// Whether a position x on one axis passes that axis's test with the given margin (§2). An atom is inclusive on
// [lo - margin, hi + margin]. A center on a periodic axis is half-open on [lo - margin, hi + margin - 2 eps), which with
// margin = eps is [lo - eps, hi - eps): the low-side copy counts (§2, "Molecule and fragment centers"). An uncut axis always passes.
function passesAxis(
  kind: AxisKind,
  centered: boolean,
  x: number,
  low: number,
  high: number,
  eps: number,
  margin: number,
): boolean {
  if (kind === "uncut") return true;
  if (centered && kind === "periodic") return low - margin <= x && x < high + margin - 2 * eps;
  return low - margin <= x && x <= high + margin;
}

// The integer shifts on one axis whose position passes the hold test (§2): the candidates. Zero on an open axis.
// Inclusive first..last. For a center the last shift is the last one with x + n below hi + margin - 2 eps.
function shiftRange(
  kind: AxisKind,
  centered: boolean,
  x: number,
  low: number,
  high: number,
  eps: number,
  margin: number,
): [number, number] {
  if (kind !== "periodic") return [0, 0];
  const first = Math.ceil(low - margin - x);
  const last = centered ? Math.ceil(high + margin - 2 * eps - x) - 1 : Math.floor(high + margin - x);
  return [first, last];
}

// Whether a Cartesian position lies inside the limits, inclusive (§2, "Cartesian limits"; no eps, no band).
export function withinLimits(position: Vec3, limits: CartesianLimits): boolean {
  return [0, 1, 2].every((axis) => limits.low[axis] <= position[axis] && position[axis] <= limits.high[axis]);
}

// The candidate shifts of a fraction (an atom's, or a center's when centered) with their start and hold flags (§2). Starts
// use margin eps; holds use the band. The window tests leave out the Cartesian limits: those cut per frame (§2).
function shiftTests(fraction: Vec3, window: Window, eps: number, band: Vec3, centered: boolean): ShiftTest[] {
  const ranges = [0, 1, 2].map((axis) =>
    shiftRange(window.kinds[axis], centered, fraction[axis], window.low[axis], window.high[axis], eps, band[axis]),
  );
  ranges.forEach(([first, last], axis) => {
    if (last - first + 1 > MAX_IMAGES_PER_AXIS) {
      const name = BOX_AXES[axis];
      throw new Error(
        `box range ${name} gives ${last - first + 1} images along ${name} for one site (more than MAX_IMAGES_PER_AXIS = ${MAX_IMAGES_PER_AXIS}); narrow the box range ${name}.`,
      );
    }
  });
  // Bit 0 means start and bit 1 means hold on this axis. Intersect the flags across the three axes.
  const flags = ranges.map(([first, last], axis) => {
    const { kinds, low, high } = window;
    const out: number[] = [];
    for (let shift = first; shift <= last; shift++) {
      const x = fraction[axis] + shift;
      const starts = passesAxis(kinds[axis], centered, x, low[axis], high[axis], eps, eps);
      const holds = passesAxis(kinds[axis], centered, x, low[axis], high[axis], eps, band[axis]);
      out.push(Number(starts) | (Number(holds) << 1));
    }
    return out;
  });
  const tests: ShiftTest[] = [];
  let zero: ShiftTest | undefined;
  for (let i = 0; i < flags[0].length; i++) {
    for (let j = 0; j < flags[1].length; j++) {
      for (let k = 0; k < flags[2].length; k++) {
        const result = flags[0][i] & flags[1][j] & flags[2][k];
        if (result === 0) continue;
        const shift: Vec3 = [ranges[0][0] + i, ranges[1][0] + j, ranges[2][0] + k];
        const test = { shift, starts: (result & 1) !== 0, holds: (result & 2) !== 0 };
        if (shift[0] === 0 && shift[1] === 0 && shift[2] === 0) zero = test;
        else tests.push(test);
      }
    }
  }
  if (zero !== undefined) tests.unshift(zero);
  return tests;
}

// The images of an atom placed alone at fraction f on a frame (§2, "Atoms placed alone"): inclusive window tests.
export function atomShiftTests(fraction: Vec3, window: Window, eps: number, band: Vec3): ShiftTest[] {
  return shiftTests(fraction, window, eps, band, false);
}

// The images of a molecule or fragment center c on a frame (§2, "Molecule and fragment centers"): half-open on periodic axes,
// one per period. A center is not limited: its members are (§2, "Cartesian limits").
export function centerShiftTests(center: Vec3, window: Window, eps: number, band: Vec3): ShiftTest[] {
  return shiftTests(center, window, eps, band, true);
}

// Whether the image at shift n of a fraction passes the Cartesian limits on a frame: its position (p + n + t) · L (§2). This
// cut runs per frame after the window tests and the debounce, so a cut frame never resets a hold.
export function imageWithinLimits(fraction: Vec3, shift: Vec3, cell: FrameCell, limits: CartesianLimits): boolean {
  return withinLimits(placedPosition(fraction, shift, cell), limits);
}

// Resolve equal starts by the longer filled run and then the lowest shift.
export function preferredImage(a: UnitRun, b: UnitRun): boolean {
  if (a.start !== b.start) return a.start > b.start;
  if (a.end !== b.end) return a.end > b.end;
  for (let axis = 0; axis < 3; axis++) {
    if (a.shift[axis] !== b.shift[axis]) return a.shift[axis] < b.shift[axis];
  }
  return false;
}

// The window's bounds per axis (§2, "Outlines"): the window's own, except that an uncut open axis spans the extent of the
// visible atom images' fractions on that axis (`visibleFractions`, at the effective sample), or its own bounds when there are none.
export function windowBounds(window: Window, visibleFractions: readonly Vec3[]): { low: Vec3; high: Vec3 } {
  const low: Vec3 = [...window.low];
  const high: Vec3 = [...window.high];
  if (visibleFractions.length > 0) {
    for (let axis = 0; axis < 3; axis++) {
      if (window.kinds[axis] !== "uncut") continue;
      const along = visibleFractions.map((fraction) => fraction[axis]);
      low[axis] = Math.min(...along);
      high[axis] = Math.max(...along);
    }
  }
  return { low, high };
}

// The document's display box (§6.1): the box of windowBounds as an origin and edge vectors of the unit cell.
export function displayBox(window: Window, cell: LatticeRows, visibleFractions: readonly Vec3[]): CellBox {
  const { low, high } = windowBounds(window, visibleFractions);
  return cellBox(cell, { a: [low[0], high[0]], b: [low[1], high[1]], c: [low[2], high[2]] });
}
