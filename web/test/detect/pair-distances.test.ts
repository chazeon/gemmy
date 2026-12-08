// The structure facts of the style panel (web/src/build/detect/pair-distances.ts): the distances of each element pair up to a
// cutoff, the histogram of those distances, and the names a rule can use. The expected distances are worked out from the
// lattice: rock-salt MgO with a = 4.2 Å has O–Mg at (a/2)·sqrt(N) for the N whose offsets sum to an odd number, and Mg–Mg
// and O–O at (a/2)·sqrt(N) for the even ones. The stishovite-type SiO2 cell is synthetic: a rutile-type cell with
// a = 4.1771, c = 2.6703 and u = 0.3064, which gives Si–O 1.758 Å (two apical bonds) and 1.810 Å (four equatorial bonds).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { distanceHistogram, MAX_HISTOGRAM_PAIRS, pairDistances, presentNames } from "@/build/detect/pair-distances";
import { initStructureReader } from "@/read/structure/fastatoms";
import { neighborSource } from "@/read/structure/neighbors";
import { type Structure } from "@/read/structure/structure";
import { readStructure } from "../support/read";

const FIXTURES = fileURLToPath(new URL("../../../tests/fixtures/", import.meta.url));
const fixture = (path: string) => readFileSync(`${FIXTURES}${path}`, "utf-8");

const ROCKSALT_A = 4.2;
const PERIODIC: [boolean, boolean, boolean] = [true, true, true];
const DISTANCE_ABS = 1e-9;

// Synthetic rutile-type SiO2 (one cell, six atoms). Oxygen sits at (u, u, 0) and (1/2 + u, 1/2 - u, 1/2) and their
// images, here as fractional coordinates wrapped into the cell.
const STISHOVITE_LIKE = `Synthetic rutile-type SiO2 (stishovite-like, test fixture)
1.0
4.1771 0.0 0.0
0.0 4.1771 0.0
0.0 0.0 2.6703
Si O
2 4
Direct
0.0 0.0 0.0
0.5 0.5 0.5
0.3064 0.3064 0.0
0.6936 0.6936 0.0
0.8064 0.1936 0.5
0.1936 0.8064 0.5
`;

// A synthetic dense cluster: atoms at seeded random points of an edge-sized cube (the same points on every run).
// The structure of denseText, built directly: a read of a cell this dense is refused by its head (its frame 1 is normalized,
// which searches the neighbors), and the budget is what this test is about.
function denseStructure(atoms: number, edge: number): Structure {
  let seed = 11;
  const next = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  return {
    comment: "Dense synthetic cluster",
    lattice: [
      [edge, 0, 0],
      [0, edge, 0],
      [0, 0, edge],
    ],
    pbc: [false, false, false],
    madeUpCorner: null,
    origin: [0, 0, 0],
    atoms: Array.from({ length: atoms }, () => ({
      element: "Fe",
      styleKey: "Fe",
      fractional: [next(), next(), next()] as [number, number, number],
    })),
    partial: [],
  };
}

const pair = (first: string, second: string) => JSON.stringify([first, second]);

async function pairDistancesOf(text: string, cutoff: number, fileName = "POSCAR", periodic = PERIODIC) {
  const { structure } = await readStructure(text, { fileName });
  return pairDistances(neighborSource(structure, periodic), cutoff);
}

function expectDistances(actual: number[], expected: number[], absTol = DISTANCE_ABS) {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((got, index) => {
    expect(Math.abs(got - expected[index])).toBeLessThanOrEqual(absTol);
  });
}

const ROCKSALT = fixture("rocksalt/POSCAR");

beforeAll(async () => {
  await initStructureReader();
});

describe("pair distances", () => {
  it("rock-salt pairs up to the cutoff are sorted, distinct and keyed by symbol order", async () => {
    // O–Mg shells: a/2 and (a/2)·sqrt(3). Mg–Mg and O–O: (a/2)·sqrt(2) and a. The next shells, (a/2)·sqrt(5) for O–Mg
    // and (a/2)·sqrt(6) for like pairs, lie beyond the cutoff of 4.5 Å.
    const half = ROCKSALT_A / 2;
    const { distances } = await pairDistancesOf(ROCKSALT, 4.5);
    expect([...distances.keys()].sort()).toEqual([pair("Mg", "Mg"), pair("O", "Mg"), pair("O", "O")].sort());
    expectDistances(distances.get(pair("O", "Mg")) ?? [], [half, half * Math.sqrt(3)]);
    expectDistances(distances.get(pair("Mg", "Mg")) ?? [], [half * Math.sqrt(2), ROCKSALT_A]);
    expectDistances(distances.get(pair("O", "O")) ?? [], [half * Math.sqrt(2), ROCKSALT_A]);
  });

  it("a cutoff inside the first shell keeps only the nearest pair", async () => {
    // Six O–Mg pairs at a/2 (each seen from both atoms) are one distance: the repeats are dropped.
    const { distances } = await pairDistancesOf(ROCKSALT, 2.5);
    expect([...distances.keys()]).toEqual([pair("O", "Mg")]);
    expectDistances(distances.get(pair("O", "Mg")) ?? [], [ROCKSALT_A / 2]);
  });

  it("a zero cutoff gives no pairs", async () => {
    expect((await pairDistancesOf(ROCKSALT, 0.0)).distances.size).toBe(0);
  });

  it("stishovite-like Si–O distances are 1.758 and 1.810", async () => {
    // Two apical and four equatorial Si–O bonds from each Si. The O–O distances are longer than the 2.0 Å cutoff.
    const { distances } = await pairDistancesOf(STISHOVITE_LIKE, 2.0);
    expect([...distances.keys()]).toEqual([pair("O", "Si")]);
    expectDistances(distances.get(pair("O", "Si")) ?? [], [1.758, 1.81], 5e-4);
  });

  it("pairs are keyed with the smaller symbol first", async () => {
    // Keys run in atomic-number order: O (8) before Mg (12) and Si (14), not the string order Mg–O and Si–O.
    const rocksaltKeys = (await pairDistancesOf(ROCKSALT, 2.5)).distances;
    expect(rocksaltKeys.has(pair("O", "Mg"))).toBe(true);
    expect(rocksaltKeys.has(pair("Mg", "O"))).toBe(false);
    expect((await pairDistancesOf(STISHOVITE_LIKE, 2.0)).distances.has(pair("O", "Si"))).toBe(true);
  });

  it("a label and its element are different pairs", async () => {
    // C and C_dna are both carbon, yet their pairs are keyed by label: C–C, C–C_dna and C_dna–C_dna, each name once.
    const { distances } = await pairDistancesOf(fixture("mixed-labels/rings/POSCAR"), 2.0);
    expect([...distances.keys()].sort()).toEqual([pair("C", "C"), pair("C", "C_dna"), pair("C_dna", "C_dna")].sort());
    expectDistances(distances.get(pair("C", "C")) ?? [], [1.39], 1e-5);
    expectDistances(distances.get(pair("C", "C_dna")) ?? [], [1.61], 1e-5);
  });

  it("the names of a mixed structure are its labels", async () => {
    const { structure } = await readStructure(fixture("mixed-labels/rings/POSCAR"), { fileName: "POSCAR" });
    expect(presentNames(structure)).toEqual(["C", "C_dna"]);
  });

  it("dummy atoms are left out of the pairs", async () => {
    // A dummy X atom pairs with nothing: no key names it, whatever its distance.
    const { distances } = await pairDistancesOf(fixture("structures/dummy-label/POSCAR"), 4.0);
    expect(distances.size).toBeGreaterThan(0);
    for (const key of distances.keys()) expect(JSON.parse(key)).not.toContain("X");
  });
});

describe("the histogram", () => {
  it("bins cover the range and the top distance is in the last bin", () => {
    const result = distanceHistogram([1.0, 1.5, 2.0, 2.5, 3.0], 2);
    expect(result.edges).toEqual([1.0, 2.0, 3.0]);
    expect(result.counts).toEqual([2, 3]);
  });

  it("counts every distance once", async () => {
    const { distances } = await pairDistancesOf(ROCKSALT, 4.5);
    const all = [...distances.values()].flat();
    const result = distanceHistogram(all, 5);
    expect(result.edges).toHaveLength(6);
    expect(result.counts.reduce((sum, count) => sum + count, 0)).toBe(all.length);
  });

  it("one distance fills the first bin", () => {
    const result = distanceHistogram([2.1], 4);
    expect(result.counts).toEqual([1, 0, 0, 0]);
    expectDistances(result.edges, [2.1, 2.35, 2.6, 2.85, 3.1]);
  });

  it("no distances give empty bins over zero to one", () => {
    const result = distanceHistogram([], 3);
    expect(result.counts).toEqual([0, 0, 0]);
    expectDistances(result.edges, [0.0, 1 / 3, 2 / 3, 1.0]);
  });

  it("needs a whole number of bins", () => {
    expect(() => distanceHistogram([1.0, 2.0], 0)).toThrow(RangeError);
  });
});

describe("the names a rule can use", () => {
  it("the names of the labels fixture are its labels", async () => {
    // Al, O and the two hydrogen labels H1 and H2 the POSCAR gives its species. The element H is no name of its own.
    const { structure } = await readStructure(fixture("labels/POSCAR"), { fileName: "POSCAR" });
    expect(presentNames(structure)).toEqual(["Al", "H1", "H2", "O"]);
  });

  it("the names of rock-salt are its elements", async () => {
    const { structure } = await readStructure(ROCKSALT, { fileName: "POSCAR" });
    expect(presentNames(structure)).toEqual(["Mg", "O"]);
  });
});

describe("the pair budget", () => {
  // About 1 s of CPU alone; a full parallel run on a busy machine slows it past the 5 s default.
  it("a dense cell stops at the pair budget and is partial", { timeout: 30_000 }, async () => {
    // 10k atoms in 1 Å³ would be about 1e8 pairs at 4 Å: the read reaches less far, which is marked partial, so it
    // never builds the whole list. The work is counted by the neighbor queries it asks for (one), not timed.
    const source = neighborSource(denseStructure(10_000, 1.0), [false, false, false]);
    const neighbors = vi.spyOn(source, "neighbors");
    const read = pairDistances(source, 4.0);
    expect(neighbors).toHaveBeenCalledTimes(1);
    expect(neighbors.mock.calls[0][0]).toBeLessThan(4.0);
    expect(read.partial).toBe(true);
    const kept = [...read.distances.values()].reduce((sum, values) => sum + values.length, 0);
    expect(kept).toBeLessThanOrEqual(MAX_HISTOGRAM_PAIRS);
  });

  it("a normal cell is not partial", async () => {
    expect((await pairDistancesOf(ROCKSALT, 4.0)).partial).toBe(false);
  });
});
