// The positions, interpolation and stepping of the lattice between frames (phase-4 contract §2), on hand-worked cases.
import { describe, expect, it } from "vitest";
import {
  effectiveSample,
  type FrameCell,
  fractionsOf,
  interpolateLattice,
  interpolateVector,
  intervalSteps,
  placedPosition,
  SteppingIntervals,
} from "@/build/engine/transform";
import { flatLattice } from "@/core/geom/lattice";

const IDENTITY = flatLattice([
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]);
// The skew cell of §2: rows (2,1,0), (0,3,0), (0,0,1).
const SKEW = flatLattice([
  [2, 1, 0],
  [0, 3, 0],
  [0, 0, 1],
]);
const DIAGONAL = flatLattice([
  [-2, 0, 0],
  [0, -1, 0],
  [0, 0, 1],
]);
const DOUBLED = flatLattice([
  [2, 0, 0],
  [0, 2, 0],
  [0, 0, 2],
]);
const NEGATED = flatLattice([
  [-1, 0, 0],
  [0, -1, 0],
  [0, 0, -1],
]);
const NO_TRANSLATION: [number, number, number] = [0, 0, 0];

describe("placed positions (§2: (p + n + t) · L, rows are the cell vectors)", () => {
  it("the skew cell: (0.5, 0, 0) · L = 0.5 · (2, 1, 0) = (1, 0.5, 0)", () => {
    const cell: FrameCell = { lattice: SKEW, translation: NO_TRANSLATION };
    const position = placedPosition([0.5, 0, 0], [0, 0, 0], cell);
    expect(position[0]).toBeCloseTo(1, 12);
    expect(position[1]).toBeCloseTo(0.5, 12);
    expect(position[2]).toBeCloseTo(0, 12);
  });

  it("a shift adds before the lattice: ((0.5, 0, 0) + (1, 0, 0)) · L = (3, 1.5, 0)", () => {
    const cell: FrameCell = { lattice: SKEW, translation: NO_TRANSLATION };
    expect(placedPosition([0.5, 0, 0], [1, 0, 0], cell)).toEqual([3, 1.5, 0]);
  });

  it("the run's translation adds with the shift: (0.5, 0, 0.5) · L = (1, 0.5, 0.5)", () => {
    const cell: FrameCell = { lattice: SKEW, translation: [0, 0, 0.5] };
    expect(placedPosition([0.5, 0, 0], [0, 0, 0], cell)).toEqual([1, 0.5, 0.5]);
  });
});

describe("fractions back from a position (the inverse of the same lattice)", () => {
  it("(1, 0.5, 0) in the skew cell is the fraction (0.5, 0, 0)", () => {
    const fraction = fractionsOf([1, 0.5, 0], SKEW);
    expect(fraction[0]).toBeCloseTo(0.5, 12);
    expect(fraction[1]).toBeCloseTo(0, 12);
    expect(fraction[2]).toBeCloseTo(0, 12);
  });

  it("the round trip of a fraction through the lattice is the fraction", () => {
    const fraction: [number, number, number] = [0.3, -0.7, 1.2];
    const back = fractionsOf(placedPosition(fraction, [0, 0, 0], { lattice: SKEW, translation: NO_TRANSLATION }), SKEW);
    for (let axis = 0; axis < 3; axis++) expect(back[axis]).toBeCloseTo(fraction[axis], 12);
  });
});

describe("interpolation between frames (§2)", () => {
  it("a vector halfway between two frames is the midpoint", () => {
    expect(interpolateVector([0, 0, 0], [1, 2, 3], 0.5)).toEqual([0.5, 1, 1.5]);
  });

  it("a lattice at alpha = 0.25 between the identity and twice the identity has rows 1.25 times the identity's", () => {
    const lattice = interpolateLattice(IDENTITY, DOUBLED, 0.25);
    expect(Array.from(lattice)).toEqual([1.25, 0, 0, 0, 1.25, 0, 0, 0, 1.25]);
  });
});

describe("the stepping decision (§2)", () => {
  it("I to diag(-2, -1, 1) steps: det L(α) = (1 - 3α)(1 - 2α) has roots 1/3 and 1/2", () => {
    expect(intervalSteps(IDENTITY, DIAGONAL)).toBe(true);
  });

  it("I to -I steps: det L(α) = (1 - 2α)³ has the root 1/2", () => {
    expect(intervalSteps(IDENTITY, NEGATED)).toBe(true);
  });

  it("I to 2I does not step: det L(α) = (1 + α)³ stays above 1", () => {
    expect(intervalSteps(IDENTITY, DOUBLED)).toBe(false);
  });

  it("I to I does not step", () => {
    expect(intervalSteps(IDENTITY, IDENTITY)).toBe(false);
  });

  it("the effective sample is (k, 0) on a stepping interval and (k, alpha) otherwise", () => {
    expect(effectiveSample(2, 0.3, IDENTITY, DIAGONAL)).toEqual({ k: 2, alphaEff: 0 });
    expect(effectiveSample(2, 0.3, IDENTITY, DOUBLED)).toEqual({ k: 2, alphaEff: 0.3 });
  });
});

describe("the stepping intervals of a run", () => {
  // Frames 0 to 3: the cell is the identity, then doubled, then flips (steps), then stays.
  const LATTICES = [IDENTITY, DOUBLED, DIAGONAL, DIAGONAL];

  function intervals() {
    const asked: number[] = [];
    const memo = new SteppingIntervals((k) => {
      asked.push(k);
      return LATTICES[k];
    });
    return { memo, asked };
  }

  it("answers the effective sample of the head as effectiveSample does", () => {
    const { memo } = intervals();
    expect(memo.at(0, 0.3, 4)).toEqual(effectiveSample(0, 0.3, IDENTITY, DOUBLED));
    expect(memo.at(1, 0.3, 4)).toEqual(effectiveSample(1, 0.3, DOUBLED, DIAGONAL));
    expect(memo.at(2, 0.3, 4)).toEqual(effectiveSample(2, 0.3, DIAGONAL, DIAGONAL));
  });

  it("is at share zero for a paused head and on the last frame, and reads no lattice for them", () => {
    const { memo, asked } = intervals();
    expect(memo.at(1, 0, 4)).toEqual({ k: 1, alphaEff: 0 });
    expect(memo.at(3, 0.4, 4)).toEqual({ k: 3, alphaEff: 0 });
    expect(asked).toEqual([]);
  });

  it("finds each interval once and keeps the answer", () => {
    const { memo, asked } = intervals();
    memo.at(1, 0.5, 4);
    memo.at(1, 0.7, 4);
    memo.at(0, 0.7, 4);
    // A seek computes only the requested interval, and a later draw reuses its answer.
    expect(asked).toEqual([1, 2, 0, 1]);
  });
});
