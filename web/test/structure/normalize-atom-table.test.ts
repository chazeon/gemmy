// The atom table of a read (read/structure/normalize/atom-table.ts, phase-1 contract §6.4). The differential test decodes frame 1
// of every reader-contract and geometry fixture that today's reader opens, and holds the table's labels and elements equal to
// today's Structure (the reader the table replaces), in the same order. The unit tests build runs by hand for the rules the
// decoder does not fill yet.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { beforeAll, describe, expect, it } from "vitest";
import { createScanner } from "@/read/scan/driver";
import { createDecoder } from "@/read/structure/decode";
import { initStructureReader } from "@/read/structure/fastatoms";
import { atomTableOf } from "@/read/structure/normalize/atom-table";
import { type DecodedFrames, type DecodedRun } from "@/read/structure/read-types";
import { columnOfWords } from "@/read/structure/text-column";
import { firstFrameBytes } from "../support/first-frame";
import { readStructure, scanWhole } from "../support/read";

const FIXTURES = fileURLToPath(new URL("../../../tests/fixtures/", import.meta.url));

beforeAll(async () => {
  await initStructureReader();
});

// The format of a fixture file: its name says it, except for the cases that are named here (a file whose name or bytes
// do not say, which the page tells apart by content).
const FORMAT_OF_CASE: Readonly<Record<string, string>> = {
  "reader-contract/R5-content-over-name": "extxyz",
  "reader-contract/R5-gzip-by-magic": "lammps-data",
  "reader-contract/R6-gzip-case": "lammps-data",
  "reader-contract/U-A4-R-e-dump-blank-lines-data-name": "lammps-dump",
};

function formatOf(directory: string, file: string): string | null {
  const named = FORMAT_OF_CASE[directory];
  if (named !== undefined) return named;
  if (/dump/i.test(file)) return "lammps-dump";
  if (/XDATCAR/.test(file)) return "xdatcar";
  if (/POSCAR/.test(file)) return "vasp";
  if (/\.(xyz|extxyz)$/.test(file)) return "extxyz";
  if (/\.cif$/i.test(file)) return "cif";
  if (/\.data$/i.test(file)) return "lammps-data";
  return null;
}

// Fixtures whose table differs from today's Structure on purpose, or that the decoder cannot read yet. Each names its
// reason; every other fixture must match.
const EXCEPTIONS: Readonly<Record<string, string>> = {};

interface Case {
  readonly directory: string;
  readonly file: string;
  readonly format: string;
  readonly text: string;
  readonly types: Record<number, string> | undefined;
}

function casesOf(): Case[] {
  const cases: Case[] = [];
  for (const group of ["reader-contract", "geometry"]) {
    for (const entry of readdirSync(`${FIXTURES}${group}`)) {
      const directory = `${group}/${entry}`;
      if (!statSync(`${FIXTURES}${directory}`).isDirectory()) continue;
      const file = readdirSync(`${FIXTURES}${directory}`).find(
        (name) => !/^(expected|scan\.expect|config)\.json$|^README/.test(name),
      );
      if (file === undefined) continue;
      const format = formatOf(directory, file);
      if (format === null) continue;
      const bytes = readFileSync(`${FIXTURES}${directory}/${file}`);
      const text = (bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes).toString("utf-8");
      const expected = `${FIXTURES}${directory}/expected.json`;
      const given = existsSync(expected)
        ? (JSON.parse(readFileSync(expected, "utf-8")).types as Record<string, string> | undefined)
        : undefined;
      const types =
        given === undefined
          ? undefined
          : Object.fromEntries(Object.entries(given).map(([type, label]) => [Number(type), label]));
      cases.push({ directory, file, format, text, types });
    }
  }
  return cases;
}

// What today's reader gives for frame 1, or null when it refuses the file.
async function today(c: Case): Promise<{ labels: string[]; elements: string[] } | null> {
  const multi = c.format === "extxyz" || c.format === "xdatcar" || c.format === "lammps-dump";
  try {
    const input = multi ? firstFrameBytes(c.text, c.file) : c.text;
    const { structure } = await readStructure(input, { fileName: c.file, format: c.format, configTypes: c.types });
    return {
      labels: structure.atoms.map((atom) => atom.styleKey),
      elements: structure.atoms.map((atom) => atom.element),
    };
  } catch {
    return null;
  }
}

async function decodedFirstRun(c: Case): Promise<DecodedRun | null> {
  const bytes = new TextEncoder().encode(c.text);
  const coordinates = /^\s*direct/im.test(c.text) ? "direct" : "cartesian";
  try {
    const decoder = await createDecoder({
      format: c.format,
      name: c.file,
      typeChoice: c.types === undefined ? null : { map: c.types, strict: true },
      topology: null,
      coordinates: c.format === "vasp" || c.format === "xdatcar" ? coordinates : null,
    });
    try {
      if (c.format === "vasp" || c.format === "cif" || c.format === "lammps-data")
        return await decoder.decodeWhole(bytes);
      const refs = scanWhole(createScanner(c.file), bytes);
      const batch = {
        first: 0,
        refs,
        steps: null,
        payload: { bytes, from: 0 },
        governingHeader: null,
        bytes: bytes.length,
      };
      return (await decoder.decode(batch)).runs[0] ?? null;
    } finally {
      decoder.close();
    }
  } catch {
    return null;
  }
}

describe("atomTableOf: differential against today's readStructure", () => {
  const tally = { compared: 0, matched: 0, refused: 0, excepted: 0, unreadable: 0 };

  for (const c of casesOf()) {
    it(`${c.directory}`, async () => {
      const expected = await today(c);
      if (expected === null) {
        tally.refused++;
        return;
      }
      const reason = EXCEPTIONS[c.directory];
      const run = await decodedFirstRun(c);
      if (run === null || run.frames.count === 0) {
        expect(reason, `${c.directory}: the decoder gives no frame, so it needs an exception`).toBeDefined();
        tally.unreadable++;
        return;
      }
      // Nothing is sorted: frame 1's file order is the canonical order, so no permutation is passed.
      const table = await atomTableOf(run);
      tally.compared++;
      if (reason !== undefined) {
        tally.excepted++;
        expect({ labels: table.label, elements: table.element }, `${c.directory} is listed: ${reason}`).not.toEqual(
          expected,
        );
        return;
      }
      expect(table.label).toEqual(expected.labels);
      expect(table.element).toEqual(expected.elements);
      tally.matched++;
    });
  }

  it("compared the fixtures it should", () => {
    // Of 200 fixtures: 55 that today's reader refuses (an error case, or PDB and GRO, which fastatoms does not read), and the
    // other 145 decoded and equal to today's reader's labels and elements, with no exception listed.
    expect(tally).toEqual({ compared: 145, matched: 145, refused: 55, excepted: 0, unreadable: 0 });
  });
});

// A run built by hand: frame 1 only, with the fields a case sets and none of the rest.
function runOf(format: string, count: number, frames: Partial<DecodedFrames>): DecodedRun {
  const nothing: DecodedFrames = {
    count: 1,
    failure: null,
    lattice: new Float64Array(9),
    origin: new Float64Array(3),
    pbc: new Uint8Array(3),
    coords: new Float64Array(3 * count),
    imageFlags: null,
    ids: null,
    names: null,
    elements: null,
    types: null,
    typeLabels: null,
    massComments: null,
    residues: null,
    residueOf: null,
    masses: null,
    partial: null,
    timesteps: null,
  };
  const triplet = { name: "x", scaled: false, wrapping: "unspecified" } as const;
  const fields = { imageFlags: false, ids: false, timesteps: false, names: true, elements: false, types: false };
  return { header: { format, atomCount: count, columns: null, triplet, fields }, frames: { ...nothing, ...frames } };
}

describe("atomTableOf: the rules", () => {
  it("keeps every column in file order: nothing is sorted (R0)", () => {
    // Rows in file order carry ids "30", "10", "20": row k is atom k.
    const run = runOf("lammps-dump", 3, {
      ids: columnOfWords(["30", "10", "20"]),
      names: ["C", "A", "B"],
      types: Int32Array.from([3, 1, 2]),
      typeLabels: new Map([
        [1, "Fe1"],
        [2, "O"],
        [3, "Mg"],
      ]),
    });
    const table = atomTableOf(run);
    expect(Array.from(table.sourceId ?? [])).toEqual(["30", "10", "20"]);
    expect(table.label).toEqual(["Mg", "Fe1", "O"]);
    expect(table.element).toEqual(["Mg", "Fe", "O"]);
    expect(Array.from(table.type ?? [])).toEqual([3, 1, 2]);
    expect(table.residue).toBeNull();
    expect(table.residues).toEqual([]);
  });

  it("keeps file order with no canonical order, and no ids as null", () => {
    const table = atomTableOf(runOf("extxyz", 2, { names: ["Fe_one", "O"] }));
    expect(table.sourceId).toBeNull();
    expect(table.type).toBeNull();
    expect(table.label).toEqual(["Fe_one", "O"]);
    expect(table.element).toEqual(["Fe", "O"]);
  });

  it("keeps the residues' first atoms as frame 1's rows", () => {
    const run = runOf("pdb", 3, {
      names: ["N", "CA", "O"],
      residues: [
        { name: "GLY", firstAtom: 0 },
        { name: "HOH", firstAtom: 2 },
      ],
      residueOf: Int32Array.from([0, 0, 1]),
    });
    const table = atomTableOf(run);
    expect(Array.from(table.residue ?? [])).toEqual([0, 0, 1]);
    expect(table.residues).toEqual([
      { name: "GLY", firstAtom: 0 },
      { name: "HOH", firstAtom: 2 },
    ]);
  });

  it("an element column names the element when the label does not (a type number)", () => {
    const run = runOf("lammps-dump", 2, { names: ["1", "2"], types: Int32Array.from([1, 2]), elements: ["Mg", "Qz"] });
    const table = atomTableOf(run);
    expect(table.label).toEqual(["1", "2"]);
    expect(table.element).toEqual(["Mg", "X"]);
  });

  it("the map's label wins over an element column (R8)", () => {
    const run = runOf("lammps-dump", 1, {
      names: ["Fe"],
      types: Int32Array.from([1]),
      elements: ["Mg"],
      typeLabels: new Map([[1, "Fe1"]]),
    });
    const table = atomTableOf(run);
    expect(table.label).toEqual(["Fe1"]);
    expect(table.element).toEqual(["Fe"]);
  });

  it("a mass names the element of an atom whose label names none (R13)", () => {
    const run = runOf("lammps-dump", 2, {
      names: ["1", "2"],
      types: Int32Array.from([1, 2]),
      masses: Float64Array.from([15.999, 7.5]),
    });
    expect(atomTableOf(run).element).toEqual(["O", "X"]);
  });

  it("a dump with a mass column and no type column is keyed by the mass's element", () => {
    const run = runOf("lammps-dump", 2, { names: ["X", "X"], masses: Float64Array.from([15.999, 7.5]) });
    const table = atomTableOf(run);
    expect(table.label).toEqual(["O", "X"]);
    expect(table.element).toEqual(["O", "X"]);
  });

  it("a data file's Masses comment that names an element keys a type with no label (R13)", () => {
    const run = runOf("lammps-data", 3, {
      names: ["1", "2", "3"],
      types: Int32Array.from([1, 2, 3]),
      massComments: new Map([
        [1, "Mg1"],
        [2, "note"],
      ]),
    });
    const table = atomTableOf(run);
    expect(table.label).toEqual(["Mg1", "2", "3"]);
    expect(table.element).toEqual(["Mg", "X", "X"]);
  });

  it("a CIF's atoms are keyed by element, not by their labels", () => {
    const table = atomTableOf(runOf("cif", 2, { names: ["Na1", "Cl_a"] }));
    expect(table.label).toEqual(["Na", "Cl"]);
    expect(table.element).toEqual(["Na", "Cl"]);
  });
});
