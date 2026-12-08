// The skin list (engine/skin-candidates.ts) against a full search per frame: on every frame of random walks, a dense gas, a
// shearing cell, mixed periodic axes and atoms that are far on some frames, the list's candidates are the pairs a full search
// (frameCandidates) finds, with the same Float32 distances. The injected search is the brute-force one.
import { describe, expect, it } from "vitest";
import { parseSceneConfig } from "@/build/config/config";
import {
  type AtomNames,
  candidatePolicyOf,
  type FrameCandidates,
  type FrameInput,
  type PairSearch,
} from "@/build/engine/run-candidates";
import { flatLattice } from "@/core/geom/lattice";
import { frameCandidates } from "../support/oracle/candidates";
import { bruteSearch } from "../support/run-frames";
import { skinSearchOf } from "../support/skin-candidates";

const CELL = 10;
const RULES = {
  bonds: [
    { a: "Ti", b: "O", match: "elements", min: 0.5, max: 2 },
    { a: "O", b: "O", match: "elements", min: 0, max: 1.2 },
  ],
};
const ATOMS: AtomNames[] = [
  { element: "Ti", label: "Ti" },
  { element: "O", label: "O" },
  { element: "O", label: "O" },
  { element: "C", label: "C" },
];

function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32 - 0.5;
  };
}

const namesOf = (count: number): AtomNames[] => Array.from({ length: count }, (_, k) => ATOMS[k % ATOMS.length]);

// The pairs of a frame as a map from "i j S" to the Float32 distance.
function keyed(found: FrameCandidates): Map<string, number> {
  const { i, j, shift, distance } = found.pairs;
  return new Map(
    Array.from(i, (a, p) => [`${a} ${j[p]} ${shift[3 * p]},${shift[3 * p + 1]},${shift[3 * p + 2]}`, distance[p]]),
  );
}

interface Walk {
  count: number;
  frames: number;
  // The largest move of a coordinate between frames, in Å.
  step: number;
  // The xy tilt the cell gains each frame, in Å.
  shear?: number;
  pbc?: [boolean, boolean, boolean];
  // The atoms the search calls far on frame k.
  far?: (k: number) => number[];
  seed: number;
}

// Walks the atoms and compares the list with a full search on each frame. Returns the list's rebuild count.
function compareWalk(walk: Walk): number {
  const { count, frames, step, shear = 0, pbc = [true, true, true], far = () => [], seed } = walk;
  const next = random(seed);
  const policy = candidatePolicyOf(parseSceneConfig(RULES), namesOf(count), pbc, 0.2);
  let k = 0;
  const base = bruteSearch();
  const search: PairSearch = { skin: skinSearchOf, pairs: base.pairs, far: () => Int32Array.from(far(k)) };
  const skin = skinSearchOf(policy, search);
  const fractional = Float64Array.from({ length: 3 * count }, () => next() + 0.5);
  for (; k < frames; k++) {
    for (let c = 0; c < fractional.length; c++) fractional[c] += (step / CELL) * 2 * next();
    const lattice = flatLattice([
      [CELL, 0, 0],
      [shear * k, CELL, 0],
      [0, 0, CELL],
    ]);
    const frame: FrameInput = { fractional: fractional.slice(), lattice };
    const listed = keyed(skin.next(frame));
    const full = keyed(frameCandidates(frame, policy, search));
    expect([...listed.keys()].sort()).toEqual([...full.keys()].sort());
    for (const [key, distance] of full) expect(Math.abs((listed.get(key) as number) - distance)).toBeLessThan(2e-6);
  }
  return skin.rebuilds;
}

describe("the skin list equals a full search on every frame", () => {
  it("on a slow random walk, searching only a few times", () => {
    const rebuilds = compareWalk({ count: 40, frames: 60, step: 0.1, seed: 1 });
    expect(rebuilds).toBeGreaterThan(0);
    expect(rebuilds).toBeLessThan(10);
  });

  it("on a fast random walk that crosses the faces, searching again often", () => {
    const rebuilds = compareWalk({ count: 40, frames: 60, step: 1.2, seed: 2 });
    expect(rebuilds).toBeGreaterThan(10);
  });

  it("in a dense gas", () => {
    compareWalk({ count: 70, frames: 20, step: 0.4, seed: 3 });
  });

  it("in a shearing cell, searching again once the strain could matter", () => {
    const rebuilds = compareWalk({ count: 40, frames: 40, step: 0.02, shear: 0.15, seed: 4 });
    expect(rebuilds).toBeGreaterThan(1);
    expect(rebuilds).toBeLessThan(40);
  });

  it("with an open axis", () => {
    compareWalk({ count: 40, frames: 40, step: 0.3, pbc: [true, true, false], seed: 5 });
  });

  // Atom 1 is far on frames 5 to 9 (its pairs go) and atom 2 on frames 0 to 2 (it returns, so the list is searched again).
  it("with atoms that are far on some frames", () => {
    compareWalk({
      count: 30,
      frames: 14,
      step: 0.05,
      far: (k) => [...(k >= 5 && k < 10 ? [1] : []), ...(k < 3 ? [2] : [])],
      seed: 6,
    });
  });
});
