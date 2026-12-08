// R17's molecule-aware unwrap (web/src/read/structure/unwrap-forest.ts, normalize/unwrap.ts unwrapStep),
// run in-process on synthetic trajectories: a 6-ring of carbon (bonds 1.4 Å) that moves over half a cell per frame stays
// whole, in a cubic and in a triclinic cell; a slow trajectory unwraps as each atom alone would; a batch's unwrap differs
// from the read's by whole cells per atom.
import { beforeAll, describe, expect, it } from "vitest";
import { initStructureReader } from "@/read/structure/fastatoms";
import { seededRandom } from "../support/random-walk";
import { unwrapSynthetic } from "../support/unwrap-synthetic";

const BOND = 1.4;
const RING = 6;
const CUBIC = [
  [10.0, 0, 0],
  [0, 10.0, 0],
  [0, 0, 10.0],
] as number[][];
const FAST = [0.45, 0.7, 0.55, 0.62, 0.48, 0.66, 0.51, 0.7];

type Matrix = number[][];
type Vector = number[];

// Python's % for floats: the result has the sign of the divisor (the fraction in [0, 1)).
const modOne = (x: number): number => ((x % 1) + 1) % 1;
const minimumImage = (x: number): number => x - Math.floor(x + 0.5);

// The row vector v times the matrix m.
function vecMat(v: Vector, m: Matrix): Vector {
  return [0, 1, 2].map((j) => v.reduce((sum, value, i) => sum + value * m[i][j], 0));
}

function inverse3(m: Matrix): Matrix {
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  return [
    [(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det],
    [(f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det],
    [(d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det],
  ];
}

function triclinic(a: number, b: number, c: number, alpha: number, beta: number, gamma: number): Matrix {
  const [al, be, ga] = [alpha, beta, gamma].map((x) => (x * Math.PI) / 180);
  const cx = c * Math.cos(be);
  const cy = (c * (Math.cos(al) - Math.cos(be) * Math.cos(ga))) / Math.sin(ga);
  const cz = Math.sqrt(c * c - cx * cx - cy * cy);
  return [
    [a, 0.0, 0.0],
    [b * Math.cos(ga), b * Math.sin(ga), 0.0],
    [cx, cy, cz],
  ];
}

const TRICLINIC = triclinic(10.0, 10.0, 10.0, 60.0, 70.0, 80.0);

// Each ring atom's Cartesian offset from the ring's center: the ring of bonds BOND in the a-b plane.
function ringOffsets(): Vector[] {
  return Array.from({ length: RING }, (_, k) => {
    const angle = (k * 2 * Math.PI) / RING;
    return [BOND * Math.cos(angle), BOND * Math.sin(angle), 0];
  });
}

// Each frame's wrapped fractional coordinates of a ring whose center starts at `start` along a1 and moves `steps` (in cells,
// along a1) from one frame to the next.
function movingRing(lattice: Matrix, steps: number[], start = 0.5): number[][] {
  const middle = vecMat([0.5, 0.5, 0.5], lattice);
  const inv = inverse3(lattice);
  const frames: number[][] = [];
  let center = start;
  for (const step of [0.0, ...steps]) {
    center += step;
    const shift = vecMat([center, 0, 0], lattice);
    const origin = vecMat([0.5, 0, 0], lattice);
    const frame: number[] = [];
    for (const offset of ringOffsets()) {
      const cartesian = [0, 1, 2].map((j) => middle[j] + offset[j] - origin[j] + shift[j]);
      frame.push(...vecMat(cartesian, inv).map(modOne));
    }
    frames.push(frame);
  }
  return frames;
}

function unwrap(
  elements: string[],
  lattice: Matrix,
  frames: number[][],
  pbc: [boolean, boolean, boolean] = [true, true, true],
  perBatch = 3,
) {
  return unwrapSynthetic(elements, lattice as never, pbc, frames, perBatch);
}

// The bond lengths around the ring, from the Cartesian positions.
function bondLengths(frame: number[], lattice: Matrix): number[] {
  const cartesian = chunks(frame).map((atom) => vecMat(atom, lattice));
  return Array.from({ length: RING }, (_, k) => distance(cartesian[(k + 1) % RING], cartesian[k]));
}

function distance(a: Vector, b: Vector): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function chunks(flat: number[]): Vector[] {
  const out: Vector[] = [];
  for (let k = 0; k < flat.length; k += 3) out.push(flat.slice(k, k + 3));
  return out;
}

function centerX(frame: number[]): number {
  const xs = chunks(frame).map((atom) => atom[0]);
  return xs.reduce((sum, x) => sum + x, 0) / xs.length;
}

function expectClose(actual: number[], expected: number[], abs: number): void {
  expect(actual.length).toBe(expected.length);
  for (const [k, value] of actual.entries()) {
    expect(Math.abs(value - expected[k]), `value ${k}`).toBeLessThanOrEqual(abs);
  }
}

beforeAll(async () => {
  await initStructureReader();
});

describe("the molecule-aware unwrap of a ring", () => {
  for (const [name, lattice] of [
    ["cubic", CUBIC],
    ["triclinic", TRICLINIC],
  ] as const) {
    it(`keeps a ring that moves over half a cell per frame whole (${name})`, () => {
      const frames = movingRing(lattice, FAST);
      const result = unwrap(Array(RING).fill("C"), lattice, frames);
      for (const frame of result.chain) {
        expectClose(bondLengths(frame, lattice), Array(RING).fill(BOND), 1e-9);
        const cartesian = chunks(frame).map((atom) => vecMat(atom, lattice));
        let diameter = 0;
        for (const a of cartesian) for (const b of cartesian) diameter = Math.max(diameter, distance(a, b));
        // compact: the ring's own diameter, never stretched
        expect(Math.abs(diameter - 2 * BOND)).toBeLessThanOrEqual(1e-9);
      }
      // the center moves by the minimum image of the step the ring really made
      const centers = result.chain.map((frame) => centerX(frame));
      FAST.forEach((step, k) => {
        expect(Math.abs(centers[k + 1] - centers[k] - minimumImage(step))).toBeLessThanOrEqual(1e-9);
      });
    });
  }

  it("walks each molecule from its lowest atom", () => {
    // two rings far apart (atoms 0-5 and 6-11, interleaved in the file) and a lone sodium: three molecules.
    const ring = ringOffsets();
    const one = ring.map((r) => [0, 1, 2].map((j) => (2.0 + r[j]) / 10.0));
    const two = ring.map((r) => [0, 1, 2].map((j) => (7.0 + r[j]) / 10.0));
    const lone = [0.5, 0.8, 0.1];
    const atoms = [
      one[0],
      two[0],
      one[1],
      two[1],
      one[2],
      two[2],
      one[3],
      two[3],
      one[4],
      two[4],
      one[5],
      two[5],
      lone,
    ];
    const elements = [...Array(12).fill("C"), "Na"];
    const frame = atoms.flat();
    const { forest } = unwrap(elements, CUBIC, [frame], undefined, 1);
    expect([...forest.order].sort((a, b) => a - b)).toEqual(Array.from({ length: 13 }, (_, k) => k));
    expect(forest.molecule[0]).toBe(0);
    expect(forest.molecule[1]).toBe(1);
    expect(forest.molecule[12]).toBe(2);
    expect(forest.size).toEqual([6, 6, 1]);
    expect(forest.order[0]).toBe(0);
    expect(forest.order[6]).toBe(1); // a molecule's root is its lowest atom
    expect(forest.parent[0]).toBe(-1);
    expect(forest.parent[1]).toBe(-1);
    expect(forest.parent[12]).toBe(-1);
    for (let a = 0; a < 12; a++) {
      if (a !== 0 && a !== 1) expect(forest.parent[a]).toBeGreaterThanOrEqual(0);
    }
  });
});

// The unwrap each atom would get alone: the previous unwrapped value plus the minimum image of its raw step.
function perAtomRule(frames: number[][], pbc: boolean[] = [true, true, true]): number[][] {
  const out: number[][] = [frames[0]];
  for (let k = 1; k < frames.length; k++) {
    const before = frames[k - 1];
    const after = frames[k];
    out.push(
      after.map(
        (value, j) => out[out.length - 1][j] + (pbc[j % 3] ? minimumImage(value - before[j]) : value - before[j]),
      ),
    );
  }
  return out;
}

describe("the unwrap of a slow or unbonded trajectory", () => {
  it("unwraps a slow trajectory as each atom alone would", () => {
    // a ring near a face drifts across it in small steps, each atom with its own jitter: all under half a cell.
    const rng = seededRandom(7);
    const frames = movingRing(CUBIC, Array(12).fill(0.04), 0.43);
    const noisy: number[][] = [frames[0]];
    for (const frame of frames.slice(1)) noisy.push(frame.map((value) => modOne(value + rng.gauss(0.003))));
    const result = unwrap(Array(RING).fill("C"), CUBIC, noisy);
    for (const [k, frame] of result.chain.entries()) expectClose(frame, perAtomRule(noisy)[k], 1e-12);
  });

  it("unwraps atoms with no bond window as each atom alone, even in big steps", () => {
    // two metals have no window, so every atom is its own molecule: the unwrap is the per-atom rule at any step size.
    const rng = seededRandom(3);
    const frames = Array.from({ length: 8 }, () => Array.from({ length: 6 }, () => rng.uniform(0, 1)));
    const result = unwrap(["Na", "Na"], CUBIC, frames);
    expect(result.forest.size).toEqual([1, 1]);
    for (const [k, frame] of result.chain.entries()) expectClose(frame, perAtomRule(frames)[k], 1e-12);
  });

  it("leaves a non-periodic axis as read", () => {
    const frames = [
      [0.9, 0.2, 0.5, 0.1, 0.8, 0.5],
      [0.1, 0.9, 0.5, 0.9, 0.1, 0.5],
    ];
    const result = unwrap(["Na", "Na"], CUBIC, frames, [true, false, true]);
    expect([result.chain[1][1], result.chain[1][4]]).toEqual([0.9, 0.1]);
    expect(Math.abs(result.chain[1][0] - 1.1)).toBeLessThanOrEqual(1e-9);
    expect(Math.abs(result.chain[1][3] - (0.9 - 1))).toBeLessThanOrEqual(1e-9);
  });
});

describe("the batch's unwrap against the read's", () => {
  for (const [name, lattice] of [
    ["cubic", CUBIC],
    ["triclinic", TRICLINIC],
  ] as const) {
    it(`differs from the read by whole cells per atom (${name})`, () => {
      const frames = movingRing(lattice, [...FAST, ...FAST]);
      const perBatch = 4;
      const result = unwrap(Array(RING).fill("C"), lattice, frames, undefined, perBatch);
      result.batches.forEach((batch, number) => {
        const start = number * perBatch;
        const offsets = batch.map((frame, k) => frame.map((value, j) => value - result.chain[start + k][j]));
        for (const offset of offsets) {
          // whole cells
          for (const value of offset) expect(Math.abs(value - Math.round(value))).toBeLessThanOrEqual(1e-9);
          // the same on every frame of the batch
          expectClose(offset, offsets[0], 1e-9);
        }
      });
    });
  }
});
