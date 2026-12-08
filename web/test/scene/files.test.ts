// Which dropped file is the config, and what each sidecar is (web/src/build/compile/files.ts), and the type signature of a
// LAMMPS file (web/src/read/structure/types.ts). Moved from tests/test_ts_files.py.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import {
  AmbiguousFileError,
  ConfigPickError,
  MapFileSource,
  pickConfig,
  type SidecarFile,
  sidecarKind,
} from "@/build/config/files";
import { initStructureReader } from "@/read/structure/fastatoms";
import { firstFrameBytes } from "../support/first-frame";
import { readStructure } from "../support/read";

beforeAll(async () => {
  await initStructureReader();
});

const FIXTURES = fileURLToPath(new URL("../../../tests/fixtures/structures/", import.meta.url));
const CONTRACT = fileURLToPath(new URL("../../../tests/fixtures/reader-contract/", import.meta.url));
const textOf = (folder: string, file: string): string => readFileSync(`${folder}${file}`, "utf-8");

const CONFIG = 'structure = "POSCAR"\n';
const LABELS = '{"0": "Fe1", "1": "O"}';
const DISPLACEMENTS = '{"vectors": [{"index": 0, "dx": 0.1, "dy": 0, "dz": 0}]}';
const SCENE = '{"schema_version": 5, "points": [], "primitives": {}, "materials": {}}';

const sidecar = (name: string, text: string): SidecarFile => ({ name, text });

// The config the drop picks: its name, or null for the defaults.
function pick(files: SidecarFile[], structure = "POSCAR"): string | null {
  return pickConfig(files, structure)?.name ?? null;
}

function kind(name: string, text: string): string {
  return sidecarKind(name, text);
}

describe("which dropped file is the config", () => {
  it("the config named for the structure wins", () => {
    expect(pick([sidecar("labels.json", LABELS), sidecar("config.toml", CONFIG)])).toBe("config.toml");
  });

  it("a label file alone is not a config", () => {
    // The bug this guards: a dropped labels.json was taken as the config. With none, the defaults apply.
    expect(pick([sidecar("labels.json", LABELS)])).toBeNull();
  });

  it("a config whose first table is an array of tables is a config", () => {
    // The bug this guards: a config starting with [[bonds]] (TOML tables, not strings) threw in the label check.
    const bonds = '[[bonds]]\na = "Si"\nb = "O"\nmax = 2.0\n';
    expect(kind("pair.toml", bonds)).toBe("data");
    expect(pick([sidecar("pair.toml", bonds)], "pair.xyz")).toBe("pair.toml");
  });

  it("a displacement file alone is not a config", () => {
    expect(pick([sidecar("moves.json", DISPLACEMENTS)])).toBeNull();
  });

  it("a scene file is not a config", () => {
    expect(pick([sidecar("scene.json", SCENE)])).toBeNull();
  });

  it("the only other TOML or JSON is the config beside label and displacement files", () => {
    const files = [sidecar("labels.json", LABELS), sidecar("moves.json", DISPLACEMENTS), sidecar("mine.toml", CONFIG)];
    expect(pick(files)).toBe("mine.toml");
  });

  it("a file the config refers to is not a config", () => {
    // cfg.toml names labels.json; labels.json is not label-shaped, so only the reference keeps it out.
    const files = [sidecar("cfg.toml", '[labels]\nfile = "names.json"\n'), sidecar("names.json", '{"x": 1}')];
    expect(pick(files)).toBe("cfg.toml");
  });

  it("the structure stem names the config", () => {
    const files = [sidecar("ice.toml", CONFIG), sidecar("other.toml", CONFIG)];
    expect(pick(files, "ice.cif")).toBe("ice.toml");
  });

  it("several unnamed configs are an error that names them", () => {
    expect(() => pickConfig([sidecar("a.toml", CONFIG), sidecar("b.json", "{}")], "POSCAR")).toThrow(ConfigPickError);
    expect(() => pickConfig([sidecar("a.toml", CONFIG), sidecar("b.json", "{}")], "POSCAR")).toThrow("a.toml, b.json");
  });
});

describe("sidecar kinds", () => {
  it("classifies each sidecar", () => {
    expect(kind("labels.json", LABELS)).toBe("labels");
    expect(kind("labels.toml", '[labels]\n"H1" = [0, "2-3"]\n')).toBe("labels");
    expect(kind("labels.json", '{"labels": {"H1": [0, "2-3"]}}')).toBe("labels");
    expect(kind("moves.json", DISPLACEMENTS)).toBe("displacements");
    expect(kind("scene.json", SCENE)).toBe("scene");
    expect(kind("config.toml", CONFIG)).toBe("data");
    // A config's own tables are not label maps: an empty list, or a table with a string value and a name key.
    expect(kind("cfg.json", '{"bonds": [], "labels": {"file": "x.json"}}')).toBe("data");
    expect(kind("POSCAR", "anything")).toBe("other");
  });
});

describe("the type census of a LAMMPS file", () => {
  it("a dump whose mass column names its atoms has no unresolved types", async () => {
    // R13: the mass column names the element, so the page does not ask for a type map (R2.1 of the re-audit).
    const text = textOf(`${CONTRACT}R13-nomap-dump-mass/`, "mass.dump");
    const read = await readStructure(text, { fileName: "mass.dump" });
    expect(read.structure.atoms[0].element).toBe("O");
    expect(read.unresolvedTypes).toEqual([]);
  });

  it("a LAMMPS file without masses has its types and no labels", async () => {
    const text = textOf(`${FIXTURES}two-types/`, "two-types.dump");
    const read = await readStructure(text, { fileName: "two-types.dump" });
    expect(read.typeCensus!.signature).toEqual({ types: [1, 2], masses: null, labels: null });
    expect(read.unresolvedTypes).toEqual([1, 2]);
  });

  it("a LAMMPS file counts its atoms of each type in the frame read", async () => {
    // The dump's last frame (here its only one) has two atoms of type 1 and one of type 2.
    const text = textOf(`${FIXTURES}two-types/`, "two-types.dump");
    const read = await readStructure(text, { fileName: "two-types.dump" });
    expect(read.typeCensus!.counts).toEqual({ "1": 2, "2": 1 });
    expect(read.typeCensus!.framed).toBe(true);
  });

  it("the counts are the first complete frame's, not the last frame's (R4: the page shows frame 1)", async () => {
    // Frame 0 has two atoms of type 1 and one of type 2; the last frame (2) has one of type 1 and two of type 2.
    const text = textOf(`${FIXTURES}types-frames/`, "types-frames.dump");
    const read = await readStructure(text, { fileName: "types-frames.dump" });
    expect(read.typeCensus!.counts).toEqual({ "1": 2, "2": 1 });
  });

  it("a dropped trajectory counts its types in the first frame it opens on", async () => {
    // The page's head (read/structure/head.ts) reads frame 1 and counts its types, as docs/ui.md says: two atoms of type 1, one of type 2.
    const text = textOf(`${FIXTURES}types-frames/`, "types-frames.dump");
    const head = firstFrameBytes(text, "types-frames.dump");
    const read = await readStructure(head, { fileName: "types-frames.dump" });
    expect(read.typeCensus!.counts).toEqual({ "1": 2, "2": 1 });
  });

  it("a LAMMPS file with masses has each type's mass and label", async () => {
    const text = textOf(`${FIXTURES}lammps-masses/`, "mgo-masses.data");
    const read = await readStructure(text, { fileName: "mgo-masses.data" });
    expect(read.typeCensus!.signature).toEqual({
      types: [1, 2],
      masses: [24.305, 15.999],
      labels: ["Mg", "O"],
    });
    expect(read.typeCensus!.counts).toEqual({ "1": 4, "2": 4 });
    expect(read.typeCensus!.framed).toBe(false);
    expect(read.unresolvedTypes).toEqual([]);
  });
});

describe("a config path finds the dropped file it names", () => {
  it.each(["labels.json", "./labels.json", "sub/../labels.json", "sub/labels.json"])("%s", (ref) => {
    // The dropped files have no folders, so a path is looked up by its normal form, then by its base name.
    expect(new MapFileSource([sidecar("labels.json", LABELS)]).read(ref)).toBe(LABELS);
  });

  it("a path that names no dropped file finds nothing", () => {
    expect(new MapFileSource([sidecar("labels.json", LABELS)]).read("other.json")).toBeUndefined();
  });

  it("several dropped files with the name are an error that names them all", () => {
    const source = new MapFileSource([sidecar("labels.json", LABELS), sidecar("labels.json", "{}")]);
    let thrown: unknown = null;
    try {
      source.read("sub/labels.json");
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(AmbiguousFileError);
    expect((thrown as Error).message.split("labels.json").length - 1).toBeGreaterThanOrEqual(2);
  });

  it("a config is not taken when it names a label file by its folder", () => {
    // The config names sub/names.json; the dropped file is names.json, which the name finds by its base name, so it is
    // not a config candidate and the config is the one left.
    const files = [sidecar("cfg.toml", '[labels]\nfile = "sub/names.json"\n'), sidecar("names.json", '{"x": 1}')];
    expect(pick(files)).toBe("cfg.toml");
  });
});

describe("a POSCAR's element line", () => {
  it("a unique label POSCAR reads with or without its name", async () => {
    // One label per atom on the element line: a POSCAR by its content. fastatoms' guess decides it from the head alone
    // (the text is whole here), so the read is the same with no file name and with the name unique.poscar.
    const labels = "Mg1 Mg2 Mg3 Mg4 O5 O6 O7 O8";
    const coords = [
      "0.0 0.0 0.0",
      "0.0 0.5 0.5",
      "0.5 0.0 0.5",
      "0.5 0.5 0.0",
      "0.5 0.0 0.0",
      "0.0 0.5 0.0",
      "0.0 0.0 0.5",
      "0.5 0.5 0.5",
    ];
    const text = [
      "One label per atom",
      "1.0",
      "4.2 0.0 0.0",
      "0.0 4.2 0.0",
      "0.0 0.0 4.2",
      labels,
      "1 1 1 1 1 1 1 1",
      "Direct",
      ...coords,
      "",
    ].join("\n");
    const reads = await Promise.all(
      ["", "unique.poscar"].map(async (fileName) =>
        (await readStructure(text, { fileName })).structure.atoms.map((atom) => [atom.element, atom.styleKey]),
      ),
    );
    expect(reads[1]).toEqual(reads[0]);
    expect(reads[0].map(([element]) => element)).toEqual(["Mg", "Mg", "Mg", "Mg", "O", "O", "O", "O"]);
  });
});

describe("a page map for the one type the mass cannot name", () => {
  it("keeps the other type named by its mass", async () => {
    // R13: type 1 (15.999) is oxygen by its mass, type 2 (72.0) names nothing. The page asks only for type 2, and its
    // one-type map must not turn the mass inference off for type 1.
    const text = textOf(`${CONTRACT}R13-nomap-dump-mass-partial/`, "mass.dump");
    const bare = await readStructure(text, { fileName: "mass.dump" });
    const mapped = await readStructure(text, { fileName: "mass.dump", pageTypes: { "2": "Fe" } });
    expect(bare.unresolvedTypes).toEqual([2]);
    expect(mapped.structure.atoms.map((atom) => atom.element)).toEqual(["O", "Fe"]);
    expect(mapped.structure.atoms.map((atom) => atom.styleKey)).toEqual(["1", "Fe"]);
    expect(mapped.unresolvedTypes).toEqual([]);
  });
});
