// positions.ts (phase-1 contract §6.2) on hand-built decoded frames, with the numbers of the geometry fixtures
// (tests/fixtures/geometry/README.md): image-flags, large-opposite-flags, config-opened-axis, no-cell-walk, slab-skew.
import { describe, expect, it } from "vitest";
import { type Cell } from "@/core/model/frames";
import {
  cellOf,
  cellRule,
  isExact,
  madeUpCell,
  sourceFractions,
  storedPositions,
} from "@/read/structure/normalize/positions";
import { type BatchHeader, type DecodedFrames } from "@/read/structure/read-types";
import { cellsOfStored } from "../support/replay-oracle";

interface Spec {
  coords: number[];
  atomCount: number;
  lattice?: number[];
  origin?: number[];
  pbc?: number[];
  imageFlags?: number[];
  scaled?: boolean;
  wrapping?: "wrapped" | "unwrapped" | "unspecified";
}

const BOX10 = [10, 0, 0, 0, 10, 0, 0, 0, 10];
const NO_LATTICE = new Array(9).fill(0);

// One frame (or several, coords and lattice concatenated) as a decoder gives it; only what positions.ts reads is filled.
function build(spec: Spec): { frames: DecodedFrames; header: BatchHeader } {
  const count = spec.coords.length / (3 * spec.atomCount);
  const lattice = spec.lattice ?? BOX10;
  const frames = {
    count,
    failure: null,
    lattice: Float64Array.from(lattice),
    origin: Float64Array.from(spec.origin ?? new Array(3 * count).fill(0)),
    pbc: Uint8Array.from(spec.pbc ?? new Array(3 * count).fill(1)),
    coords: Float64Array.from(spec.coords),
    imageFlags: spec.imageFlags ? Int32Array.from(spec.imageFlags) : null,
  } as unknown as DecodedFrames;
  const header = {
    atomCount: spec.atomCount,
    triplet: { name: "x y z", scaled: spec.scaled ?? false, wrapping: spec.wrapping ?? "wrapped" },
    fields: { imageFlags: spec.imageFlags !== undefined },
  } as unknown as BatchHeader;
  return { frames, header };
}

function fractionsOf(spec: Spec, f = 0): number[] {
  const { frames, header } = build(spec);
  const cell = cellOf(frames, f) as Cell;
  const out = new Float64Array(3 * spec.atomCount);
  sourceFractions(frames, header, f, cell, out);
  return Array.from(out);
}

describe("sourceFractions", () => {
  it("copies scaled columns", () => {
    const got = fractionsOf({ coords: [0.5, 0.25, 0.75], atomCount: 1, scaled: true });
    expect(got).toEqual([0.5, 0.25, 0.75]);
  });

  it("multiplies Cartesian columns by the inverse of a tilted lattice (slab-skew)", () => {
    const lattice = [10, 0, 0, 5, 8.660254, 0, 0, 0, 10];
    const got = fractionsOf({
      coords: [5, 4.330127, 13, 12, 4.330127, 5, -1, 4.330127, 5],
      atomCount: 3,
      lattice,
      pbc: [1, 1, 0],
    });
    const expected = [0.25, 0.5, 1.3, 0.95, 0.5, 0.5, -0.35, 0.5, 0.5];
    got.forEach((value, k) => {
      expect(value).toBeCloseTo(expected[k], 6);
    });
  });

  it("measures Cartesian columns from the frame's own origin", () => {
    const got = fractionsOf({ coords: [2, 5, 5], atomCount: 1, origin: [-5, 0, 0] });
    expect(got[0]).toBeCloseTo(0.2, 12);
  });

  it("adds image flags on periodic axes only (image-flags)", () => {
    const spec = { coords: [3, 5, 5], atomCount: 1, imageFlags: [1, 1, 1], pbc: [1, 1, 0] };
    expect(fractionsOf(spec)).toEqual([1.3, 1.5, 0.5]);
  });

  it("keeps large opposite flags exact (large-opposite-flags)", () => {
    const got = fractionsOf({
      coords: [9.3, 5, 5, 0.7, 5, 5],
      atomCount: 2,
      imageFlags: [1000000, 0, 0, -1000000, 0, 0],
    });
    expect(got[0]).toBeCloseTo(1000000.93, 6);
    expect(got[3]).toBeCloseTo(-999999.93, 6);
  });

  it("ignores flags on an unwrapped triplet", () => {
    const spec = { coords: [9, 5, 5], atomCount: 1, imageFlags: [2, 0, 0], wrapping: "unwrapped" as const };
    expect(fractionsOf(spec)[0]).toBeCloseTo(0.9, 12);
  });

  it("measures a made-up box from its corner (no-cell-walk)", () => {
    const spec = {
      coords: [0, 0, 0, 4, 0, 0, 0, 0, 0, 10, 0, 0],
      atomCount: 2,
      lattice: NO_LATTICE,
      pbc: [0, 0, 0, 0, 0, 0],
    };
    const { frames, header } = build(spec);
    const cell = madeUpCell(frames);
    for (const [f, expected] of [
      [0, [0.25, 0.5, 0.5, 0.75, 0.5, 0.5]],
      [1, [0.25, 0.5, 0.5, 1.5, 0.5, 0.5]],
    ] as const) {
      const out = new Float64Array(6);
      sourceFractions(frames, header, f, cell, out);
      expected.forEach((value, k) => {
        expect(out[k]).toBeCloseTo(value, 12);
      });
    }
  });
});

describe("madeUpCell", () => {
  it("puts the corner 2 Å below the atoms, negative near zero", () => {
    const { frames } = build({ coords: [0, 0, 0, 4, 0, 0], atomCount: 2, lattice: NO_LATTICE });
    expect(cellOf(frames, 0)).toBeNull();
    const cell = madeUpCell(frames);
    expect(Array.from(cell.origin)).toEqual([-2, -2, -2]);
    expect(Array.from(cell.lattice)).toEqual([8, 0, 0, 0, 4, 0, 0, 0, 4]);
  });

  it("is made around the frame asked for", () => {
    const { frames } = build({ coords: [0, 0, 0, 1, 1, 1, 10, 10, 10, 11, 11, 11], atomCount: 2, lattice: NO_LATTICE });
    expect(Array.from(madeUpCell(frames, 1).origin)).toEqual([8, 8, 8]);
  });
});

describe("isExact", () => {
  const header = (wrapping: "wrapped" | "unwrapped" | "unspecified", imageFlags: boolean) =>
    build({ coords: [0, 0, 0], atomCount: 1, wrapping, imageFlags: imageFlags ? [0, 0, 0] : undefined }).header;

  it("takes unwrapped and flagged triplets as exact", () => {
    expect(isExact(header("unwrapped", false), null)).toBe(true);
    expect(isExact(header("wrapped", true), "wrapped")).toBe(true);
  });

  it("sends a wrapped triplet without flags to the unwrap", () => {
    expect(isExact(header("wrapped", false), "unwrapped")).toBe(false);
  });

  it("decides an unspecified triplet by the convention (R30)", () => {
    expect(isExact(header("unspecified", false), "unwrapped")).toBe(true);
    expect(isExact(header("unspecified", false), "wrapped")).toBe(false);
    expect(isExact(header("unspecified", false), null)).toBe(false);
  });
});

describe("storedPositions", () => {
  const split = (u: number[], periodic: [boolean, boolean, boolean]) => {
    const stored = storedPositions(Float64Array.from(u), new Int32Array(u.length), periodic);
    return { fractions: Array.from(stored.fractions), flags: Array.from(stored.imageFlags) };
  };

  it("splits a periodic axis into fraction and flag, negative u included (slab-skew)", () => {
    const { fractions, flags } = split([-0.35, 1.3, 2.1], [true, true, true]);
    expect(fractions[0]).toBeCloseTo(0.65, 6);
    expect(fractions[1]).toBeCloseTo(0.3, 6);
    expect(fractions[2]).toBeCloseTo(0.1, 6);
    expect(flags).toEqual([-1, 1, 2]);
  });

  it("folds the flag into the fraction on an open axis (config-opened-axis)", () => {
    const { fractions, flags } = split([1.3, 0.5, 2.1], [true, true, false]);
    expect(fractions[0]).toBeCloseTo(0.3, 6);
    expect(fractions[2]).toBeCloseTo(2.1, 6);
    expect(flags).toEqual([1, 0, 0]);
  });

  it("moves a fraction that rounds to 1 in Float32 into the next cell", () => {
    const { fractions, flags } = split([-1e-9, 0, 0], [true, true, true]);
    expect(fractions[0]).toBe(0);
    expect(flags[0]).toBe(0);
    const up = split([2 - 1e-9, 0, 0], [true, true, true]);
    expect(up.fractions[0]).toBe(0);
    expect(up.flags[0]).toBe(2);
  });

  it("keeps large flags exact (large-opposite-flags)", () => {
    const { flags } = split([1000000.93, -999999.93, 0.5], [true, true, true]);
    expect(flags).toEqual([1000000, -1000000, 0]);
  });

  it("adds the unwrap's whole cells to the flag, and cellsOfStored inverts it", () => {
    const base = Float64Array.from([0.25, 0.9, -0.5]);
    const cells = Int32Array.from([2, -1, 0]);
    const stored = storedPositions(base, cells, [true, true, true]);
    expect(Array.from(stored.imageFlags)).toEqual([2, -1, -1]);
    expect(stored.fractions[0]).toBe(Math.fround(0.25));
    expect(Array.from(cellsOfStored(stored, base, [true, true, true]))).toEqual([2, -1, 0]);
  });

  it("keeps a fraction that is a whole cell exact in its flag (a base of 1.5 is fraction 0.5, flag 1)", () => {
    const stored = storedPositions(Float64Array.from([1.5, 0, 0]), new Int32Array(3), [true, true, true]);
    expect(stored.imageFlags[0]).toBe(1);
    expect(stored.fractions[0]).toBe(0.5);
  });
});

describe("cellRule (R29)", () => {
  const cell: Cell = { lattice: Float64Array.from(BOX10), origin: new Float64Array(3) };

  it("fails a file-cell run whose later frame has none", () => {
    expect(cellRule("file", null)).toBe("missing");
  });

  it("ignores a cell that appears in a made-up run", () => {
    expect(cellRule("made-up", cell)).toBe("ignored");
  });

  it("uses the frame's cell otherwise", () => {
    expect(cellRule("file", cell)).toBe("use");
    expect(cellRule("made-up", null)).toBe("use");
  });
});
