// The config area's node entry (tests/ts_bundle.py `ts_entry("config")`): parsing and exporting a config, the style panel's edits,
// the materials and the default rules a structure gets with no config. A test job calls any export by name.
// Run by tests/config/test_ts_config.py, test_ts_config_edit.py, test_ts_materials.py and test_ts_default_rules.py.

export { formatFixed4, MaterialTable } from "@/build/rules/material-table";
export { styleFor, visibleSites } from "@/build/rules/style-resolve";
export { ghostColor } from "@/build/schemes/color-math";
export { elementByMass } from "../../src/core/model/elements";
export { initStructureReader } from "../../src/read/structure/fastatoms";
export { readStructure } from "../support/read";

import {
  loadConfigFile,
  type MaterialStyle,
  parseConfigPresence,
  parseSceneConfig,
  resolvedPeriodic,
  type SceneConfig,
} from "@/build/config/config";
import * as bondEdits from "@/build/config/config-edit-bonds";
import * as cellEdits from "@/build/config/config-edit-cell";
import * as clusterEdits from "@/build/config/config-edit-clusters";
import * as detectionEdits from "@/build/config/config-edit-detection";
import * as elementStyleEdits from "@/build/config/config-edit-element-styles";
import * as elementEdits from "@/build/config/config-edit-elements";
import * as exceptEdits from "@/build/config/config-edit-except";
import * as labelEdits from "@/build/config/config-edit-labels";
import * as motionEdits from "@/build/config/config-edit-motion";
import * as polyhedronEdits from "@/build/config/config-edit-polyhedra";
import { configToData, configToJson, configToToml, jsonText } from "@/build/config/config-export";
import { defaultShapesOf } from "@/build/detect/default-kind";
import { defaultRingRules } from "@/build/detect/default-rings";
import { defaultBondRules } from "@/build/detect/default-rules";
import { defaultPolyhedronRules } from "@/build/detect/default-shapes";
import { MaterialTable } from "@/build/rules/material-table";
import { styleOf } from "@/build/rules/style-resolve";
import { detectionView } from "../../src/app/react/style-panel/detection-view";
import { type StructureModel } from "../../src/app/tab/structure-model";
import { defaultConfig, detectInto } from "../../src/build/compiler/entry";
import { CHEMICAL_SYMBOLS } from "../../src/core/model/elements";
import { type Color } from "../../src/core/model/ids";
import { type Edited } from "../../src/core/model/session";
import { neighborSource } from "../../src/read/structure/neighbors";
import { compileOneFrame, loadSceneConfig } from "../support/compile-fixture";
import { readStructure } from "../support/read";
import { shapeColorsOf } from "../support/shapes";

// The color scheme the fixtures below use when they need one: a registered id (web/src/build/schemes/).
const VESTA = "vesta";

// Test-only (config): a config holds null for each unset key, and the runner refuses a null result, so configs come
// back as JSON text.
// Non-finite numbers (a TOML inf or nan) go out as the JSON tokens Python reads, since the runner refuses them as values.
export const parseSceneConfigJson = (raw: unknown): string => jsonText(parseSceneConfig(raw));

// Test-only (config fixtures): the key paths a config sets, after the parse and before the defaults are filled in. An absent
// key is not listed, a null is. The records are not descended (their keys are data, not config keys), as Python's walk
// (tests/config/test_config_fixtures.py) does not: the cell's box and limits, the types, the label elements, and a material's fields.
const RECORDS = new Set(["cell.box", "cell.cartesian_limits", "types", "labels.elements"]);
const isMaterialStyle = (path: string) => /^materials\.[^.]+$/.test(path);

function setPaths(value: unknown, path: string): string[] {
  if (typeof value !== "object" || value === null || RECORDS.has(path) || isMaterialStyle(path)) return [];
  // A rule of a list is not listed itself, only its keys (as Python's walk does).
  const listed = !Array.isArray(value);
  return Object.entries(value).flatMap(([key, item]) => {
    if (item === undefined) return [];
    const at = path === "" ? key : `${path}.${key}`;
    return listed ? [at, ...setPaths(item, at)] : setPaths(item, at);
  });
}

// Test-only: the data an export writes for a parsed config that keeps absent keys absent.
export const exportPresent = (raw: unknown): unknown => configToData(parseConfigPresence(raw));

export const presentPaths = (raw: unknown): string[] => setPaths(parseConfigPresence(raw), "").sort();

export const loadSceneConfigJson = (name: string, text: string): string => jsonText(loadSceneConfig(name, text));

// The TOML and JSON texts of a config, from its dict or its file's text (configToToml and configToJson, as the page exports).
export const exportConfigFromDict = (raw: unknown) => exportConfig(parseSceneConfig(raw));

export const exportConfigFromText = (name: string, text: string) => exportConfig(loadSceneConfig(name, text));

function exportConfig(config: SceneConfig) {
  return { toml: configToToml(config), json: configToJson(config) };
}

// Test-only (materials): resolve (base material, color) pairs in order on one table, as the compile does.
export function materialSequence(base: Record<string, MaterialStyle>, pairs: [string, Color][]) {
  const table = new MaterialTable(base);
  const ids = pairs.map(([material, color]) => table.resolve(material, color));
  return { ids, materials: Object.fromEntries(table.materials) };
}

// Test-only (default rules): the bond rules a structure gets with no config, derived as the page derives them: from the
// periodic flags of the default config (`defaultsText`, "{}": the defaults). Returns the elements of the
// atoms, the rules, the rules as configToData writes them (after parseSceneConfig, so they are validated), and the
// default config with these bonds in place of its own, as the JSON text Export writes.
export async function defaultRulesFixture(structureName: string, structureText: string, defaultsText: string) {
  const { structure } = await readStructure(structureText, { fileName: structureName });
  const defaults = loadSceneConfig("default.json", defaultsText);
  const source = neighborSource(structure, resolvedPeriodic(defaults.cell, structure.pbc));
  const rules = defaultBondRules(structure, source);
  return {
    elements: structure.atoms.map((atom) => atom.element),
    rules,
    exportedRules: configToData(parseSceneConfig({ bonds: rules })).bonds,
    json: configToJson({ ...defaults, bonds: rules }),
  };
}

// Test-only (export): the TOML text of a config file's text, and its JSON text. The JSON export of a non-finite number
// is a ConfigError, so that job reports the error instead of a text.
export const exportTomlFromText = (name: string, text: string): string => configToToml(loadSceneConfig(name, text));

export const exportJsonFromText = (name: string, text: string): string => configToJson(loadSceneConfig(name, text));

// Test-only (materials): the material id of each element style of a config file's text, resolved in order as the
// compile does. The text is read here, so a JSON -0 or a TOML -0.0 reaches the table as the page reads it.
export function elementMaterialsFromText(name: string, text: string) {
  const config = loadSceneConfig(name, text);
  const table = new MaterialTable(config.materials);
  const ids = Object.keys(config.elements).map((label) => {
    const style = styleOf(config, label, "", {});
    return table.resolve(style.material, style.color);
  });
  return { ids, materials: Object.fromEntries(table.materials) };
}

// Test-only (elements): the symbols the label rule knows, in atomic-number order (ASE's chemical_symbols).
export const chemicalSymbols = (): string[] => [...CHEMICAL_SYMBOLS];

// A rule edit returns the config with its changes (core/model/session.ts Edited); the others return the config.
type Edit = (config: SceneConfig, ...args: unknown[]) => SceneConfig | Edited<SceneConfig>;

// The concept files whose exports are edits, searched in turn for an edit's name.
const EDIT_MODULES: Record<string, unknown>[] = [
  bondEdits,
  cellEdits,
  clusterEdits,
  detectionEdits,
  elementEdits,
  elementStyleEdits,
  exceptEdits,
  labelEdits,
  motionEdits,
  polyhedronEdits,
];

// One edit of a config, by its export's name in its concept file. An unknown name is a bug in the test, not a config error.
function applyEdit(config: SceneConfig, name: string, args: unknown[]): SceneConfig {
  const module = EDIT_MODULES.find((candidate) => Object.hasOwn(candidate, name));
  if (module === undefined) throw new Error(`no config edit named ${name}`);
  const edit = module[name] as Edit;
  const result = edit(config, ...args);
  return "changes" in result ? result.config : result;
}

// Test-only (config-edit): the config of a dict, then the steps [edit name, arguments] in order. Returns the edited
// config, the file form the export writes (configToData), both as JSON text, and whether the input config was left as it
// was (an edit must not change its argument). A refused step is the ConfigError the edit threw.
export function editConfig(raw: unknown, steps: [string, unknown[]][]) {
  const input = parseSceneConfig(raw);
  const inputBefore = jsonText(input);
  const edited = steps.reduce((config, [name, args]) => applyEdit(config, name, args), input);
  return {
    config: jsonText(edited),
    data: jsonText(configToData(edited)),
    inputUnchanged: jsonText(input) === inputBefore,
  };
}

// Test-only (detection): the bond rules detection makes of a structure with these options (tolerance, metalPairs), on the
// unit cell of the defaults. The rules are parsed, as the page holds them.
export async function detectedRulesFixture(
  structureName: string,
  structureText: string,
  defaultsText: string,
  tolerance: number,
  metalPairs: boolean,
) {
  const { structure } = await readStructure(structureText, { fileName: structureName });
  const defaults = loadSceneConfig("default.json", defaultsText);
  const source = neighborSource(structure, resolvedPeriodic(defaults.cell, structure.pbc));
  return defaultBondRules(structure, source, { tolerance, metalPairs });
}

// Test-only (default config): the cell a structure opened alone gets (build/compiler/entry.ts defaultConfig): its
// periodic flags, how many bonds it derives, and the config's file form (`data`) for the edit tests.

// Test-only (default-shapes): the default polyhedron rules of a structure text, on its unit cell (defaultConfig's cell).
export async function defaultPolyhedraFixture(structureName: string, structureText: string) {
  const { structure } = await readStructure(structureText, { fileName: structureName });
  const periodic = [structure.pbc[0], structure.pbc[1], structure.pbc[2]] as [boolean, boolean, boolean];
  return defaultPolyhedronRules(structure, neighborSource(structure, periodic));
}

// Test-only (default rings): the ring rules detection makes of a structure text, on its unit cell (defaultConfig's cell).
export async function defaultRingsFixture(structureName: string, structureText: string) {
  const { structure } = await readStructure(structureText, { fileName: structureName });
  const periodic = [structure.pbc[0], structure.pbc[1], structure.pbc[2]] as [boolean, boolean, boolean];
  return defaultRingRules(structure, neighborSource(structure, periodic));
}

// Test-only (large inputs): the default bonds, polyhedra and rings of a structure text, as counts with the time each
// stage took, so a large structure comes back small.
export async function detectDefaultsTimed(structureName: string, structureText: string) {
  const { structure } = await readStructure(structureText, { fileName: structureName });
  const periodic = [structure.pbc[0], structure.pbc[1], structure.pbc[2]] as [boolean, boolean, boolean];
  const source = neighborSource(structure, periodic);
  const stage = <T>(run: () => T) => {
    const started = performance.now();
    const value = run();
    return { value, ms: Math.round(performance.now() - started) };
  };
  const bonds = stage(() => defaultBondRules(structure, source));
  const polyhedra = stage(() => defaultPolyhedronRules(structure, source));
  const rings = stage(() => defaultRingRules(structure, source));
  return {
    bonds: bonds.value.length,
    centers: polyhedra.value.map((rule) => rule.center),
    rings: rings.value.length,
    ms: { bonds: bonds.ms, polyhedra: polyhedra.ms, rings: rings.ms },
  };
}

// The shapes detection finds in a structure text, on its unit cell (defaultConfig's cell).
async function detectedShapesOf(structureName: string, structureText: string) {
  const { structure } = await readStructure(structureText, { fileName: structureName });
  const periodic = [structure.pbc[0], structure.pbc[1], structure.pbc[2]] as [boolean, boolean, boolean];
  return { structure, shapes: defaultShapesOf(structure, neighborSource(structure, periodic)) };
}

// Test-only (Detect shapes): a structure opened alone, its polyhedra and rings replaced by detection (replaceShapeRules).
// Returns the file form after one press (`data`) and after a second (`again`).
export async function redetectShapesFixture(structureName: string, structureText: string) {
  const { structure } = await readStructure(structureText, { fileName: structureName });
  const config = defaultConfig(structureName, structure, VESTA);
  const { shapes } = await detectedShapesOf(structureName, structureText);
  const once = detectionEdits.replaceShapeRules(config, shapes.polyhedra, shapes.rings).config;
  return {
    data: configToData(once),
    again: configToData(detectionEdits.replaceShapeRules(once, shapes.polyhedra, shapes.rings).config),
  };
}

// Test-only (Detect shapes): a structure opened alone with a molecule cluster and a ring of the user's added, then Detect
// shapes pressed. Returns the cluster names before and after: the molecule stays, the rings are the detected ones.
export async function userClustersFixture(structureName: string, structureText: string) {
  const { structure } = await readStructure(structureText, { fileName: structureName });
  const config = defaultConfig(structureName, structure, VESTA);
  const { shapes } = await detectedShapesOf(structureName, structureText);
  const user = parseSceneConfig({
    clusters: [
      { kind: "molecule", atoms: ["C"], min: 1.2, max: 1.6, name: "molecule of mine" },
      { kind: "ring", atoms: ["C"], min: 1.2, max: 1.6, min_size: 6, max_size: 6, name: "ring of mine" },
    ],
  }).clusters;
  const withUser = { ...config, clusters: [...config.clusters, ...user] };
  const names = (current: SceneConfig) => current.clusters.map((rule) => rule.name);
  return {
    before: names(withUser),
    after: names(detectionEdits.replaceShapeRules(withUser, shapes.polyhedra, shapes.rings).config),
  };
}

// Test-only (Re-detect): a structure opened alone, with each center element in `colors` given that color (its element
// style), then its polyhedra replaced by Detect shapes. Detection writes no color, so a polyhedron is drawn in its center's
// color before and after. Returns the colors the compiled polyhedra are drawn in before and after (by name), and the
// config's file form (`data`) after.
export async function redetectedPolyhedraFixture(
  structureName: string,
  structureText: string,
  colors: Record<string, Color>,
) {
  const { structure } = await readStructure(structureText, { fileName: structureName });
  const config = defaultConfig(structureName, structure, "auto");
  const elements = { ...config.elements };
  for (const [element, color] of Object.entries(colors)) elements[element] = { ...elements[element], color };
  const styled = { ...config, elements };
  const periodic = [structure.pbc[0], structure.pbc[1], structure.pbc[2]] as [boolean, boolean, boolean];
  const source = neighborSource(structure, periodic);
  const shapes = defaultShapesOf(structure, source);
  const redetected = detectionEdits.replaceShapeRules(styled, shapes.polyhedra, shapes.rings).config;
  const drawn = (current: SceneConfig) => shapeColorsOf(compileOneFrame(structure, source, current));
  return { before: drawn(styled), after: drawn(redetected), data: configToData(redetected) };
}

// Test-only (detection at load): a structure with a config file's text, read as the page reads it (loadConfigFile), then
// detection pushed into the lists the file leaves out (detectInto). Returns the lists the file left out (`absent`) and the
// file form after (`data`).
export async function filledListsFixture(
  structureName: string,
  structureText: string,
  configName: string,
  configText: string,
) {
  const { structure } = await readStructure(structureText, { fileName: structureName });
  const { config, absent } = loadConfigFile(configName, configText);
  return { absent, data: configToData(detectInto(config, structure, absent)) };
}

export async function defaultConfigFixture(structureName: string, structureText: string) {
  const { structure } = await readStructure(structureText, { fileName: structureName });
  const config = defaultConfig(structureName, structure, VESTA);
  return {
    periodic: resolvedPeriodic(config.cell, structure.pbc),
    bonds: config.bonds.map((rule) => [rule.a, rule.b]),
    polyhedra: config.polyhedra.length,
    elements: config.elements,
    elementStyles: config.element_styles,
    data: configToData(config),
  };
}

export async function detectedWithLabelElements(
  structureName: string,
  structureText: string,
  map: Record<string, string>,
) {
  const { structure } = await readStructure(structureText, { fileName: structureName });
  const config = parseSceneConfig({ labels: { elements: map } });
  const periodic = resolvedPeriodic(config.cell, structure.pbc);
  const neighbors = neighborSource(structure, periodic);
  const model = { structure, neighbors, compiler: { neighborSource } } as unknown as StructureModel;
  const view = detectionView(model, config);
  return defaultBondRules(view.structure, view.neighbors).map((rule) => ({
    a: rule.a,
    b: rule.b,
    max: rule.max_distance,
  }));
}
