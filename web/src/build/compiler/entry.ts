// The compiler bundle (compile.js): reading a structure, the config and the compile. The viewer loads it on a page with a
// gemmy-compiler meta (view/scene/compiler.ts), and it registers the compiler under __gemmyCompiler (typed in globals.d.ts).
// No React, no three: the viewer reaches the compiler only through this object.

import { labeledStructure, loadLabels, loadVectors } from "@/build/compile/pipeline";
import {
  DETECTED_LISTS,
  type DetectedList,
  loadConfigFile,
  parseSceneConfig,
  resolvedPeriodic,
  type SceneConfig,
} from "@/build/config/config";
import { type FileSource, MapFileSource, pickConfig, type SidecarFile, sidecarKind } from "@/build/config/files";
import { withDetectedLists } from "@/build/detect/detected-lists";
import { compileStructureFrame } from "@/build/engine/assemble-frame";
import { bondCutoff } from "@/build/rules/bonds";
import { type ColorSchemeChoice } from "@/build/schemes/color-schemes";
import { type ByteSource } from "@/core/bytes/source";
import { type Scene } from "@/core/model/scene";
import { initStructureReader } from "@/read/structure/fastatoms";
import { fastatomsReaders } from "@/read/structure/fastatoms-readers";
import { type HeadAnswers, type HeadLimits, type HeadResult, type PausedRead, readHead } from "@/read/structure/head";
import { neighborSource } from "@/read/structure/neighbors";
import { partialNote } from "@/read/structure/partial";
import { type NeighborSource, type Structure } from "@/read/structure/structure";

// The config with detection's rules pushed into the lists it leaves out (`absent`): the rules of the structure's unit cell
// (one cell, so the neighbor search stays small), as ordinary rules of the config. The shapes follow the kind of the structure
// (default-kind.ts): polyhedra for a crystal, rings for a molecule. A list the config has is not touched.
export function detectInto(config: SceneConfig, structure: Structure, absent: readonly DetectedList[]): SceneConfig {
  if (absent.length === 0) return config;
  const unitCell = neighborSource(structure, resolvedPeriodic(config.cell, structure.pbc));
  return withDetectedLists(config, structure, unitCell, absent);
}

// The default config of a structure opened alone: the config of nothing but its structure (the defaults fill the rest,
// src/gemmy/defaults.json), the color scheme choice (`choice`: the page's, which only seeds this config), and every list
// detected from the structure. No color is written: the elements, bonds and shapes take theirs from the scheme
// (style-resolve.ts). The cell leaves its periodic axes out, so the file's pbc decides them (resolvedPeriodic). A structure
// opened alone compiles with it.
export function defaultConfig(structureName: string, structure: Structure, choice: ColorSchemeChoice) {
  const config = parseSceneConfig({ structure: structureName, scheme: { atoms: choice } });
  return detectInto(config, structure, DETECTED_LISTS);
}

// What compiling a structure takes: the structure and its neighbor source, the config, the files the config names (its label and
// displacement files), and the list the stages raise their warnings into.
export interface StructureCompile {
  structure: Structure;
  source: NeighborSource;
  config: SceneConfig;
  files: FileSource;
  warnings?: string[];
}

// The document of a structure at N = 1 (phase-4 contract §4): the labels and the displacement vectors read from the config's
// files, then the engine's one-frame compile. The labels and the vectors are keyed by the file's atom indices.
export function compileStructure({ structure, source, config, files, warnings }: StructureCompile): Scene {
  const inputs = { vectors: loadVectors(config, files), labels: loadLabels(config, files) };
  return compileStructureFrame(structure, source, config, inputs, warnings);
}

// The run's label and displacement files, read by the compiler (the page does not parse them).
function runFiles(config: SceneConfig, files: FileSource) {
  return { labels: loadLabels(config, files), vectors: loadVectors(config, files) };
}

// The files a compile names, by name: the dropped sidecars.
function fileSource(files: readonly SidecarFile[]): MapFileSource {
  return new MapFileSource(files);
}

const compiler = {
  ready: initStructureReader(),
  // A file's head: frame 1 read once, with the types the answers give (read/structure/head.ts). The page reads files with it.
  readHead: (
    source: ByteSource,
    name: string,
    answers: HeadAnswers,
    limits?: HeadLimits,
  ): Promise<HeadResult | PausedRead> => readHead(source, name, answers, fastatomsReaders, limits),
  partialNote,
  neighborSource,
  bondCutoff,
  loadConfigFile,
  detectInto,
  defaultConfig,
  compileStructure,
  runFiles,
  labeledStructure,
  fileSource,
  pickConfig,
  sidecarKind,
};

// The type of the registered compiler, for the viewer. The viewer imports it as a type only, which is erased, so the
// page never runs this module: only the compile.js it loads does.
export type CompilerApi = typeof compiler;

globalThis.__gemmyCompiler = compiler;
