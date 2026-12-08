// A PDB or GRO opened on its own, and the guess of its elements (web/src/read/structure/chem-sniff.ts, web/src/read/binary/element-guess.ts,
// web/src/read/binary/chemfiles.ts). The chemfiles module is the node build, loaded by its file URL. Moved from
// tests/binary/test_ts_chemfiles.py.
import { beforeAll, describe, expect, it } from "vitest";
import { parseSceneConfig, resolvedPeriodic } from "@/build/config/config";
import { wholeMoleculesOf } from "@/build/config/config-kind";
import { MapFileSource } from "@/build/config/files";
import { schemeOf, structureKindOf } from "@/build/schemes/structure-kind";
import { guessElement } from "@/read/binary/element-guess";
import { chemfilesRowOf } from "@/read/structure/chem-sniff";
import { initStructureReader } from "@/read/structure/fastatoms";
import { labelsWithoutElement, withLabelElements } from "@/read/structure/label-elements";
import { neighborSource } from "@/read/structure/neighbors";
import { type Structure } from "@/read/structure/structure";
import { nodeChemfiles, readChemFromBase64 } from "../support/chem-read";
import { compileOneFrame } from "../support/compile-fixture";

const CHEM_URL = new URL("../../vendor/chemfiles/node/chemfiles.node.mjs", import.meta.url).href;

beforeAll(async () => {
  await initStructureReader();
  await nodeChemfiles(CHEM_URL);
});

// A GROMACS PDB: the element columns (77 and 78) are blank. A water, a few protein atoms and a sodium ion.
const GROMACS_PDB = `TITLE     SYNTHETIC GROMACS
CRYST1   30.000   30.000   30.000  90.00  90.00  90.00 P 1           1
ATOM      1  N   ALA     1       1.000   1.000   1.000  1.00  0.00
ATOM      2  H1  ALA     1       1.500   1.000   1.000  1.00  0.00
ATOM      3  CA  ALA     1       2.000   2.000   1.000  1.00  0.00
ATOM      4  CB  ALA     1       2.500   2.500   1.500  1.00  0.00
ATOM      5  OG1 THR     2       3.000   3.000   3.000  1.00  0.00
ATOM      6  OW  SOL     3       5.000   5.000   5.000  1.00  0.00
ATOM      7  HW1 SOL     3       5.500   5.000   5.000  1.00  0.00
ATOM      8  NA  NA      4       9.000   9.000   9.000  1.00  0.00
END
`;

const GRO = `synthetic
    4
    1ALA      N    1   0.100   0.100   0.100
    1ALA     CA    2   0.200   0.200   0.100
    2SOL     OW    3   0.500   0.500   0.500
    3CL      CL    4   0.900   0.900   0.900
   3.00000   3.00000   3.00000
`;

const HEME_PDB = `CRYST1   30.000   30.000   30.000  90.00  90.00  90.00 P 1           1
HETATM    1 FE   HEM A   1      10.000  10.000  10.000  1.00  0.00          FE
HETATM    2  NA  HEM A   1      11.000  10.000  10.000  1.00  0.00           N
ATOM      3  CA  ALA A   2      12.000  12.000  12.000  1.00  0.00
END
`;

const NO_CELL_PDB = "ATOM      1  N   ALA A   1       1.000   2.000   3.000  1.00  0.00           N\nEND\n";

const b64 = (text: string): string => Buffer.from(text, "utf8").toString("base64");

// The structure a PDB or GRO reads as, through the page's read.
async function structureOf(text: string, name: string): Promise<Structure> {
  return (await readChemFromBase64(CHEM_URL, b64(text), { fileName: name })).structure;
}

async function labelsOf(text: string, name: string): Promise<string[]> {
  return (await structureOf(text, name)).atoms.map((atom) => atom.styleKey);
}

async function elementsOf(text: string, name: string): Promise<string[]> {
  return (await structureOf(text, name)).atoms.map((atom) => atom.element);
}

// The (label, element) of each atom the scene draws, under the config.
async function compiled(text: string, name: string, config: unknown): Promise<[string, string][]> {
  const structure = await structureOf(text, name);
  const parsed = parseSceneConfig(config);
  const source = neighborSource(structure, resolvedPeriodic(parsed.cell, structure.pbc));
  const scene = compileOneFrame(structure, source, parsed, new MapFileSource({}));
  const at = new Map(scene.points.map((point) => [point.key, point]));
  return scene.atoms.map((atom) => [at.get(atom.point)?.label ?? "", at.get(atom.point)?.element ?? ""]);
}

// The x of each atom the scene draws, under the config.
async function positionsOf(text: string, name: string, config: unknown): Promise<number[]> {
  const structure = await structureOf(text, name);
  const parsed = parseSceneConfig(config);
  const source = neighborSource(structure, resolvedPeriodic(parsed.cell, structure.pbc));
  const scene = compileOneFrame(structure, source, parsed, new MapFileSource({}));
  const at = new Map(scene.points.map((point) => [point.key, point.position[0]]));
  return scene.atoms.map((atom) => Math.round((at.get(atom.point) as number) * 1e6) / 1e6);
}

describe("the elements of a PDB or GRO", () => {
  it("a GROMACS PDB with no element column gets its elements from the atom names", async () => {
    expect(await elementsOf(GROMACS_PDB, "protein.pdb")).toEqual(["N", "H", "C", "C", "O", "O", "H", "Na"]);
  });

  it("a PDB element column wins over the atom name", async () => {
    expect(await elementsOf(HEME_PDB, "heme.pdb")).toEqual(["Fe", "N", "C"]);
  });

  it("a GRO gets its elements from the atom names", async () => {
    expect(await elementsOf(GRO, "protein.gro")).toEqual(["N", "C", "O", "Cl"]);
  });
});

describe("the labels of a PDB or GRO", () => {
  it("atoms are labeled by their names: two names are two labels even when they are one element", async () => {
    // HW1 and HW2 stay apart, and CA stays CA.
    expect(await labelsOf(GROMACS_PDB, "protein.pdb")).toEqual(["N", "H1", "CA", "CB", "OG1", "OW", "HW1", "NA"]);
    expect(await labelsOf(GRO, "protein.gro")).toEqual(["N", "CA", "OW", "CL"]);
  });

  it("a label in the map takes its element over the column and the guess", async () => {
    // The order is the map, then the file's element column, then the guess from the atom name.
    expect(await compiled(HEME_PDB, "heme.pdb", {})).toEqual([
      ["FE", "Fe"],
      ["NA", "N"],
      ["CA", "C"],
    ]);
    const mapped = await compiled(HEME_PDB, "heme.pdb", { labels: { elements: { FE: "mn", CA: "Ca" } } });
    // FE has a column (Fe) and the map says Mn; CA has no column (guess C) and the map says Ca; NA is not in the map.
    expect(mapped).toEqual([
      ["FE", "Mn"],
      ["NA", "N"],
      ["CA", "Ca"],
    ]);
  });

  it("the labels with no element are listed with their counts until a pick gives them one", async () => {
    const text = GROMACS_PDB.replace("ATOM      4  CB  ALA", "ATOM      4  Q9  ALA").replace(
      "ATOM      7  HW1",
      "ATOM      7  Q9 ",
    );
    const { structure } = await readChemFromBase64(CHEM_URL, b64(text), { fileName: "q.pdb" });
    expect(labelsWithoutElement(structure)).toEqual([{ label: "Q9", count: 2 }]);
    expect(labelsWithoutElement(withLabelElements(structure, { Q9: "Zn" }))).toEqual([]);
  });
});

describe("the cell of a PDB or GRO", () => {
  it("a PDB is read in its cell", async () => {
    const structure = await structureOf(GROMACS_PDB, "protein.pdb");
    expect(structure.pbc).toEqual([true, true, true]);
    expect(structure.lattice[0][0]).toBeCloseTo(30);
    for (const x of structure.atoms[0].fractional) expect(x).toBeCloseTo(1 / 30);
  });

  it("a GRO is read in angstroms", async () => {
    const structure = await structureOf(GRO, "protein.gro");
    expect(structure.lattice[1][1]).toBeCloseTo(30);
    for (const x of structure.atoms[3].fractional) expect(x).toBeCloseTo(0.3);
  });

  it("a PDB with no cell gets a box around its atom", async () => {
    const structure = await structureOf(NO_CELL_PDB, "nocell.pdb");
    expect(structure.pbc).toEqual([false, false, false]);
    expect(structure.lattice).toEqual([
      [4, 0, 0],
      [0, 4, 0],
      [0, 0, 4],
    ]);
    expect(structure.atoms[0].fractional).toEqual([0.5, 0.5, 0.5]);
    expect(structure.madeUpCorner).toEqual([-1, 0, 1]);
  });
});

// The element a label guesses to: (atom name, residue name, element column, element).
const GUESSES: [string, string, string, string][] = [
  ["CA", "ALA", "", "C"],
  ["CA", "CA", "", "Ca"],
  ["NA", "NA", "", "Na"],
  ["NA", "ALA", "", "N"],
  ["CL", "CL", "", "Cl"],
  ["NA+", "ION", "", "Na"],
  ["CL-", "ION", "", "Cl"],
  ["MG2+", "MG", "", "Mg"],
  ["1HB", "ALA", "", "H"],
  ["OW", "SOL", "", "O"],
  ["HW1", "SOL", "", "H"],
  ["K", "K", "", "K"],
  ["ZN", "ZN", "", "Zn"],
  // A non-blank element column that spells an element wins, in any case, even when it equals the atom name.
  ["CA", "ALA", "C", "C"],
  ["FE", "HEM", "FE", "Fe"],
  ["FE", "HEM", "Fe", "Fe"],
  ["CL", "LIG", "CL", "Cl"],
  ["C", "ALA", "C", "C"],
  // An invalid column falls back to the names.
  ["CA", "ALA", "QQ", "C"],
];

describe("the element guess", () => {
  it.each(GUESSES)("%s in %s with column %j is %s", (atom, residue, column, element) => {
    expect(guessElement(atom, residue, column)).toBe(element);
  });
});

// The sniff names a PDB or GRO by its layout; anything else is null.
const SNIFFS: [string, string | null][] = [
  [GROMACS_PDB, "pdb"],
  ["HEADER    X\nREMARK   1\n", "pdb"],
  ["REMARK  1\nCRYST1    1.000    1.000    1.000  90.00  90.00  90.00 P 1           1\n", "pdb"],
  [GRO, "gro"],
  [GRO.replace(/\n/g, "\r\n"), "gro"],
  // Not a PDB or GRO: a POSCAR, an extended XYZ, a LAMMPS dump, plain text.
  ["Si\n1.0\n5 0 0\n0 5 0\n0 0 5\nSi\n1\nDirect\n0 0 0\n", null],
  ['2\nLattice="4 0 0 0 4 0 0 0 4" Properties=species:S:1:pos:R:3\nSi 0 0 0\nSi 1 1 1\n', null],
  ["ITEM: TIMESTEP\n0\nITEM: NUMBER OF ATOMS\n1\n", null],
  ["notes\nabout atoms\n", null],
  // A GRO whose box line is missing where the count says it is.
  [GRO.replace("   3.00000   3.00000   3.00000\n", "x\n"), null],
];

describe("the sniff names a PDB or GRO by its layout", () => {
  it.each(SNIFFS)("sniff %#", (text, row) => {
    expect(chemfilesRowOf(text)).toBe(row);
  });
});

// A 30 A cube holding one water residue across its x = 0 face (its oxygen at 0.5, one hydrogen at 29.7, which is -0.3
// unwrapped, and the other at 1.3), and one residue that is a lone sodium ion.
const WATER_ACROSS_A_FACE_PDB = `CRYST1   30.000   30.000   30.000  90.00  90.00  90.00 P 1           1
ATOM      1  OW  SOL     1       0.500  15.000  15.000  1.00  0.00
ATOM      2  HW1 SOL     1      29.700  15.000  15.000  1.00  0.00
ATOM      3  HW2 SOL     1       1.300  15.000  15.000  1.00  0.00
ATOM      4  NA  NA      2      10.000  10.000  10.000  1.00  0.00
END
`;

describe("whole molecules", () => {
  it("a residue is kept whole by its center, and a lone ion stays where it is", async () => {
    // With no bond rule at all, the residue is the molecule: the hydrogen the file wrote at 29.7 shows at -0.3.
    const off = await positionsOf(WATER_ACROSS_A_FACE_PDB, "water.pdb", { cells: { whole_molecules: false } });
    const on = await positionsOf(WATER_ACROSS_A_FACE_PDB, "water.pdb", { cells: { whole_molecules: true } });
    const byDefault = await positionsOf(WATER_ACROSS_A_FACE_PDB, "water.pdb", {});
    expect(off).toEqual([0.5, 29.7, 1.3, 10.0]);
    expect(on).toEqual([0.5, -0.3, 1.3, 10.0]);
    // A periodic PDB is a molecule, so whole_molecules is on when the config leaves it out.
    expect(byDefault).toEqual(on);
  });
});

// Two residues of a peptide across the x = 0 face of a 30 A cube: a carbon alone in residue 1 (0.9), then residue 2's
// nitrogen and oxygen (-0.4 and -1.6 unwrapped, so written at 29.6 and 28.4). The bonds join all three.
const PEPTIDE_ACROSS_A_FACE_PDB = `CRYST1   30.000   30.000   30.000  90.00  90.00  90.00 P 1           1
ATOM      1  C   ALA     1       0.900  15.000  15.000  1.00  0.00
ATOM      2  N   GLY     2      29.600  15.000  15.000  1.00  0.00
ATOM      3  O   GLY     2      28.400  15.000  15.000  1.00  0.00
END
`;
const PEPTIDE_BONDS = [
  { a: "C", b: "N", min: 0, max: 1.5 },
  { a: "N", b: "O", min: 0, max: 1.5 },
];

describe("a peptide bonded across residues", () => {
  it("is one molecule, not one residue: the bonded component wins over the residues", async () => {
    const config = { cells: { whole_molecules: true }, bonds: PEPTIDE_BONDS };
    expect(await positionsOf(PEPTIDE_ACROSS_A_FACE_PDB, "peptide.pdb", config)).toEqual([30.9, 29.6, 28.4]);
    const residuesOnly = { cells: { whole_molecules: true } };
    expect(await positionsOf(PEPTIDE_ACROSS_A_FACE_PDB, "peptide.pdb", residuesOnly)).toEqual([0.9, 29.6, 28.4]);
  });
});

// The part of a Structure the kind rule reads: its pbc and whether its atoms carry residues.
type KindPart = Parameters<typeof wholeMoleculesOf>[1];
function kindStructure(pbc: boolean[], residues: boolean): KindPart {
  const atom = residues ? { element: "C", residue: 0 } : { element: "C" };
  return { pbc, atoms: [atom] } as unknown as KindPart;
}
type ConfigPart = Parameters<typeof wholeMoleculesOf>[0];
const configOf = (raw: unknown): ConfigPart => raw as ConfigPart;

describe("molecules are kept whole by default for a molecule and not for a crystal", () => {
  it("a molecule is kept whole when the config leaves it unset, and a crystal is not", () => {
    const unset = configOf({ cell: { whole_molecules: null } });
    expect(wholeMoleculesOf(unset, kindStructure([false, false, false], false))).toBe(true);
    expect(wholeMoleculesOf(unset, kindStructure([true, true, true], false))).toBe(false);
    expect(
      wholeMoleculesOf(configOf({ cell: { whole_molecules: false } }), kindStructure([false, false, false], false)),
    ).toBe(false);
  });

  it("a periodic file with residues is a molecule, and a config still wins", () => {
    const boxed = kindStructure([true, true, true], true);
    const crystal = kindStructure([true, true, true], false);
    expect(wholeMoleculesOf(configOf({ cell: { whole_molecules: null } }), boxed)).toBe(true);
    expect(wholeMoleculesOf(configOf({ cell: { whole_molecules: false } }), boxed)).toBe(false);
    expect(wholeMoleculesOf(configOf({ cell: { whole_molecules: true } }), crystal)).toBe(true);
    expect(structureKindOf(boxed)).toBe("molecule");
    expect(structureKindOf(crystal)).toBe("crystal");
    expect(schemeOf("auto", boxed)).toBe("jmol");
    expect(schemeOf("auto", crystal)).toBe("vesta");
    expect(schemeOf("vesta", boxed)).toBe("vesta");
  });
});
