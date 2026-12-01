// The compiler bundle (compile.js): reading a structure, the config and the compile. The viewer loads it on a page with a
// gemmy-compiler meta (scene/compiler.ts), and it registers the compiler under __gemmyCompiler (typed in globals.d.ts).
// No React, no three: the viewer reaches the compiler only through this object.
import defaults from "../../../configs/default.json";
import type { ColorSchemeChoice } from "../compile/color-schemes";
import { MapFileSource, type SidecarFile, pickConfig, sidecarKind } from "../compile/files";
import { loadSceneConfig, parseSceneConfig, resolvedPeriodic } from "../compile/config";
import { defaultBondRules } from "../compile/default-rules";
import { detectShapes } from "../compile/default-kind";
import { hideBondsCoveredByPolyhedra, hideCentersOfPolyhedra } from "../compile/config-edit-polyhedra";
import { bondCutoff, compileScene, labeledStructure, moleculesForScene } from "../compile/pipeline";
import { initStructureReader, readStructure } from "../structure/fastatoms";
import { farAtomsOf, neighborSource } from "../structure/neighbors";
import { partialNote } from "../structure/partial";
import type { Structure } from "../structure/structure";

// The default config of a structure opened alone: configs/default.json (materials, cells, displacements) with the
// structure filled in, the color scheme choice (`choice`: the page's, which only seeds this config), and bonds and shapes
// derived from the structure: the rules of its unit cell (one cell, so the neighbor search stays small). No color is
// written: the elements, bonds and shapes take theirs from the scheme (style-resolve.ts). The cell leaves its periodic axes out,
// so the file's pbc decides them (resolvedPeriodic). The shapes follow the kind of the structure (default-kind.ts): polyhedra
// for a crystal, rings for a molecule. The bonds and centers the polyhedra draw are hidden. A structure opened alone compiles
// with it; a dropped config replaces it whole (ui/structure-load.ts).
export function defaultConfig(structureName: string, structure: Structure, choice: ColorSchemeChoice) {
  const config = parseSceneConfig({ ...defaults, structure: structureName, scheme: { atoms: choice } });
  const unitCell = neighborSource(structure, resolvedPeriodic(config.cell, structure.pbc));
  const withBonds = { ...config, bonds: defaultBondRules(structure, unitCell) };
  const detected = detectShapes(structure, unitCell, withBonds);
  // Only the centers that get a polyhedron lose their bonds and their atoms: a center whose ligands are collinear draws none.
  const shapes = { ...withBonds, polyhedra: detected.polyhedra, clusters: detected.rings };
  return hideCentersOfPolyhedra(hideBondsCoveredByPolyhedra(shapes, detected.emitted), detected.emitted);
}

// The files a compile names, by name: the dropped sidecars.
function fileSource(files: readonly SidecarFile[]): MapFileSource {
  return new MapFileSource(files);
}

const compiler = {
  ready: initStructureReader(),
  readStructure,
  partialNote,
  neighborSource,
  farAtomsOf,
  bondCutoff,
  loadSceneConfig,
  defaultConfig,
  compileScene,
  labeledStructure,
  moleculesForScene,
  fileSource,
  pickConfig,
  sidecarKind,
};

// The type of the registered compiler, for the viewer. The viewer imports it as a type only, which is erased, so the
// page never runs this module: only the compile.js it loads does.
export type CompilerApi = typeof compiler;

globalThis.__gemmyCompiler = compiler;
