// The run's neighbor search from fastatoms (phase-4 contract R24.1) gives the pairs of the brute-force search the engine's tests use,
// on the drifting case's points, finds the far atoms of the static rule, and the engine's run through it equals the run through the brute search.
import { beforeAll, describe, expect, it } from "vitest";
import { fastatomsSearch } from "@/build/motion/pair-search";
import { cartesian } from "@/core/geom/lattice";
import { initStructureReader } from "@/read/structure/fastatoms";
import { farAmong } from "@/read/structure/neighbors";
import { compileRun } from "../support/oracle/compile-run";
import { driftAt, driftSource } from "../support/run-drift";
import { bruteSearch, frameOf } from "../support/run-frames";

beforeAll(async () => {
  await initStructureReader();
});

const PBC = [true, true, true];

// The pairs as sorted rows "i j sx sy sz distance", the distance to 9 digits.
function rowsOf(pairs: { i: Int32Array; j: Int32Array; S: Int32Array; d: Float64Array }): string[] {
  return Array.from(pairs.i, (i, n) =>
    [i, pairs.j[n], pairs.S[3 * n], pairs.S[3 * n + 1], pairs.S[3 * n + 2], pairs.d[n].toFixed(9)].join(" "),
  ).sort();
}

describe("the run's search from fastatoms", () => {
  const brute = bruteSearch();
  const fast = fastatomsSearch();
  for (const k of [0, 3, 4]) {
    const frame = frameOf(k, driftAt(k));
    const folded = Float64Array.from(frame.positions.fractions);
    const points = cartesian(folded, frame.cell.lattice);

    it(`finds the pairs of the brute-force search on frame ${k + 1}`, () => {
      const cutoff = 2.6;
      expect(rowsOf(fast.pairs({ points, lattice: frame.cell.lattice, pbc: PBC }, cutoff))).toEqual(
        rowsOf(brute.pairs({ points, lattice: frame.cell.lattice, pbc: PBC }, cutoff)),
      );
    });
  }

  it("finds the points past the far rule's distance on an open axis", () => {
    const lattice = Float64Array.from([10, 0, 0, 0, 10, 0, 0, 0, 10]);
    const points = Float64Array.from([1, 1, 1, 2, 1, 1, 1e8, 1, 1, 5, 5, 5]);
    expect(Array.from(fast.far({ points, lattice, pbc: [false, false, false] }, 4))).toEqual([2]);
    expect(Array.from(fast.far({ points: points.slice(0, 6), lattice, pbc: PBC }, 4))).toEqual([]);
  });

  // The far rule answers itself on plainly near points; every case here must still equal fastatoms' own answer.
  it("gives fastatoms' own far atoms on near, far, non-finite, thin and singular cells", () => {
    const cube = Float64Array.from([10, 0, 0, 0, 10, 0, 0, 0, 10]);
    const thin = Float64Array.from([10, 0, 0, 0, 10, 0, 0, 0, 1e-9]);
    const cases: { points: number[]; lattice: Float64Array; pbc: boolean[]; cutoff: number }[] = [
      { points: [1, 2, 3, 4, 5, 6, 9, 9, 9], lattice: cube, pbc: [true, true, true], cutoff: 3 },
      { points: [1, 2, 3, Number.NaN, 5, 6], lattice: cube, pbc: [true, true, true], cutoff: 3 },
      { points: [1, 2, 3, Number.POSITIVE_INFINITY, 5, 6], lattice: cube, pbc: [false, false, false], cutoff: 3 },
      { points: [1, 2, 3, 4, 5, 6, 3e6, 0, 0], lattice: cube, pbc: [false, true, true], cutoff: 3 },
      { points: [1, 2, 3, 4, 5, 6, 2e5, 0, 0], lattice: cube, pbc: [false, true, true], cutoff: 1 },
      { points: [1, 2, 3, 4, 5, 6], lattice: thin, pbc: [true, true, false], cutoff: 3 },
      { points: [1, 2, 3, 4, 5, 6], lattice: cube, pbc: [true, true, true], cutoff: 400 },
    ];
    for (const { points, lattice, pbc, cutoff } of cases) {
      const cell = { points: Float64Array.from(points), lattice, pbc };
      expect(Array.from(fast.far(cell, cutoff))).toEqual(Array.from(farAmong(cell, cutoff)));
    }
    const singular = {
      points: Float64Array.from([1, 2, 3]),
      lattice: Float64Array.from([1, 0, 0, 2, 0, 0, 0, 0, 1]),
      pbc: PBC,
    };
    expect(() => farAmong(singular, 3)).toThrow();
    expect(() => fast.far(singular, 3)).toThrow();
  });

  it("gives the run the brute-force search's run", () => {
    const frames = [0, 1, 2, 3, 4, 5];
    const options = { hysteresis: 0.2, debounce: 2, history: true };
    expect(compileRun(driftSource(frames, undefined, fast), options)).toEqual(
      compileRun(driftSource(frames, undefined, brute), options),
    );
  });
});
