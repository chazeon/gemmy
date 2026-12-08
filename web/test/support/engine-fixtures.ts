// Test-only (engine): a fixture folder under tests/fixtures/ read as the page reads it: its structure file, its config and the
// sidecar files the config names (labels, displacement data), in one MapFileSource for both compiles.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadConfigFile, resolvedPeriodic, type SceneConfig } from "@/build/config/config";
import { MapFileSource } from "@/build/config/files";
import { neighborSource } from "@/read/structure/neighbors";
import { type NeighborSource, type Structure } from "@/read/structure/structure";
import { readChemFromBase64 } from "./chem-read";
import { readStructure } from "./read";

const FIXTURES = fileURLToPath(new URL("../../../tests/fixtures/", import.meta.url));
const CHEM_URL = new URL("../../vendor/chemfiles/node/chemfiles.node.mjs", import.meta.url).href;

export interface Loaded {
  config: SceneConfig;
  structure: Structure;
  source: NeighborSource;
  files: MapFileSource;
}

// The fixture `name` (a folder under tests/fixtures/), its structure file `structureFile` (POSCAR by default). A PDB is read
// through chemfiles, as the page reads it (the only reader that gives residues).
export async function loadFixture(name: string, structureFile = "POSCAR"): Promise<Loaded> {
  const folder = `${FIXTURES}${name}/`;
  const text = readFileSync(`${folder}config.json`, "utf-8");
  const config = loadConfigFile("config.json", text).config;
  const raw = JSON.parse(text) as { labels?: { file?: string }; displacements?: { data_file?: string } };
  const sidecars: Record<string, string> = {};
  for (const sidecar of [raw.labels?.file, raw.displacements?.data_file]) {
    if (typeof sidecar === "string" && sidecar !== "") sidecars[sidecar] = readFileSync(`${folder}${sidecar}`, "utf-8");
  }
  const body = readFileSync(`${folder}${structureFile}`, "utf-8");
  const structure = structureFile.endsWith(".pdb")
    ? (await readChemFromBase64(CHEM_URL, Buffer.from(body, "utf8").toString("base64"), { fileName: structureFile }))
        .structure
    : (await readStructure(body, { fileName: structureFile, configTypes: config.types })).structure;
  const source = neighborSource(structure, resolvedPeriodic(config.cell, structure.pbc));
  return { config, structure, source, files: new MapFileSource(sidecars) };
}
