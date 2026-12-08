// The drop flows' logic (the drops group of web/e2e, audit wave 2): the Undo note of a saved map, a note replacing the
// one before it, a presets file that is not one, a scene given as a sidecar, a file tab left or closed, and the config a
// POSCAR picks by its name. The browser tests keep the wiring; these run the same rules on the same values.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { parseTypeList } from "@/app/react/type-list";
import { loadNote } from "@/app/shell/load-note";
import { addTab, chooseLeaving, closeTab, tabsOf } from "@/app/shell/tab-model";
import { refuseSceneSidecars } from "@/app/tab/structure-load";
import { matchingPresets } from "@/app/tab/type-presets";
import { presetsFromFile, TypePresetError } from "@/app/tab/type-presets-file";
import { pickConfig, type SidecarFile } from "@/build/config/files";
import { initStructureReader } from "@/read/structure/fastatoms";
import { clearNote, note, timed } from "@/view/page/message";
import { type Compiler } from "@/view/scene/compiler";
import { readStructure } from "../support/read";

const FIXTURES = fileURLToPath(new URL("../../../tests/fixtures/structures", import.meta.url));
const TWO_TYPES_TEXT = readFileSync(`${FIXTURES}/two-types/two-types.dump`, "utf-8");
const SPARSE_IDS_TEXT = TWO_TYPES_TEXT.replace("\n2 2 0.5", "\n2 3 0.5");
const NA_CL = {
  name: "rock salt",
  types: { "1": "Na", "2": "Cl" },
  signature: { types: [1, 2], masses: null, labels: null },
};
const HOME = "home";
const isHome = (tab: string) => tab === HOME;
const undo = () => {};

beforeAll(async () => {
  await initStructureReader();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  clearNote();
});

describe("a saved type map's note", () => {
  it("says which map was used, for which file, and offers Undo", () => {
    const shown = loadNote({ preset: "masses-types.data", fileName: "masses-auto.data" }, [], undo);
    expect(shown?.title).toBe('Used the saved type map "masses-types.data"');
    expect(shown?.detail).toBe("For masses-auto.data.");
    expect(shown?.action?.label).toBe("Undo");
  });

  it("replaces the first note, its text and its Undo, with the second", () => {
    note(loadNote({ preset: "masses-types.data", fileName: "masses-fifth.data" }, [], undo) ?? { title: "" });
    note(loadNote({ preset: "masses-types.data", fileName: "masses-sixth.data" }, [], undo) ?? { title: "" });
    expect(timed.value?.detail).toContain("masses-sixth.data");
    expect(timed.value?.detail).not.toContain("masses-fifth.data");
    expect(timed.value?.action?.label).toBe("Undo");
    note({ title: "Loaded" });
    expect(timed.value?.action).toBeNull();
  });
});

describe("a type list with a label that is not an element", () => {
  it("reports the label, and keeps it in the map", () => {
    const list = parseTypeList("Qq, Cl", [1, 2]);
    expect(list.problems).toEqual([{ kind: "name", type: 1, name: "Qq" }]);
    expect(list.map).toEqual({ 1: "Qq", 2: "Cl" });
  });
});

describe("a presets file that is not one", () => {
  it("is refused with the reason, and names the format it lacks", () => {
    let error: unknown = null;
    try {
      presetsFromFile('{"format": "nope"}');
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(TypePresetError);
    expect((error as Error).message).toContain("not a gemmy type presets file");
  });
});

describe("a saved type map and a file with other type ids", () => {
  it("does not match the map to a file whose type ids differ", async () => {
    const read = await readStructure(new TextEncoder().encode(SPARSE_IDS_TEXT), { fileName: "sparse.dump" });
    const signature = read.typeCensus!.signature;
    expect(signature.types).toEqual([1, 3]);
    expect(matchingPresets([NA_CL], signature)).toHaveLength(0);
  });
});

describe("a scene given as a sidecar", () => {
  it("is refused, and the refusal names both files", () => {
    // Only the sidecar's kind is asked of the compiler: a file the compiler calls a scene is refused.
    const compiler = {
      sidecarKind: (name: string) => (name.endsWith("scene.json") ? "scene" : "config"),
    } as unknown as Compiler;
    const sidecars: SidecarFile[] = [{ name: "scene.json", text: "{}" }];
    expect(() => refuseSceneSidecars(compiler, sidecars, "POSCAR")).toThrow(
      "scene.json is a scene file: open it on its own, not with POSCAR.",
    );
  });
});

describe("a file tab", () => {
  it("is left for another file, which replaces the New tab", () => {
    expect(chooseLeaving(tabsOf([HOME, "POSCAR"], 0), 1, isHome)).toEqual({ tabs: ["POSCAR"], current: 0 });
  });

  it("stays when it is the only tab", () => {
    expect(chooseLeaving(tabsOf([HOME], 0), 0, isHome)).toEqual({ tabs: [HOME], current: 0 });
  });

  it("is added after the New tab when a file opens from it", () => {
    expect(addTab(tabsOf([HOME], 0), "POSCAR")).toEqual({ tabs: [HOME, "POSCAR"], current: 1 });
  });

  it("closing the current file makes its right neighbor current", () => {
    const closed = closeTab(tabsOf(["a", "b", "c"], 1), 1, HOME);
    expect(closed.tabs[closed.current]).toBe("c");
  });
});

describe("a config picked for a structure by its name", () => {
  it("takes POSCAR.toml for a POSCAR", () => {
    const files: SidecarFile[] = [{ name: "POSCAR.toml", text: 'structure = "POSCAR"\n' }];
    expect(pickConfig(files, "POSCAR")?.name).toBe("POSCAR.toml");
  });
});
