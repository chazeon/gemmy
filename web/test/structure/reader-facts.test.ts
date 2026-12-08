// What a read reports besides the atoms (phase 4 contract §2 "Made-up box" and §3 "Membership"): the source origin (R1),
// whether the reader made the box (R27, the madeUpCorner marker), and each atom's residue where the file has one. The
// Python twin is tests/readers/test_reader_facts.py; the same synthetic texts are written here.
import { beforeAll, describe, expect, it } from "vitest";
import { openSource } from "@/read/gzip/source";
import { initStructureReader } from "@/read/structure/fastatoms";
import { fastatomsReaders } from "@/read/structure/fastatoms-readers";
import { type HeadResult, readHead } from "@/read/structure/head";
import { type Structure } from "@/read/structure/structure";
import { readChemFromBase64 } from "../support/chem-read";

const CHEM_URL = new URL("../../vendor/chemfiles/node/chemfiles.node.mjs", import.meta.url).href;

// The same cases as the Python test: an extended XYZ with an open cell and with no cell at all, a restricted data file and
// a restricted dump whose boxes start at (2, 3, 4), a PDB and a GRO with two residues.
const OPEN_CELL = 'Lattice="10 0 0 0 10 0 0 0 10" Properties=species:S:1:pos:R:3 pbc="F F F"';
const NO_CELL = 'Properties=species:S:1:pos:R:3 pbc="F F F"';
const ROWS = (comment: string): string => `2\n${comment}\nFe 1.0 2.0 3.0\nO 2.0 2.5 3.5\n`;

const DATA = `test
2 atoms
1 atom types

2.0 12.0 xlo xhi
3.0 13.0 ylo yhi
4.0 14.0 zlo zhi

Masses

1 55.845

Atoms # atomic

1 1 3.0 4.0 5.0
2 1 4.0 5.0 6.0
`;

const DUMP = `ITEM: TIMESTEP
0
ITEM: NUMBER OF ATOMS
1
ITEM: BOX BOUNDS pp pp pp
2.0 12.0
3.0 13.0
4.0 14.0
ITEM: ATOMS id type x y z
1 1 3.0 4.0 5.0
`;

const PDB = `ATOM      1  N   ALA A   1       0.000   0.000   0.000  1.00  0.00           N
ATOM      2  CA  ALA A   1       1.000   0.000   0.000  1.00  0.00           C
ATOM      3  N   GLY A   2       0.000   1.000   0.000  1.00  0.00           N
CRYST1   10.000   10.000   10.000  90.00  90.00  90.00 P 1           1
END
`;

const GRO = `a small molecule
    3
    1SOL     OW    1   1.000   1.000   1.000
    1SOL    HW1    2   1.100   1.000   1.000
    2SOL     OW    3   2.000   2.000   2.000
   5.00000   5.00000   5.00000
`;

const b64 = (text: string): string => Buffer.from(text, "utf8").toString("base64");

// The structure a text file reads as through the head (the fastatoms formats), with a LAMMPS type map for the LAMMPS cases.
async function headOf(text: string, name: string): Promise<Structure> {
  const read = (await readHead(
    await openSource(new File([text], name)),
    name,
    { format: null, pageTypes: { 1: "Fe" } },
    fastatomsReaders,
  )) as HeadResult;
  return read.structure;
}

// The structure a PDB or GRO reads as, through the chemfiles read the page's worker uses.
async function chemOf(text: string, name: string): Promise<Structure> {
  return (await readChemFromBase64(CHEM_URL, b64(text), { fileName: name })).structure;
}

describe("what a read reports besides the atoms", () => {
  beforeAll(async () => {
    await initStructureReader();
  });

  it("a cell-less XYZ is a made-up box, and an explicit open cell is not", async () => {
    expect((await headOf(ROWS(NO_CELL), "free.xyz")).madeUpCorner).not.toBeNull();
    const open = await headOf(ROWS(OPEN_CELL), "open.xyz");
    expect(open.madeUpCorner).toBeNull();
    expect(open.lattice[0]).toEqual([10, 0, 0]);
  });

  it("a data file reports its box origin, and its positions are measured from it", async () => {
    const structure = await headOf(DATA, "box.data");
    expect(structure.origin).toEqual([2, 3, 4]);
    expect(structure.madeUpCorner).toBeNull();
    for (const x of structure.atoms[0].fractional) expect(x).toBeCloseTo(0.1);
  });

  it("a dump reports its box origin", async () => {
    expect((await headOf(DUMP, "box.dump")).origin).toEqual([2, 3, 4]);
  });

  it("a file with no origin reports zeros", async () => {
    expect((await headOf(ROWS(OPEN_CELL), "open.xyz")).origin).toEqual([0, 0, 0]);
  });

  it("a PDB reports each atom's residue, as the first atom's index of that residue", async () => {
    const structure = await chemOf(PDB, "peptide.pdb");
    expect(structure.atoms.map((atom) => atom.residue)).toEqual([0, 0, 2]);
  });

  it("a GRO reports each atom's residue", async () => {
    const structure = await chemOf(GRO, "water.gro");
    expect(structure.atoms.map((atom) => atom.residue)).toEqual([0, 0, 2]);
  });

  it("an XYZ with no residues reports none", async () => {
    const structure = await headOf(ROWS(OPEN_CELL), "open.xyz");
    expect(structure.atoms.every((atom) => atom.residue === undefined)).toBe(true);
  });
});
