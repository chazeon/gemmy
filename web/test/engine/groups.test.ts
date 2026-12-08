// Placement groups (build/engine/groups.ts, phase-4 contract §3): hand-built cells with hand-given neighbor pairs. A bond
// is given as its two directed pairs, as the neighbor search returns them: (a, b, S, d) and (b, a, -S, d).
import { describe, expect, it } from "vitest";
import { membershipCutoff, placementGroups } from "@/build/engine/groups";
import { type Vec3 } from "@/core/model/ids";
import { type AtomRecord, type NeighborPairs, type Structure } from "@/read/structure/structure";
import { loadSceneConfig } from "../support/compile-fixture";

const PERIODIC: [boolean, boolean, boolean] = [true, true, true];

type Shift3 = [number, number, number];

function atom(element: string, fractional: Vec3, residue?: number): AtomRecord {
  return { element, fractional, styleKey: element, residue };
}

function structureOf(atoms: AtomRecord[], pbc: [boolean, boolean, boolean] = PERIODIC): Structure {
  return {
    comment: "synthetic",
    lattice: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
    pbc,
    madeUpCorner: null,
    origin: [0, 0, 0],
    atoms,
    partial: [],
  };
}

// The neighbor pairs of a list of bonds: each bond gives its two directed pairs, a self-image bond both orientations.
function pairsOf(bonds: [number, number, Shift3, number][]): NeighborPairs {
  const rows: [number, number, Shift3, number][] = [];
  for (const [a, b, S, d] of bonds) {
    rows.push([a, b, S, d]);
    rows.push([b, a, [-S[0], -S[1], -S[2]], d]);
  }
  return {
    i: Int32Array.from(rows, (row) => row[0]),
    j: Int32Array.from(rows, (row) => row[1]),
    S: Int32Array.from(rows.flatMap((row) => row[2])),
    d: Float64Array.from(rows, (row) => row[3]),
  };
}

// The config the groups read: the given bond rules, cells.whole_molecules left to the file's kind.
function configOf(bonds: object[]) {
  return loadSceneConfig("config.json", JSON.stringify({ cell: { periodic: PERIODIC }, bonds }));
}

const FE_O = { a: "Fe", b: "O", match: "elements", min: 0, max: 2.5 };
const C_C = { a: "C", b: "C", match: "elements", min: 0, max: 1.6 };

describe("placement groups: membership and offsets", () => {
  it("a molecule split across a periodic face gets consistent offsets", () => {
    // Chain A(0.9) - B(0.1) - C(0.2): the A-B bond crosses the face at x = 1, the B-C bond does not.
    const structure = structureOf([atom("C", [0.9, 0, 0]), atom("C", [0.1, 0, 0]), atom("C", [0.2, 0, 0])]);
    const neighbors = pairsOf([
      [0, 1, [1, 0, 0], 0.2],
      [1, 2, [0, 0, 0], 0.1],
    ]);
    const result = placementGroups({ structure, config: configOf([C_C]), periodic: PERIODIC, neighbors });

    expect(new Set(result.group).size).toBe(1);
    expect(result.groups).toEqual([{ lowest: 0, infinite: false, residueOnly: false }]);
    // Offsets follow the bonds: B is one cell over from A, and C is reached from B with no shift.
    expect([...result.offset]).toEqual([0, 0, 0, 1, 0, 0, 1, 0, 0]);
  });

  it("a chain that winds through the cell is infinite and its atoms are placed alone", () => {
    // Atoms 0-1-2 form a ring whose last bond reaches the image of atom 0 one cell over.
    const structure = structureOf([atom("C", [0.1, 0, 0]), atom("C", [0.4, 0, 0]), atom("C", [0.7, 0, 0])]);
    const neighbors = pairsOf([
      [0, 1, [0, 0, 0], 0.3],
      [1, 2, [0, 0, 0], 0.3],
      [2, 0, [1, 0, 0], 0.4],
    ]);
    const result = placementGroups({ structure, config: configOf([C_C]), periodic: PERIODIC, neighbors });

    expect(result.groups).toEqual([{ lowest: 0, infinite: true, residueOnly: false }]);
    expect(new Set(result.group).size).toBe(1);
    expect([...result.offset]).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it("a bond from an atom to its own image is infinite", () => {
    const structure = structureOf([atom("C", [0.5, 0, 0])]);
    const neighbors = pairsOf([[0, 0, [1, 0, 0], 1.0]]);
    const result = placementGroups({ structure, config: configOf([C_C]), periodic: PERIODIC, neighbors });

    expect(result.groups).toEqual([{ lowest: 0, infinite: true, residueOnly: false }]);
    expect([...result.offset]).toEqual([0, 0, 0]);
  });

  it("a diatomic straddling the face at .95 and .05 is one molecule with offsets (0,0,0) and (1,0,0)", () => {
    const structure = structureOf([atom("Fe", [0.95, 0.5, 0.5]), atom("O", [0.05, 0.5, 0.5])]);
    const neighbors = pairsOf([[0, 1, [1, 0, 0], 0.1]]);
    const result = placementGroups({ structure, config: configOf([FE_O]), periodic: PERIODIC, neighbors });

    expect(result.groups).toEqual([{ lowest: 0, infinite: false, residueOnly: false }]);
    expect([...result.offset]).toEqual([0, 0, 0, 1, 0, 0]);
    const hidden = placementGroups({
      structure,
      config: configOf([{ ...FE_O, visible: false }]),
      periodic: PERIODIC,
      neighbors,
    });
    expect(hidden).toEqual(result);
    // The unwrapped molecule is compact: 0.95 and 0.05 + 1.
    expect(structure.atoms[1].fractional[0] + result.offset[3]).toBeCloseTo(1.05);
  });

  it("a bond outside its rule's window does not join atoms", () => {
    const structure = structureOf([atom("Fe", [0.2, 0, 0]), atom("O", [0.6, 0, 0])]);
    const neighbors = pairsOf([[0, 1, [0, 0, 0], 0.4]]);
    const result = placementGroups({ structure, config: configOf([FE_O]), periodic: PERIODIC, neighbors });
    // max 2.5 is inclusive; 2.6 is outside.
    const far = pairsOf([[0, 1, [0, 0, 0], 2.6]]);
    const outside = placementGroups({ structure, config: configOf([FE_O]), periodic: PERIODIC, neighbors: far });

    expect(result.groups[result.group[0]].lowest).toBe(0);
    expect(result.group[0]).toBe(result.group[1]);
    expect(outside.group[0]).not.toBe(outside.group[1]);
  });

  it("the membership cutoff includes a hidden rule's max", () => {
    const hidden = { a: "Na", b: "Cl", match: "elements", min: 0, max: 9, visible: false };
    expect(membershipCutoff(configOf([FE_O, C_C, hidden]).bonds)).toBe(9);
  });
});

describe("placement groups: residues", () => {
  it("a mixed system keeps bonded molecules and residue-only water apart", () => {
    // Atoms 0-1: a Fe-O bond. Atoms 2-4: a water with no rule that bonds it, given only by its residue (residue 2).
    const structure = structureOf([
      atom("Fe", [0.3, 0.3, 0.3]),
      atom("O", [0.4, 0.3, 0.3]),
      atom("O", [0.9, 0.5, 0.5], 2),
      atom("H", [0.02, 0.5, 0.5], 2),
      atom("H", [0.8, 0.5, 0.5], 2),
    ]);
    // The water's O-H pair is in the search but no rule draws it.
    const neighbors = pairsOf([
      [0, 1, [0, 0, 0], 0.1],
      [2, 3, [0, 0, 0], 0.96],
    ]);
    const result = placementGroups({ structure, config: configOf([FE_O]), periodic: PERIODIC, neighbors });

    expect(result.group[0]).toBe(result.group[1]);
    expect(result.groups[result.group[0]]).toEqual({ lowest: 0, infinite: false, residueOnly: false });
    expect(result.group[2]).toBe(result.group[3]);
    expect(result.group[3]).toBe(result.group[4]);
    expect(result.groups[result.group[2]]).toEqual({ lowest: 2, infinite: false, residueOnly: true });
    // H at 0.02 unwraps to 1.02 next to O at 0.9; H at 0.8 stays put.
    expect([...result.offset.slice(6, 15)]).toEqual([0, 0, 0, 1, 0, 0, 0, 0, 0]);
  });

  it("a residue atom at exactly +0.5 from its first atom gets offset -1", () => {
    const structure = structureOf([atom("C", [0.2, 0.5, 0.5], 0), atom("H", [0.7, 0.5, 0.5], 0)]);
    const result = placementGroups({ structure, config: configOf([]), periodic: PERIODIC, neighbors: pairsOf([]) });

    expect(result.group[0]).toBe(result.group[1]);
    expect([...result.offset]).toEqual([0, 0, 0, -1, 0, 0]);
  });

  it("a residue offset is zero on an open axis", () => {
    const structure = structureOf([atom("C", [0.2, 0.5, 0.5], 0), atom("H", [0.7, 0.5, 0.5], 0)], [false, true, true]);
    const result = placementGroups({
      structure,
      config: configOf([]),
      periodic: [false, true, true],
      neighbors: pairsOf([]),
    });

    expect([...result.offset]).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it("a file with residues keeps its molecules whole by default; a crystal does not", () => {
    const water = structureOf([atom("O", [0.1, 0.1, 0.1], 0)], [false, false, false]);
    const crystal = structureOf([atom("Fe", [0.1, 0.1, 0.1])]);
    const none = { neighbors: pairsOf([]), periodic: PERIODIC };

    expect(placementGroups({ structure: water, config: configOf([]), ...none }).wholeMolecules).toBe(true);
    expect(placementGroups({ structure: crystal, config: configOf([]), ...none }).wholeMolecules).toBe(false);
  });
});
