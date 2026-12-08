// The loading rules of the format, PDB, GRO and binary-trajectory drops (audit wave 2, the format, pdb and binary groups of
// web/e2e): a file's format guess from its head, the elements a GRO reads from its atom names, an XYZ with no lattice
// read in a made-up box, and the message a binary trajectory dropped alone gives. The browser tests keep the wiring.
import { beforeAll, describe, expect, it } from "vitest";
import { missingTopology } from "@/app/tab/structure-load";
import { initStructureReader } from "@/read/structure/fastatoms";
import { rowGuess } from "@/read/structure/format-guess";
import { readChemFromBase64 } from "../support/chem-read";
import { readStructure } from "../support/read";

const CHEM_URL = new URL("../../vendor/chemfiles/node/chemfiles.node.mjs", import.meta.url).href;

// The same fixtures the format and PDB browser tests drop.
const POSCAR = "Si\n1.0\n5.4 0 0\n0 5.4 0\n0 0 5.4\nSi\n2\nDirect\n0 0 0\n0.5 0.5 0.5\n";
const DUMP =
  "ITEM: TIMESTEP\n0\nITEM: NUMBER OF ATOMS\n1\nITEM: BOX BOUNDS pp pp pp\n0 1\n0 1\n0 1\n" +
  "ITEM: ATOMS id type x y z\n1 1 0 0 0\n";
const GRO = `water
    3
    1SOL     OW    1   1.500   1.500   1.500
    1SOL    HW1    2   1.550   1.500   1.500
    1SOL    HW2    3   1.500   1.550   1.500
   3.00000   3.00000   3.00000
`;
const WATER_XYZ = "3\nwater\nO 0.000 0.000 0.000\nH 0.757 0.586 0.000\nH -0.757 0.586 0.000\n";

beforeAll(async () => {
  await initStructureReader();
});

const b64 = (text: string): string => Buffer.from(text, "utf8").toString("base64");

describe("a format guess from a file's head", () => {
  it("an ITEM block is a LAMMPS dump, so a dump with no name is preselected", async () => {
    expect(await rowGuess(new Blob([DUMP]))).toBe("lammps-dump");
  });

  it("a POSCAR with no name has no guess", async () => {
    expect(await rowGuess(new Blob([POSCAR]))).toBeNull();
  });
});

describe("a GRO's elements", () => {
  it("come from its atom names: the water's O and H", async () => {
    const { structure } = await readChemFromBase64(CHEM_URL, b64(GRO), { fileName: "water.gro" });
    expect([...new Set(structure.atoms.map((atom) => atom.element))].sort()).toEqual(["H", "O"]);
  });
});

describe("an XYZ with no lattice", () => {
  it("has its three atoms and no cell to show, so it opens in a made-up box", async () => {
    const structure = await (await readStructure(new TextEncoder().encode(WATER_XYZ), { fileName: "water-nocell.xyz" }))
      .structure;
    expect(structure.atoms).toHaveLength(3);
    // The made-up box is a box around the atoms, not the file's cell: its corner is set, and it is periodic on no axis.
    expect(structure.madeUpCorner).not.toBeNull();
    expect(structure.pbc).toEqual([false, false, false]);
  });
});

describe("a binary trajectory dropped alone", () => {
  it("says it has no atom names of its own, and asks for its topology", () => {
    expect(missingTopology("cut836.dcd")).toBe(
      "cut836.dcd is a binary trajectory, which has no atom names or elements of its own. Drop its topology with it: a POSCAR, XYZ, CIF or LAMMPS data file, or a PDB, GRO or TPR file, of the same atoms in the same order.",
    );
  });
});
