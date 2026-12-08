// Change 19: checkRefs (build/compile/selection.ts) on the shared cases in tests/fixtures/ref-check/cases.json. The Python
// twin, tests/py-compile/test_check_refs.py, reads the same cases, so both name the same field for the same bad config.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { type CheckedRef, checkRefs } from "@/build/compile/selection";
import { parseSceneConfig } from "@/build/config/config";
import { SelectionError } from "@/read/structure/atom-identity";

interface RefCase {
  name: string;
  config: unknown;
  pbc: boolean[];
  made_up: boolean;
  error: string | null;
}

const CASES: RefCase[] = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../../tests/fixtures/ref-check/cases.json", import.meta.url)), "utf8"),
).cases;

describe("checkRefs (change 19): the shared cases name the same field as Python", () => {
  it.each(CASES)("$name", ({ config, pbc, made_up, error }) => {
    const run = () => checkRefs(parseSceneConfig(config), pbc, made_up);
    if (error === null) expect(run).not.toThrow();
    else expect(run).toThrow(new SelectionError(error));
  });
});

describe("checkRefs returns the checked refs", () => {
  it("carries each ref's atom and shift, in config order", () => {
    const config = parseSceneConfig({ highlight: { shell_of: [0, "5+1_0_0"] }, select: { shell_of: "3" } });
    const refs = checkRefs(config, [true, true, true], false);
    expect(refs.highlight).toEqual([
      { index: 0, shift: null },
      { index: 5, shift: [1, 0, 0] },
    ]);
    expect(refs.select).toEqual({ index: 3, shift: null });
    expect(refs.displacements).toEqual([]);
  });
});

describe("the checked-ref type is the only input the resolvers take", () => {
  it("rejects a raw ref at compile time", () => {
    const takesChecked = (ref: CheckedRef): number => ref.index;
    // @ts-expect-error a raw ref is not a CheckedRef: only checkRef and checkRefs make one
    takesChecked(0);
  });
});
