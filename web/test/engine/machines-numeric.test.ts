// The numeric machines (engine/run-machines.ts, machines/bank.ts) against the reference machines (test/support/
// reference-machines.ts, the string-keyed machines they replaced): on random candidate lists with pairs that come and go,
// self pairs, shifts, far frames, overlapping bond rules, a cluster rule and polyhedron rules both ways, the runs and their
// order are the same under several hysteresis and debounce settings. The Float32 edges and the debounce rules are held by the
// reference's own tests (machines.test.ts), which these tests tie to the numeric machines.
import { describe, expect, it } from "vitest";
import { parseSceneConfig } from "@/build/config/config";
import { type FrameCandidates } from "@/build/engine/run-candidates";
import { type Site } from "@/build/rules/sites";
import { machinesFrom } from "../support/oracle/run-machines";
import { referenceMachines } from "../support/reference-machines";

const ELEMENTS = ["Ti", "O", "O", "Ti", "C", "O", "C", "O"];
const CONFIG = parseSceneConfig({
  bonds: [
    { a: "Ti", b: "O", match: "elements", min_distance: 0.5, max_distance: 2.2 },
    { a: "O", b: "O", match: "elements", min_distance: 0, max_distance: 1.4 },
    { a: "Ti", b: "O", match: "elements", min_distance: 1.5, max_distance: 3 },
  ],
  polyhedra: [
    { center: "Ti", ligands: ["O"], match: "elements", min_distance: 0.5, max_distance: 2.4 },
    { center: "O", ligands: ["Ti", "C"], match: "elements", min_distance: 0.5, max_distance: 2.2 },
  ],
  clusters: [{ kind: "molecule", atoms: ["C", "O"], match: "elements", min_distance: 0, max_distance: 1.6 }],
});
const SITES: Site[] = ELEMENTS.map((element, index) => ({
  index,
  element,
  label: element,
  fractional: [0, 0, 0],
  position: [0, 0, 0],
  shift: [0, 0, 0],
  copy: false,
}));

function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

// The pool of canonical pairs the frames draw from: every i < j at a few shifts, and self pairs at positive shifts.
function poolOf(): { i: number; j: number; shift: [number, number, number] }[] {
  const pool: { i: number; j: number; shift: [number, number, number] }[] = [];
  for (let i = 0; i < ELEMENTS.length; i++) {
    for (let j = i; j < ELEMENTS.length; j++) {
      for (const shift of [
        [0, 0, 0],
        [1, 0, 0],
        [0, -1, 1],
      ] as [number, number, number][]) {
        if (i === j && shift[0] === 0 && shift[1] === 0 && shift[2] === 0) continue;
        if (i === j && shift[1] < 0) continue;
        pool.push({ i, j, shift });
      }
    }
  }
  return pool;
}

// Frames of a pool's pairs whose distances wander (a pair is absent on a frame with some probability), each pair keeping its
// place in a frame's list in a random order, and some atoms far on some frames.
function framesOf(seed: number, count: number): FrameCandidates[] {
  const next = random(seed);
  const pool = poolOf();
  const distance = pool.map(() => 3 * next());
  const bandPair = pool.findIndex(({ i, j, shift }) => i === 0 && j === 1 && shift.every((x) => x === 0));
  return Array.from({ length: count }, (_, k) => {
    const present = pool.map((_pair, p) => {
      distance[p] = Math.min(3.2, Math.max(0.1, distance[p] + 0.6 * (next() - 0.5)));
      const present = next() < 0.7;
      if (p !== bandPair || k > 13) return present;
      distance[p] = k === 0 ? 2.1 : 2.21;
      return true;
    });
    const order = pool
      .map((_pair, p) => p)
      .filter((p) => present[p])
      .sort(() => next() - 0.5);
    return {
      pairs: {
        i: Int32Array.from(order, (p) => pool[p].i),
        j: Int32Array.from(order, (p) => pool[p].j),
        shift: Int32Array.from(order.flatMap((p) => pool[p].shift)),
        distance: Float32Array.from(order, (p) => distance[p]),
      },
      far: k % 7 === 3 ? Int32Array.of(2) : new Int32Array(0),
    };
  });
}

describe("the numeric machines equal the reference machines", () => {
  for (const [hysteresis, debounce, window] of [
    [0, 0, 8],
    [0.2, 2, 5],
    [0.1, 3, 6],
    [0.05, 1, 7],
    [0.3, 5, 8],
  ]) {
    it(`on random candidates at h ${hysteresis} m ${debounce}, W ${window}`, () => {
      for (const seed of [1, 2, 3]) {
        const candidates = framesOf(seed, 60);
        const options = { hysteresis, debounce, window };
        const found = machinesFrom(CONFIG, SITES, candidates, options);
        const expected = referenceMachines(CONFIG, SITES, candidates, options);
        expect(found.bonds.length).toBeGreaterThan(10);
        expect(found.links.length).toBeGreaterThan(10);
        expect(found.clusters.length).toBeGreaterThan(5);
        expect(found).toEqual(expected);
        if (hysteresis > 0) {
          const band = found.bonds.find(({ rule, pair }) => rule === 0 && pair === "0|1|0,0,0");
          expect(band?.runs[0]).toEqual({ start: 0, end: window });
        }
      }
    });
  }

  it("on no frames, and on frames with no pairs", () => {
    expect(machinesFrom(CONFIG, SITES, [], { hysteresis: 0.2, debounce: 2, window: CONFIG.motion.window })).toEqual(
      referenceMachines(CONFIG, SITES, [], { hysteresis: 0.2, debounce: 2, window: CONFIG.motion.window }),
    );
    const empty: FrameCandidates = {
      pairs: { i: new Int32Array(0), j: new Int32Array(0), shift: new Int32Array(0), distance: new Float32Array(0) },
      far: new Int32Array(0),
    };
    const found = machinesFrom(CONFIG, SITES, [empty, empty], {
      hysteresis: 0.2,
      debounce: 2,
      window: CONFIG.motion.window,
    });
    expect(found.bonds).toEqual([]);
    expect(found.far).toHaveLength(2);
  });
});
