// The placement context (engine/context.ts, phase-4 contract §1.2 and §3) on hand-worked synthetic sources: the wrapShift of
// the near-face fixture, a structure's unshifted frame 1, a run's snapped t₁, the ref conversions, and the reference rule.
import { describe, expect, it } from "vitest";
import { nFromRef, type PlacementInput, placementContext, refFromN } from "@/build/engine/context";
import { placementGroups } from "@/build/engine/groups";
import { type AtomRecord, type NeighborPairs, type Structure } from "@/read/structure/structure";
import { loadSceneConfig } from "../support/compile-fixture";

// The input of placementContext: frame 1's membership groups from the neighbor pairs, and no far atoms.
function inputOf(input: Omit<PlacementInput, "placement" | "far"> & { neighbors: NeighborPairs }): PlacementInput {
  const { neighbors, ...rest } = input;
  const placement = placementGroups({
    structure: rest.structure,
    config: rest.config,
    periodic: rest.periodic,
    neighbors,
  });
  return { ...rest, placement, far: rest.frames.map((frame) => new Uint8Array(frame.length / 3)) };
}

const PERIODIC: [boolean, boolean, boolean] = [true, true, true];
const FULL_BOUNDS = [
  [0, 1],
  [0, 1],
  [0, 1],
] as const;
const CONFIG_CENTERED = (bonds: object[] = []) =>
  loadSceneConfig(
    "config.json",
    JSON.stringify({ cell: { periodic: PERIODIC }, bonds, motion: { keep_centered: true } }),
  );
const C_C = { a: "C", b: "C", match: "elements", min: 0, max: 1.6 };

function carbon(fractional: [number, number, number], residue?: number): AtomRecord {
  return { element: "C", fractional, styleKey: "C", residue };
}

// The unit cube of 1 A, periodic on every axis unless pbc says otherwise.
function structureOf(atoms: AtomRecord[]): Structure {
  return {
    comment: "synthetic",
    lattice: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
    pbc: PERIODIC,
    madeUpCorner: null,
    origin: [0, 0, 0],
    atoms,
    partial: [],
  };
}

// The neighbor pairs of a list of bonds, both directed pairs of each (a, b, S, d) and (b, a, -S, d).
function pairsOf(bonds: [number, number, [number, number, number], number][]): NeighborPairs {
  const rows = bonds.flatMap(([a, b, S, d]) => [[a, b, S, d] as const, [b, a, [-S[0], -S[1], -S[2]], d] as const]);
  return {
    i: Int32Array.from(rows, (row) => row[0]),
    j: Int32Array.from(rows, (row) => row[1]),
    S: Int32Array.from(rows.flatMap((row) => row[2])),
    d: Float64Array.from(rows, (row) => row[3]),
  };
}

const NO_PAIRS = pairsOf([]);
const flat = (atoms: [number, number, number][]): Float64Array => Float64Array.from(atoms.flat());

describe("the near-face fixture (§1.2)", () => {
  it("an atom at 0.99996 with eps 1e-4 has wrapShift -1, so ref 5 (shift 0) names n = -1", () => {
    const structure = structureOf([carbon([0.99996, 0.5, 0.5])]);
    const context = placementContext(
      inputOf({
        kind: "structure",
        config: CONFIG_CENTERED(),
        structure,
        periodic: PERIODIC,
        neighbors: NO_PAIRS,
        bounds: FULL_BOUNDS,
        frames: [],
        partition: null,
      }),
    );
    expect(Array.from(context.wrapShift)).toEqual([-1, 0, 0]);
    expect(nFromRef([0, 0, 0], [context.wrapShift[0], context.wrapShift[1], context.wrapShift[2]])).toEqual([-1, 0, 0]);
  });
});

describe("a structure", () => {
  it("has an empty translation and no target, and its wrapShift comes from the unshifted frame 1", () => {
    const structure = structureOf([carbon([0.3, 0.5, 0.5]), carbon([1.2, 0.5, 0.5])]);
    const context = placementContext(
      inputOf({
        kind: "structure",
        config: CONFIG_CENTERED(),
        structure,
        periodic: PERIODIC,
        neighbors: NO_PAIRS,
        bounds: FULL_BOUNDS,
        frames: [],
        partition: null,
      }),
    );
    expect(context.kind).toBe("structure");
    expect(context.frameCount).toBe(1);
    expect(context.translation).toHaveLength(0);
    expect(context.centerTarget).toBeNull();
    // 0.3 stays in the cell; 1.2 wraps by -1.
    expect(Array.from(context.wrapShift)).toEqual([0, 0, 0, -1, 0, 0]);
  });
});

describe("a centered run", () => {
  it("takes its wrapShift from the snapped t1, not from its own unsnapped t(1)", () => {
    // A and B are one molecule (reference). Snapped, A is at 1, so the frame-1 center is 0.75 and t1 = -0.25. Unsnapped,
    // the center is 0.74998 and the run's t(1) is -0.24998. C (lone) at 0.24989: C + t1 = -0.00011 is outside eps, so its
    // wrapShift is +1. C + t(1) = -0.00009 is within eps of 0, so the unsnapped value would give 0.
    const structure = structureOf([carbon([0.99996, 0.5, 0.5]), carbon([0.5, 0.5, 0.5]), carbon([0.24989, 0.5, 0.5])]);
    const frames = [
      flat([
        [0.99996, 0.5, 0.5],
        [0.5, 0.5, 0.5],
        [0.24989, 0.5, 0.5],
      ]),
    ];
    const context = placementContext(
      inputOf({
        kind: "run",
        config: CONFIG_CENTERED([C_C]),
        structure,
        periodic: PERIODIC,
        neighbors: pairsOf([[0, 1, [0, 0, 0], 0.49996]]),
        bounds: FULL_BOUNDS,
        frames,
        partition: null,
      }),
    );
    expect(context.reference).toBe(0);
    expect(context.translation[0]).toBeCloseTo(-0.24998, 12);
    // Atom C is index 2: its x wrapShift is at flat index 6.
    expect(context.wrapShift[6]).toBe(1);
  });

  it("centers on the molecule when an infinite framework is also present", () => {
    // Atoms 0-2: a ring that winds through the cell (infinite). Atoms 3-4: a finite two-atom molecule near x = 0.9.
    const structure = structureOf([
      carbon([0.1, 0.5, 0.5]),
      carbon([0.4, 0.5, 0.5]),
      carbon([0.7, 0.5, 0.5]),
      carbon([0.85, 0.5, 0.5]),
      carbon([0.95, 0.5, 0.5]),
    ]);
    const neighbors = pairsOf([
      [0, 1, [0, 0, 0], 0.3],
      [1, 2, [0, 0, 0], 0.3],
      [2, 0, [1, 0, 0], 0.4],
      [3, 4, [0, 0, 0], 0.1],
    ]);
    const context = placementContext(
      inputOf({
        kind: "run",
        config: CONFIG_CENTERED([C_C]),
        structure,
        periodic: PERIODIC,
        neighbors,
        bounds: FULL_BOUNDS,
        frames: [
          flat([
            [0.1, 0.5, 0.5],
            [0.4, 0.5, 0.5],
            [0.7, 0.5, 0.5],
            [0.85, 0.5, 0.5],
            [0.95, 0.5, 0.5],
          ]),
        ],
        partition: null,
      }),
    );
    // The framework is group 0 (infinite), the molecule group 1: the reference is the molecule, centered at 0.5 (its
    // members 0.85 and 0.95 average 0.9, so t(1) on x is -0.4).
    expect(context.groups[0].infinite).toBe(true);
    expect(context.reference).toBe(1);
    expect(context.translation[0]).toBeCloseTo(-0.4, 12);
  });

  it("with only lone atoms the reference is every atom", () => {
    const structure = structureOf([carbon([0.2, 0.5, 0.5]), carbon([0.4, 0.5, 0.5]), carbon([0.6, 0.5, 0.5])]);
    const context = placementContext(
      inputOf({
        kind: "run",
        config: CONFIG_CENTERED(),
        structure,
        periodic: PERIODIC,
        neighbors: NO_PAIRS,
        bounds: FULL_BOUNDS,
        frames: [
          flat([
            [0.2, 0.5, 0.5],
            [0.4, 0.5, 0.5],
            [0.6, 0.5, 0.5],
          ]),
        ],
        partition: null,
      }),
    );
    expect(context.reference).toBeNull();
    // The mean of the three x is 0.4, so t(1) on x is 0.5 - 0.4 = 0.1.
    expect(context.translation[0]).toBeCloseTo(0.1, 12);
    expect(context.frameCount).toBe(1);
  });
});

describe("ref and image shift conversions (§1.2)", () => {
  it("n = refShift + wrapShift, and refShift = n - wrapShift", () => {
    expect(nFromRef([2, -1, 0], [-1, 0, 3])).toEqual([1, -1, 3]);
    expect(refFromN([1, -1, 3], [-1, 0, 3])).toEqual([2, -1, 0]);
  });

  it("round-trips a ref shift through n and back", () => {
    const wrap = [1, -2, 0] as const;
    for (const ref of [
      [0, 0, 0],
      [3, 1, -4],
    ] as const) {
      expect(refFromN(nFromRef([...ref], [...wrap]), [...wrap])).toEqual([...ref]);
    }
  });
});
