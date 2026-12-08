// What the read hands on from the head: the normalizer's context survives a structured clone (it is posted to every parse
// worker once), and a POSCAR layout's coordinate form is read from frame 1's text.
import { beforeAll, describe, expect, it } from "vitest";
import { initStructureReader } from "@/read/structure/fastatoms";
import { neighborSource } from "@/read/structure/neighbors";
import { normalizationChoices, normalizeHead } from "@/read/structure/normalize/normalize";
import { type BatchHeader, type DecodedRun, type NormalizeContext } from "@/read/structure/read-types";
import { columnOfWords, wordsOf } from "@/read/structure/text-column";
import { coordinateFormOf } from "@/read/structure/triplet";

const NO_CHOICES = normalizationChoices({ cell: {}, input: { convention: null }, bonds: [] });

function contextOfTwoAtoms(): NormalizeContext {
  const run = {
    header: {
      format: "dump",
      atomCount: 2,
      columns: null,
      triplet: { name: "x", scaled: false, wrapping: "wrapped" },
      fields: { imageFlags: false, ids: true, timesteps: false, names: true, elements: false, types: false },
    } as BatchHeader,
    frames: {
      count: 1,
      failure: null,
      lattice: Float64Array.from([10, 0, 0, 0, 10, 0, 0, 0, 10]),
      origin: new Float64Array(3),
      pbc: Uint8Array.from([1, 1, 1]),
      coords: Float64Array.from([1, 1, 1, 2, 1, 1]),
      imageFlags: null,
      ids: columnOfWords(["7", "3"]),
      names: ["Fe", "O"],
      elements: null,
      types: null,
      typeLabels: null,
      massComments: null,
      residues: null,
      residueOf: null,
      masses: null,
      partial: null,
      timesteps: null,
    },
  } as unknown as DecodedRun;
  const head = normalizeHead(run, NO_CHOICES, "t", neighborSource);
  if ("failure" in head) throw new Error(head.failure.text);
  return head.context;
}

beforeAll(async () => {
  await initStructureReader();
});

describe("the head's context", () => {
  it("survives a structured clone, with its id map and typed arrays", () => {
    const context = contextOfTwoAtoms();
    const copy = structuredClone(context);
    expect(copy.ids?.map.size).toBe(2);
    expect(Array.from(copy.ids?.map.values() ?? [])).toEqual([0, 1]);
    expect(wordsOf(copy.ids?.column ?? columnOfWords([]), 0, 2)).toEqual(["7", "3"]);
    expect(Array.from(copy.forest.order)).toEqual(Array.from(context.forest.order));
    expect(copy.atoms.label).toEqual(["Fe", "O"]);
    expect(copy.cellKind).toBe("file");
  });
});

describe("the coordinate form of a POSCAR layout", () => {
  const coordinateFormOfText = (text: string) => coordinateFormOf(new TextEncoder().encode(text));
  const head = "Fe O\n1.0\n4 0 0\n0 4 0\n0 0 4\nFe O\n1 1\n";
  it("reads a POSCAR's mode line, after an optional Selective dynamics line", () => {
    expect(coordinateFormOfText(`${head}Direct\n0 0 0\n`)).toBe("direct");
    expect(coordinateFormOfText(`${head}Cartesian\n0 0 0\n`)).toBe("cartesian");
    expect(coordinateFormOfText(`${head}Selective dynamics\nKartesian\n0 0 0\n`)).toBe("cartesian");
    expect(coordinateFormOfText(`${head}Selective dynamics\nDirect\n0 0 0\n`)).toBe("direct");
  });

  it("reads an XDATCAR frame's configuration line, though a species is named C", () => {
    expect(coordinateFormOfText("C H\n1.0\n4 0 0\n0 4 0\n0 0 4\nC H\n1 1\nCartesian configuration=  1\n0 0 0\n")).toBe(
      "cartesian",
    );
    expect(coordinateFormOfText("C H\n1.0\n4 0 0\n0 4 0\n0 0 4\nC H\n1 1\nDirect configuration=  1\n0 0 0\n")).toBe(
      "direct",
    );
  });
});
