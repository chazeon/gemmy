// The one-frame driver (engine/assemble-frame.ts, phase-4 contract §4 at N = 1) on the synthetic fixtures under tests/fixtures/:
// every document validates against the schema, and each atom ref names a unit-cell atom or one of its images, once.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { loadLabels, loadVectors } from "@/build/compile/pipeline";
import { type SceneConfig } from "@/build/config/config";
import { compileStructureFrame } from "@/build/engine/assemble-frame";
import { type Scene, validateScene } from "@/core/model/scene";
import { initStructureReader } from "@/read/structure/fastatoms";
import { loadSceneConfig } from "../support/compile-fixture";
import { type Loaded, loadFixture } from "../support/engine-fixtures";

const ROCKSALT_CONFIG = fileURLToPath(new URL("../../../tests/fixtures/rocksalt/config.json", import.meta.url));

// The rocksalt fixture (its structure and files) with its config JSON edited by `edit`, compiled to one frame.
async function rocksaltWith(edit: (raw: Record<string, unknown>) => void): Promise<Scene> {
  const loaded = await loadFixture("rocksalt");
  const raw = JSON.parse(readFileSync(ROCKSALT_CONFIG, "utf-8")) as Record<string, unknown>;
  edit(raw);
  const config: SceneConfig = loadSceneConfig("config.json", JSON.stringify(raw));
  return compileStructureFrame(loaded.structure, loaded.source, config, {
    vectors: loadVectors(config, loaded.files),
    labels: loadLabels(config, loaded.files),
  });
}

describe("copy status (R12.3)", () => {
  beforeAll(async () => {
    await initStructureReader();
  });

  it("an atom placed on the boundary is a copy: a rule without image_centers draws no hull on it", async () => {
    // Mg atom 0 at the origin: its image at (1, 0, 0) is the copy the window admits; the rule that admits copies draws it.
    const rule = {
      name: "MgO6",
      center: "Mg",
      ligands: ["O"],
      min: 1.8,
      max: 2.4,
      min_coordination: 6,
      max_coordination: 6,
    };
    const withCopies = await rocksaltWith((raw) => {
      raw.polyhedra = [{ ...rule, image_centers: true, material: "polyhedron" }];
    });
    const withoutCopies = await rocksaltWith((raw) => {
      raw.polyhedra = [{ ...rule, image_centers: false, material: "polyhedron" }];
    });
    expect(withCopies.polyhedra.some((p) => p.key.startsWith("0@1,0,0|"))).toBe(true);
    expect(withoutCopies.polyhedra.some((p) => p.key.startsWith("0@1,0,0|"))).toBe(false);
  });
});

describe("highlighted centers (R11.5, R12.4)", () => {
  beforeAll(async () => {
    await initStructureReader();
  });

  it("draws the hull of a center that two refs name once, as [2, '2+0_0_0'] names one center", async () => {
    // The x limit leaves Mg atom 2 (at x = 2.1 A) out of the placed images, so its hull is the highlight's fallback; both
    // refs name its one center, so its hull is drawn once and the keys stay unique.
    const twice = await rocksaltWith((raw) => {
      raw.cells = { ...(raw.cells as object), cartesian_limits: { x: [-1, 1] } };
      raw.highlight = { shell_of: [2, "2+0_0_0"] };
    });
    expect(validateScene(twice)).toEqual([]);
    expect(twice.polyhedra.filter((p) => p.key.startsWith("2@0,0,0|"))).toHaveLength(1);
  });

  it("finds a copy's hull for each rule: a rule without image_centers does not skip the rule with it", async () => {
    // Mg atom 0 at the origin has a boundary copy at (1, 0, 0); only the first rule admits copies as centers.
    const rule = { center: "Mg", ligands: ["O"], min: 1.8, max: 2.4, min_coordination: 6, max_coordination: 6 };
    const doc = await rocksaltWith((raw) => {
      raw.polyhedra = [
        { ...rule, name: "MgO6", image_centers: true, material: "polyhedron" },
        { ...rule, name: "MgO6 gated", image_centers: false, material: "polyhedron" },
      ];
      raw.highlight = { shell_of: ["0+1_0_0"] };
    });
    expect(validateScene(doc)).toEqual([]);
    expect(doc.polyhedra.filter((p) => p.key.startsWith("0@1,0,0|")).map((p) => p.rule)).toEqual([0, 1]);
  });
});

// The document of a fixture, compiled with the files' vectors and labels.
function compileLoaded(loaded: Loaded): Scene {
  const { config, structure, source, files } = loaded;
  return compileStructureFrame(structure, source, config, {
    vectors: loadVectors(config, files),
    labels: loadLabels(config, files),
  });
}

// The atom refs of the document, sorted.
function atomRefs(doc: Scene): string[] {
  const refOf = new Map(doc.points.map((point) => [point.key, point.ref] as const));
  return doc.atoms.map((atom) => refOf.get(atom.point) ?? "").sort();
}

const FIXTURE_NAMES = [
  "benzene",
  "box",
  "chair-cyclohexane",
  "corner_poly",
  "far-atoms",
  "flat_poly",
  "rocksalt",
  "wrap",
];

describe("compileStructureFrame on the fixtures", () => {
  beforeAll(async () => {
    await initStructureReader();
  });

  it.each(FIXTURE_NAMES)("%s compiles to a document that passes validateScene", async (name) => {
    const doc = compileLoaded(await loadFixture(name));
    expect(validateScene(doc)).toEqual([]);
    expect(doc.schema_version).toBe(6);
  });

  it("a file with a cell has a null made_up_box", async () => {
    const loaded = await loadFixture("rocksalt");
    expect(loaded.structure.madeUpCorner).toBeNull();
    expect(compileLoaded(loaded).made_up_box).toBeNull();
  });

  // The unit cell's atoms are their own refs; every other atom is one of their images, drawn once.
  it.each([
    ["rocksalt", 8, 81],
    ["wrap", 2, 20],
  ])("%s draws its unit-cell atoms and their images, each once (%i atoms, %i refs)", async (name, cellAtoms, count) => {
    const refs = atomRefs(compileLoaded(await loadFixture(name)));
    expect(refs).toHaveLength(count);
    expect(new Set(refs).size).toBe(count);
    expect(refs.filter((ref) => !ref.includes("+")).length).toBe(cellAtoms);
  });
});
