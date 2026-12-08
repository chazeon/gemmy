// Step 3c, the reader claims of the Gemini review checked against release-2 (docs/plans/release-2.md, "Step 3c:
// verified"): web/src/read/structure/grammar.ts against the scanner (web/src/read/scan), and the dump's mass column in fastatoms.ts.
//
// Each `it.fails` test states what the reader should do and fails today for the claim it names (the reason is in its
// name, "3c-N: ..."; `it.fails` is the strict xfail: it reports an error when the reader starts to meet the claim). A
// test without it passes today and records why a part of a claim is stale or by design. Moved from
// tests/test_3c_readers.py.
import { beforeAll, describe, expect, it } from "vitest";
import { initStructureReader } from "@/read/structure/fastatoms";
import { readStructure } from "../support/read";

beforeAll(async () => {
  await initStructureReader();
});

async function read(text: string, fileName: string) {
  return await readStructure(text, { fileName });
}

async function keysOf(text: string, fileName: string): Promise<string[]> {
  return (await read(text, fileName)).structure.atoms.map((atom) => atom.styleKey);
}

// Two atoms labeled Fe1 and Fe2 by the species column, under the given comment words.
function extxyz(comment: string): string {
  return `2\nLattice="4 0 0 0 4 0 0 0 4" ${comment} pbc="T T T"\nFe1 0 0 0\nFe2 1 1 1\n`;
}

const SPECIES = "species:S:1:pos:R:3";

describe("grammar.ts reads the species column", () => {
  it("a species column of a plain or double-quoted Properties keys the atoms by its labels", async () => {
    expect(await keysOf(extxyz(`Properties=${SPECIES}`), "a.xyz")).toEqual(["Fe1", "Fe2"]);
    expect(await keysOf(extxyz(`Properties="${SPECIES}"`), "a.xyz")).toEqual(["Fe1", "Fe2"]);
  });

  it("3c-11: a single-quoted Properties value keys the atoms by its species column (the scanner's comment rule reads the quotes)", async () => {
    expect(await keysOf(extxyz(`Properties='${SPECIES}'`), "a.xyz")).toEqual(["Fe1", "Fe2"]);
  });

  it.each([
    ['note="see Properties=pos:R:3"', "quoted"],
    ["note={a:{Properties=pos:R:3}}", "nested braces"],
  ])(
    "3c-11: a Properties= inside a quoted or braced value is not the key; the top-level one is read (%s)",
    async (note) => {
      expect(await keysOf(extxyz(`${note} Properties=${SPECIES}`), "a.xyz")).toEqual(["Fe1", "Fe2"]);
    },
  );
});

describe("a blank-titled POSCAR with a Fortran exponent", () => {
  it("reads like an e exponent", () => {
    // grammar.ts isPoscarText does not take `1.0d0` as a scale line (read/scan/classify.ts does), but the miss falls through
    // to fastatoms' own guess, so no read differs: this part of 3c-11 changes nothing a user sees.
    const body = (scale: string) => `\n${scale}\n4 0 0\n0 4 0\n0 0 4\nFe\n2\nDirect\n0.25 0.25 0.25\n0.75 0.5 0.0\n`;
    const [reference, lowerD, upperD] = ["1.0e0", "1.0d0", "1.0D0"].map((scale) => read(body(scale), "unnamed"));
    expect(lowerD).toEqual(reference);
    expect(upperD).toEqual(reference);
  });
});

// 3c-12: the dump's mass column.
const DUMP = [
  "ITEM: TIMESTEP",
  "0",
  "ITEM: NUMBER OF ATOMS",
  "3",
  "ITEM: BOX BOUNDS pp pp pp",
  "0 4",
  "0 4",
  "0 4",
  "ITEM: ATOMS id type mass x y z",
  "1 1 55.845 0.5 0.5 0.5",
  "2 2 15.999 1.5 1.5 1.5",
  "3 2 15.999 2.5 2.5 2.5",
  "",
].join("\n");

describe("the dump's mass column (3c-12)", () => {
  it("a dump with an explicit X element takes its element from the mass", async () => {
    // By design (reader-contract.md, R13): the dummy X names no element, so the mass step applies.
    let text = DUMP.replace("id type mass x y z", "id type element mass x y z");
    for (const [old, replacement] of [
      ["1 1 55.845", "1 1 X 55.845"],
      ["2 2 15.999", "2 2 X 15.999"],
      ["3 2 15.999", "3 2 X 15.999"],
    ] as const) {
      text = text.replace(old, replacement);
    }
    expect((await read(text, "x.dump")).structure.atoms.map((atom) => atom.element)).toEqual(["Fe", "O", "O"]);
  });

  it.fails('3c-12: fastatoms.ts reads the dump\'s per-atom column as "mass" for the elements but the census reads "masses" (a data file\'s name), so a dump\'s type signature has no masses', async () => {
    const signature = (await read(DUMP, "a.dump")).typeCensus!.signature;
    expect(signature.types).toEqual([1, 2]);
    expect(signature.masses).toEqual([55.845, 15.999]);
  });
});
