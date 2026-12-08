import { loadConfigFile, resolvedPeriodic, type SceneConfig } from "@/build/config/config";
import { type FileSource, MapFileSource } from "@/build/config/files";
import { loadLabels, loadVectors } from "../../src/build/compile/pipeline";
import { compileStructureFrame } from "../../src/build/engine/assemble-frame";
import { type Scene } from "../../src/core/model/scene";
import { neighborSource } from "../../src/read/structure/neighbors";
import { type NeighborSource, type Structure } from "../../src/read/structure/structure";
import { readChemFromBase64 } from "./chem-read";
import { readStructure } from "./read";

// Test-only (engine): compileFixture's inputs, read the same way, compiled as one frame to a document (compileStructureFrame,
// with the displacement vectors and label overrides the files give). `scene` is the Scene.
export async function compileFixture(
  structureName: string,
  structureText: string,
  configName: string,
  configText: string,
  sidecars: Record<string, string>,
): Promise<{ scene: unknown; warnings: string[] }> {
  const config = loadSceneConfig(configName, configText);
  const { structure } = await readStructure(structureText, { fileName: structureName, configTypes: config.types });
  return oneFrame(structure, neighborSource(structure, resolvedPeriodic(config.cell, structure.pbc)), config, sidecars);
}

// Test-only (engine): compileFixture for a PDB or GRO, read by chemfiles as the page reads it (readChemFromBase64, the
// node build at chemfilesUrl). The structure's bytes are base64.
export async function compileChemFixture(
  chemfilesUrl: string,
  structureName: string,
  structureBase64: string,
  configName: string,
  configText: string,
  sidecars: Record<string, string>,
): Promise<{ scene: unknown; warnings: string[] }> {
  const config = loadSceneConfig(configName, configText);
  const { structure } = await readChemFromBase64(chemfilesUrl, structureBase64, { fileName: structureName });
  return oneFrame(structure, neighborSource(structure, resolvedPeriodic(config.cell, structure.pbc)), config, sidecars);
}

// A structure, its config and the files the config names, compiled as one frame to a document (the labels and the vectors
// the files give). `files` defaults to none: a config that names no file.
export function compileOneFrame(
  structure: Structure,
  source: NeighborSource,
  config: SceneConfig,
  files: FileSource = new MapFileSource({}),
  warnings?: string[],
): Scene {
  const inputs = { vectors: loadVectors(config, files), labels: loadLabels(config, files) };
  return compileStructureFrame(structure, source, config, inputs, warnings);
}

// The one frame of a read structure under its config and sidecar files, with the warnings the compile raised.
function oneFrame(
  structure: Structure,
  source: NeighborSource,
  config: SceneConfig,
  sidecars: Record<string, string>,
): { scene: unknown; warnings: string[] } {
  const warnings: string[] = [];
  const scene = compileOneFrame(structure, source, config, new MapFileSource(sidecars), warnings);
  return { scene, warnings };
}

// The config a text reads as, its own map and defaults filled in (the compile reads the config this way).
export function loadSceneConfig(name: string, text: string): SceneConfig {
  return loadConfigFile(name, text).config;
}
