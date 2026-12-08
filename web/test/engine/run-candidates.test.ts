// The run's per-frame candidates and far masks (phase-4 contract §5) on hand-worked cases. The search is a brute-force
// one, injected as the PairSearch; each expected value is worked out in the comment beside it.
import { describe, expect, it } from "vitest";
import { parseSceneConfig } from "@/build/config/config";
import { type AtomNames, type FrameInput, type PairSearch } from "@/build/engine/run-candidates";
import { flatLattice } from "@/core/geom/lattice";
import { type NeighborPairs } from "@/read/structure/structure";
import { candidateCacheOf, canReuse, frameCandidates, referenceCandidatePolicy } from "../support/oracle/candidates";
import { skinSearchOf } from "../support/skin-candidates";

const CELL = 10;
const LATTICE = flatLattice([
  [CELL, 0, 0],
  [0, CELL, 0],
  [0, 0, CELL],
]);
const PBC: [boolean, boolean, boolean] = [true, true, true];

// Every pair, in both orders and with self pairs in both signs: the engine must keep each once.
function bruteForce(farAtoms: number[] = []): PairSearch & { calls: { points: number; cutoff: number }[] } {
  const calls: { points: number; cutoff: number }[] = [];
  return {
    calls,
    skin: skinSearchOf,
    pairs({ points, lattice }, cutoff): NeighborPairs {
      calls.push({ points: points.length / 3, cutoff });
      const n = points.length / 3;
      const i: number[] = [];
      const j: number[] = [];
      const S: number[] = [];
      const d: number[] = [];
      for (let a = 0; a < n; a++) {
        for (let b = 0; b < n; b++) {
          for (const sx of [-1, 0, 1]) {
            for (const sy of [-1, 0, 1]) {
              for (const sz of [-1, 0, 1]) {
                if (a === b && sx === 0 && sy === 0 && sz === 0) continue;
                const shift = [sx, sy, sz];
                const v = [0, 1, 2].map(
                  (axis) =>
                    points[3 * b + axis] -
                    points[3 * a + axis] +
                    shift.reduce((sum, step, row) => sum + step * lattice[3 * row + axis], 0),
                );
                const dist = Math.hypot(v[0], v[1], v[2]);
                if (dist >= cutoff) continue;
                i.push(a);
                j.push(b);
                S.push(sx, sy, sz);
                d.push(dist);
              }
            }
          }
        }
      }
      return { i: Int32Array.from(i), j: Int32Array.from(j), S: Int32Array.from(S), d: Float64Array.from(d) };
    },
    far() {
      return Int32Array.from(farAtoms);
    },
  };
}

// Fractional coordinates per atom, flattened; a frame of the cubic cell.
function frameOf(fractional: number[][]): FrameInput {
  return { fractional: Float64Array.from(fractional.flat()), lattice: LATTICE };
}

function policyOf(bonds: Record<string, unknown>[], atoms: AtomNames[], hysteresis = 0.2) {
  const config = parseSceneConfig({ bonds });
  return referenceCandidatePolicy(config, atoms, PBC, hysteresis);
}

const TI_O = [{ a: "Ti", b: "O", match: "elements", min: 0.5, max: 1 }];
const TI = { element: "Ti", label: "Ti" };
const O = { element: "O", label: "O" };
const C = { element: "C", label: "C" };

describe("candidates across a periodic face", () => {
  // Ti at x = 0.98 (floor 0) and O at x = 1.03 (floor 1, so folded 0.03): the unwrapped vector is (1.03 − 0.98) · 10 = 0.5 Å,
  // so S_u = 0; the search finds it as S_w = 1 and S_u = S_w + floor_Ti − floor_O = 1 + 0 − 1 = 0.
  it("gives the unwrapped shift when one atom has wrapped", () => {
    const policy = policyOf(TI_O, [TI, O]);
    const found = frameCandidates(
      frameOf([
        [0.98, 0.5, 0.5],
        [1.03, 0.5, 0.5],
      ]),
      policy,
      bruteForce(),
    );
    expect([...found.pairs.i]).toEqual([0]);
    expect([...found.pairs.j]).toEqual([1]);
    expect([...found.pairs.shift]).toEqual([0, 0, 0]);
    expect(found.pairs.distance[0]).toBeCloseTo(0.5, 6);
  });

  // O at x = 0.03 unwrapped: the image at 1.03 is the partner, so S_u = (1, 0, 0): (0.03 + 1 − 0.98) · 10 = 0.5 Å.
  it("gives a nonzero shift when the partner lies in the next cell on the unwrapped basis", () => {
    const policy = policyOf(TI_O, [TI, O]);
    const found = frameCandidates(
      frameOf([
        [0.98, 0.5, 0.5],
        [0.03, 0.5, 0.5],
      ]),
      policy,
      bruteForce(),
    );
    expect([...found.pairs.shift]).toEqual([1, 0, 0]);
  });
});

describe("candidate reach and precision", () => {
  // Form 1 Å, h 0.2: R = 1 · 1.2 · (1 + 1e-6) = 1.2000012. The pair sits at 1.20000002 Å, whose Float32 is
  // Math.fround(1.20000002) = 1.2000000477, inside the hold bound fround(1.2). It is a candidate.
  it("keeps a pair at 1.20000002 Å with form 1 and h 0.2", () => {
    const policy = policyOf(TI_O, [TI, O]);
    expect(policy.rules[0].reach).toBeGreaterThan(1.20000002);
    const distance = 1.20000002 / CELL;
    const found = frameCandidates(
      frameOf([
        [0.5, 0.5, 0.5],
        [0.5 + distance, 0.5, 0.5],
      ]),
      policy,
      bruteForce(),
    );
    expect(found.pairs.distance).toEqual(Float32Array.of(Math.fround(1.20000002)));
  });

  // The search runs once, at the largest reach over the rules: 2 · 1.2 · (1 + 1e-6).
  it("runs one search at the largest reach", () => {
    const policy = policyOf([...TI_O, { a: "Ti", b: "C", match: "elements", min: 0.5, max: 2 }], [TI, O, C]);
    const search = bruteForce();
    frameCandidates(
      frameOf([
        [0.5, 0.5, 0.5],
        [0.6, 0.5, 0.5],
        [0.4, 0.5, 0.5],
      ]),
      policy,
      search,
    );
    expect(search.calls).toHaveLength(1);
    expect(search.calls[0].cutoff).toBeCloseTo(2 * 1.2 * (1 + 1e-6), 12);
  });
});

describe("kinds and far atoms", () => {
  // Ti–O at 1.0 Å is named; C–C at 1.0 Å is named by no rule, so only the Ti–O pair is a candidate.
  it("leaves out a pair of kinds that no rule names", () => {
    const policy = policyOf(TI_O, [TI, O, C, C]);
    const found = frameCandidates(
      frameOf([
        [0.5, 0.5, 0.5],
        [0.6, 0.5, 0.5],
        [0.2, 0.2, 0.2],
        [0.3, 0.2, 0.2],
      ]),
      policy,
      bruteForce(),
    );
    expect([...found.pairs.i]).toEqual([0]);
    expect([...found.pairs.j]).toEqual([1]);
  });

  // The O at index 1 is far: it has no pairs on the frame, and the far mask names it.
  it("gives a far atom no pairs and masks it", () => {
    const policy = policyOf(TI_O, [TI, O]);
    const found = frameCandidates(
      frameOf([
        [0.5, 0.5, 0.5],
        [0.6, 0.5, 0.5],
      ]),
      policy,
      bruteForce([1]),
    );
    expect(found.pairs.i).toHaveLength(0);
    expect([...found.far]).toEqual([1]);
  });
});

describe("cache reuse", () => {
  const policy = policyOf(TI_O, [TI, O], 0.2);
  const identity = { generation: 1, classHash: policy.classHash };
  const cache = candidateCacheOf({
    generation: 1,
    policy,
    frames: [
      frameOf([
        [0.5, 0.5, 0.5],
        [0.6, 0.5, 0.5],
      ]),
    ],
    search: bruteForce(),
  });

  // h_reach is 0.2 here: a smaller h reuses, an equal one too, a larger one searches again.
  it("reuses at a smaller or equal hysteresis, and refuses a larger one", () => {
    expect(canReuse(cache, identity, 0.1, { start: 0, end: 1 })).toBe(true);
    expect(canReuse(cache, identity, 0.2, { start: 0, end: 1 })).toBe(true);
    expect(canReuse(cache, identity, 0.25, { start: 0, end: 1 })).toBe(false);
  });

  it("refuses a frame the cache does not cover, and another read or class", () => {
    expect(canReuse(cache, identity, 0.1, { start: 0, end: 2 })).toBe(false);
    expect(canReuse(cache, { ...identity, generation: 2 }, 0.1, { start: 0, end: 1 })).toBe(false);
    const wider = policyOf(
      TI_O.map((rule) => ({ ...rule, max: 1.5 })),
      [TI, O],
      0.2,
    );
    expect(canReuse(cache, { ...identity, classHash: wider.classHash }, 0.1, { start: 0, end: 1 })).toBe(false);
  });

  it("refuses when an atom's names or the periodic axes change, and not when only the hysteresis does", () => {
    const config = parseSceneConfig({ bonds: TI_O });
    const hashOf = (atoms: AtomNames[], pbc: [boolean, boolean, boolean], hysteresis: number) =>
      referenceCandidatePolicy(config, atoms, pbc, hysteresis).classHash;
    const base = hashOf([TI, O], PBC, 0.2);
    expect(hashOf([TI, { element: "O", label: "O1" }], PBC, 0.2)).not.toBe(base);
    expect(hashOf([TI, O], [true, true, false], 0.2)).not.toBe(base);
    expect(hashOf([TI, O], PBC, 0.1)).toBe(base);
  });
});
