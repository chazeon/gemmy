// The structure entry (web/src/build/compiler/entry.ts) compiles a structure to a document: the config's label and displacement
// files are read from the files the page holds, and the document is the engine's one-frame compile of them, which the scene reader
// accepts (view/scene/read.ts checkScene).
import { describe, expect, it } from "vitest";
import { loadLabels, loadVectors } from "@/build/compile/pipeline";
import { compileStructure } from "@/build/compiler/entry";
import { compileStructureFrame } from "@/build/engine/assemble-frame";
import { SCENE_SCHEMA_VERSION } from "@/core/model/scene-version";
import { checkScene } from "@/view/scene/read";
import { loadFixture } from "../support/engine-fixtures";

describe("compileStructure", () => {
  it("gives a document that the scene reader accepts", async () => {
    const { structure, source, config, files } = await loadFixture("benzene");
    const document = compileStructure({ structure, source, config, files });
    expect(document.schema_version).toBe(SCENE_SCHEMA_VERSION);
    expect(document.atoms.length).toBeGreaterThan(0);
    expect(checkScene(JSON.parse(JSON.stringify(document)))).toEqual(document);
  });

  it("reads the displacement file the config names, so a displaced structure has its arrows", async () => {
    const { structure, source, config, files } = await loadFixture("rocksalt");
    const document = compileStructure({ structure, source, config, files });
    expect(document.arrows.length).toBeGreaterThan(0);
    const inputs = { vectors: loadVectors(config, files), labels: loadLabels(config, files) };
    expect(document).toEqual(compileStructureFrame(structure, source, config, inputs));
  });
});
