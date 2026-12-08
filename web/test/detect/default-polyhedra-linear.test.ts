// The default polyhedron detection of a structure with a label per atom reads each atom's label a constant number of times
// (one pass for the atoms of each label, one for the element sets, one per anion bond). The old code scanned every atom's
// label once per center, so its reads grew with centers times atoms. The work is counted by reads of the neighbor
// source's labels; nothing is timed (docs/testing.md: no wall-clock pass condition).
import { beforeAll, describe, expect, it } from "vitest";
import { defaultPolyhedronRules } from "@/build/detect/default-shapes";
import { initStructureReader } from "@/read/structure/fastatoms";
import { neighborSource } from "@/read/structure/neighbors";
import { readStructure } from "../support/read";

// The label reads per atom: one in the grouping pass, one in the element-label pass, and one per anion bond (six per
// cation in rock salt, so three per atom on average). The new code makes five per atom; the bound leaves one to spare.
const MAX_LABEL_READS_PER_ATOM = 6;

beforeAll(async () => {
  await initStructureReader();
});

// A rock-salt supercell of cells x cells x cells conventional cells, with a label of its own on every atom.
function uniqueLabelRocksalt(cells: number): string {
  const mg = [
    [0, 0, 0],
    [0, 0.5, 0.5],
    [0.5, 0, 0.5],
    [0.5, 0.5, 0],
  ];
  const o = [
    [0.5, 0, 0],
    [0, 0.5, 0],
    [0, 0, 0.5],
    [0.5, 0.5, 0.5],
  ];
  const labels: string[] = [];
  const coords: string[] = [];
  for (let i = 0; i < cells; i++)
    for (let j = 0; j < cells; j++)
      for (let k = 0; k < cells; k++)
        for (const [element, sites] of [
          ["Mg", mg],
          ["O", o],
        ] as const)
          for (const [x, y, z] of sites) {
            labels.push(`${element}${labels.length + 1}`);
            coords.push([(x + i) / cells, (y + j) / cells, (z + k) / cells].map((value) => value.toFixed(8)).join(" "));
          }
  const edge = 4.2 * cells;
  return [
    "One label per atom",
    "1.0",
    `${edge} 0.0 0.0`,
    `0.0 ${edge} 0.0`,
    `0.0 0.0 ${edge}`,
    labels.join(" "),
    labels.map(() => "1").join(" "),
    "Direct",
    ...coords,
    "",
  ].join("\n");
}

// The labels, with every numeric index read counted.
function countingLabels(labels: readonly string[], counter: { reads: number }): string[] {
  return new Proxy(labels as string[], {
    get(target, key, receiver) {
      if (typeof key === "string" && /^\d+$/.test(key)) counter.reads++;
      return Reflect.get(target, key, receiver);
    },
  });
}

async function detectionOf(text: string) {
  const { structure } = await readStructure(new TextEncoder().encode(text), { fileName: "unique.poscar" });
  const periodic = [structure.pbc[0], structure.pbc[1], structure.pbc[2]] as [boolean, boolean, boolean];
  const source = neighborSource(structure, periodic);
  const counter = { reads: 0 };
  const rules = defaultPolyhedronRules(structure, { ...source, labels: countingLabels(source.labels, counter) });
  return { atoms: source.labels.length, reads: counter.reads, centers: rules.map((rule) => rule.center) };
}

describe("a label per atom: polyhedron detection", () => {
  it("reads the labels a number of times that grows with the atoms, not with the centers times the atoms", async () => {
    const small = await detectionOf(uniqueLabelRocksalt(4));
    const large = await detectionOf(uniqueLabelRocksalt(8));
    // One Mg center: every Mg atom has a label of its own, so the element is the rule.
    expect(small.centers).toEqual(["Mg"]);
    expect(large.centers).toEqual(["Mg"]);
    expect(small.atoms).toBe(512);
    expect(large.atoms).toBe(4096);
    expect(large.reads).toBeLessThanOrEqual(MAX_LABEL_READS_PER_ATOM * large.atoms);
    // Eight times the atoms: about eight times the reads (a quadratic scan would make it about 64 times).
    const atomRatio = large.atoms / small.atoms;
    const readRatio = large.reads / small.reads;
    expect(readRatio).toBeGreaterThan(atomRatio / 2);
    expect(readRatio).toBeLessThan(2 * atomRatio);
  });
});
