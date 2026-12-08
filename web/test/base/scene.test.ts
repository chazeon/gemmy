// The document's validator (core/model/scene.ts): the good fixtures pass, and each invalid fixture reports exactly
// the one error its rule names. The fixtures and the one error table both twins read are in tests/fixtures-scene/
// (expected-errors.json; invalid/ holds one per rule). The Python twin is tests/base/test_scene.py.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { type Scene, validateScene } from "@/core/model/scene";
import { SCENE_SCHEMA_VERSION } from "@/core/model/scene-version";

const FIXTURES = fileURLToPath(new URL("../../../tests/fixtures-scene/", import.meta.url));

// The good fixtures, and the one error each invalid fixture must report, keyed by its file name.
const TABLE = JSON.parse(readFileSync(`${FIXTURES}expected-errors.json`, "utf-8")) as {
  good: string[];
  invalid: Record<string, string>;
};

function load(path: string): Scene {
  return JSON.parse(readFileSync(path, "utf-8")) as Scene;
}

const BOX = {
  origin: [0, 0, 0],
  vectors: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
} as Scene["cell"];

function minimal(): Scene {
  return {
    schema_version: SCENE_SCHEMA_VERSION,
    cell: BOX,
    origin: [0, 0, 0],
    display_box: BOX,
    made_up_box: BOX,
    source_comment: "",
    rules: { bonds: [], polyhedra: [], clusters: [] },
    materials: { m0: { type: "principled", base_color: [1, 1, 1, 1], roughness: 0.5, metallic: 0, alpha: 1 } },
    points: [{ key: "0@0,0,0", element: "Fe", position: [0, 0, 0], fractional: [0, 0, 0], ref: "0" }],
    topologies: [],
    atoms: [{ key: "0@0,0,0", point: "0@0,0,0", radius: 1, material: "m0" }],
    bonds: [],
    polyhedra: [],
    clusters: [],
    arrows: [],
  };
}

describe("scene validator", () => {
  it("reads the version from src/gemmy/scene_version.json", () => {
    expect(SCENE_SCHEMA_VERSION).toBe(6);
  });

  it("passes a minimal document, with a null made_up_box as well as a box", () => {
    expect(validateScene(minimal())).toEqual([]);
    expect(validateScene({ ...minimal(), made_up_box: null })).toEqual([]);
  });

  it("reports a wrong version alone", () => {
    expect(validateScene({ ...minimal(), schema_version: 5 })).toEqual(["schema_version: 5 is not 6"]);
  });

  it.each(TABLE.good)("passes the good fixture %s", (name) => {
    expect(validateScene(load(`${FIXTURES}${name}`))).toEqual([]);
  });

  it("has one expected error for every invalid fixture, and no other", () => {
    const files = readdirSync(`${FIXTURES}invalid`).sort();
    expect(Object.keys(TABLE.invalid).sort()).toEqual(files);
  });

  it.each(Object.keys(TABLE.invalid))("reports exactly its expected error for %s", (name) => {
    expect(validateScene(load(`${FIXTURES}invalid/${name}`))).toEqual([TABLE.invalid[name]]);
  });
});
