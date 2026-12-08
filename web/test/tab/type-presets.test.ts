// The type presets (src/app/tab/type-presets.ts and type-presets-file.ts): parsing the browser's copy, matching a file's signature
// by its type ids, the list's edits by key, the presets file's refusals, and the element rule of a label (checked against
// fastatoms's reader).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import {
  addPreset,
  deletePreset,
  matchingPresets,
  mergePresets,
  presetKey,
  renamePreset,
} from "@/app/tab/type-presets";
import { presetsFromFile, presetsFromStored, presetsToFile } from "@/app/tab/type-presets-file";
import { isElementLabel } from "@/core/model/elements";
import { initStructureReader } from "@/read/structure/fastatoms";
import { readStructure } from "../support/read";

const FIXTURES = fileURLToPath(new URL("../../../tests/fixtures/structures", import.meta.url));

const NA_CL = {
  name: "rock salt",
  types: { "1": "Na", "2": "Cl" },
  signature: { types: [1, 2], masses: null, labels: null },
};
const MASSES = {
  name: "MgO",
  types: { "1": "Mg", "2": "O" },
  signature: { types: [1, 2], masses: [24.305, 15.999], labels: null },
};
// The labels the browser's reader accepts, and the ones it refuses (fastatoms throws on those).
const LABELS = [
  "Fe1",
  "fe",
  "Fe_pv",
  "Hx",
  "Xc",
  "X",
  "D",
  "T",
  "Dx",
  "Ne2-",
  "Tc",
  "Og",
  "fE",
  "Qq",
  "Zz",
  "Fee",
  "1",
  "_Fe",
];

// A presets file's text for these presets, as the browser keeps it.
function envelope(presets: unknown[], version = 2): string {
  return JSON.stringify({ format: "gemmy-type-presets", version, presets });
}

const TWO_TYPES_TEXT = readFileSync(`${FIXTURES}/two-types/two-types.dump`, "utf-8");
// The same file, its second type numbered 3.
const SPARSE_IDS_TEXT = TWO_TYPES_TEXT.replace("\n2 2 0.5", "\n2 3 0.5");

beforeAll(async () => {
  await initStructureReader();
});

describe("the type presets", () => {
  it("reads a stored copy's valid presets and drops the rest", () => {
    const stored = envelope([NA_CL, { name: "broken" }, "not a preset"]);
    expect(presetsFromStored(stored)).toEqual([NA_CL]);
    for (const text of ["", "{not json", JSON.stringify([NA_CL])]) {
      expect(presetsFromStored(text)).toEqual([]);
    }
  });

  it("drops a version one copy, because its signatures have no type ids", () => {
    const old = {
      name: "rock salt",
      types: { "1": "Na", "2": "Cl" },
      signature: { count: 2, masses: null, labels: null },
    };
    expect(presetsFromStored(envelope([old], 1))).toEqual([]);
    expect(presetsFromStored(envelope([old]))).toEqual([]);
  });

  it("matches a preset to a file with the same type ids and metadata", () => {
    const presets = [NA_CL, MASSES];
    const sig = (types: number[], masses: number[] | null = null, labels: string[] | null = null) => ({
      types,
      masses,
      labels,
    });
    expect({
      same: matchingPresets(presets, sig([1, 2])).map((p) => p.name),
      otherIds: matchingPresets(presets, sig([1, 3])).length,
      moreTypes: matchingPresets(presets, sig([1, 2, 3])).length,
      massesDiffer: matchingPresets(presets, sig([1, 2], [24.3, 16.0])).length,
      withMasses: matchingPresets(presets, sig([1, 2], [24.305, 15.999])).map((p) => p.name),
    }).toEqual({
      same: ["rock salt"],
      otherIds: 0,
      moreTypes: 0,
      massesDiffer: 0,
      withMasses: ["MgO"],
    });
  });

  it("keeps one when the same preset is added twice", () => {
    const once = addPreset([], NA_CL);
    expect(addPreset(once, NA_CL)).toEqual([NA_CL]);
  });

  it("finds the preset by its key for a rename and a delete", () => {
    const list = [NA_CL, MASSES];
    expect({
      renamed: renamePreset(list, presetKey(list[1]), "oxide").map((p) => p.name),
      deleted: deletePreset(list, presetKey(list[0])).map((p) => p.name),
      missing: deletePreset(list, "no such key").length,
    }).toEqual({ renamed: ["rock salt", "oxide"], deleted: ["MgO"], missing: 2 });
  });

  it("leaves one of two presets that a rename makes equal", () => {
    const salt = { ...NA_CL, name: "salt" };
    const list = [NA_CL, salt];
    expect(renamePreset(list, presetKey(list[1]), "rock salt").map((p) => p.name)).toEqual(["rock salt"]);
  });

  it("round-trips a presets file and merges it without repeats", () => {
    const shared = presetsFromFile(presetsToFile([NA_CL]));
    expect({ shared, merged: mergePresets([MASSES], shared).map((p) => p.name) }).toEqual({
      shared: [NA_CL],
      merged: ["MgO", "rock salt"],
    });
  });

  it.each([
    ["{not json", "not valid JSON"],
    ['{"format": "something-else", "version": 2, "presets": []}', "not a gemmy type presets file"],
    [envelope([], 9), "version 9"],
    [envelope([], 1), "version 1"],
    [envelope([{ name: 1 }]), "not a valid type map"],
    [envelope([{ ...NA_CL, name: "  " }]), "not a valid type map"],
    [envelope([{ ...NA_CL, types: { "01": "Na", "2": "Cl" } }]), "not a valid type map"],
    [envelope([{ ...NA_CL, types: { "1": "Qq", "2": "Cl" } }]), "not a valid type map"],
    [envelope([{ ...NA_CL, signature: { types: [2, 1], masses: null, labels: null } }]), "not a valid type map"],
    [envelope([{ ...MASSES, signature: { types: [1, 2], masses: [24.3], labels: null } }]), "not a valid type map"],
    [
      envelope([{ ...MASSES, signature: { types: [1, 2], masses: [null, 1.0], labels: null } }]),
      "not a valid type map",
    ],
    [envelope(Array.from({ length: 201 }, () => NA_CL)), "more than 200 presets"],
  ])("refuses a file that is not a presets file, with the reason (%#)", (text, message) => {
    let result: string;
    try {
      presetsFromFile(text);
      result = "accepted";
    } catch (error) {
      result = (error as Error).message;
    }
    expect(result).toContain(message);
  });

  it("does not match a preset to a file with other type ids", async () => {
    const read = await readStructure(new TextEncoder().encode(SPARSE_IDS_TEXT), { fileName: "sparse.dump" });
    const signature = read.typeCensus!.signature;
    expect(signature.types).toEqual([1, 3]);
    expect(matchingPresets([NA_CL], signature)).toHaveLength(0);
  });

  it("takes the element rule of a label from the one fastatoms reads labels by", async () => {
    const accepted = await Promise.all(
      LABELS.map(async (label) => {
        try {
          await readStructure(new TextEncoder().encode(TWO_TYPES_TEXT), {
            fileName: "two-types.dump",
            pageTypes: { "1": label, "2": "Na" },
          });
          return true;
        } catch {
          return false;
        }
      }),
    );
    expect(LABELS.map((label) => isElementLabel(label))).toEqual(accepted);
  });
});
