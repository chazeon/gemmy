// The modules the node parity tests run (tests/ts_bundle.py bundles this file). The structure reader is the one part
// that loads the vendored fastatoms wasm (tests/ts_bundle.py bundles it in). A test job calls any export by name, so a
// new stage adds its helpers here, not in Python.
import { neighborSource } from "../src/structure/neighbors";
export { partialNote } from "../src/structure/partial";
// Test-only (far atoms, structure/far-atoms.ts): the far atoms of a unit cell at a cutoff, and the note that says them.
export { farAtomsOf } from "../src/structure/neighbors";
export { farNote } from "../src/structure/far-atoms";
// Test-only: the read's end on a session (ui/trajectory-bake.ts readEnded), and the bake state it leaves. The session is
// plain data here: the no-pair branch builds no scene, so its functions are not called.
import { readEnded } from "../src/ui/trajectory-bake";
import type { Session } from "../src/ui/trajectory-session";
export function readEndedBakeState(session: Session) {
  readEnded(session);
  const { bakedRules, owed, pairs } = session.bake;
  return { bakedRules, owed, pairs: pairs !== null };
}
import type { NeighborSource, Structure } from "../src/structure/structure";
import type { Vec3 } from "../src/types";
import { cellKey, resolvedPeriodic, withPbc } from "../src/compile/config";
import type { BondRule, ClusterRule, PolyhedronRule, SelectConfig } from "../src/compile/config";
import {
  type Neighbor,
  type NeighborGraph,
  buildNeighborGraph,
  closingBonds,
  completeLigand,
  completionRules,
  findBonds,
} from "../src/compile/bonds";
import { findPolyhedra } from "../src/compile/polyhedra";
import { applySelection, parseSiteRef, polyhedronShell, resolveCenter } from "../src/compile/selection";
import { type Cell, type Site, pointKey } from "../src/compile/sites";
import { type BoxRanges, type LimitRanges, snap } from "../src/compile/lattice";
import { applyLabels, loadLabelFile } from "../src/compile/labels";
import { baseBox, buildSites, nameMatches, selectSites, snapSites, wrapSites } from "../src/compile/sites";
import { CHEMICAL_SYMBOLS } from "../src/structure/elements";
import { type ReadStructureOptions, readStructure as readStructureOf } from "../src/structure/fastatoms";
import { neighborPairsBatch } from "../src/structure/neighbors";
import { fileText } from "../src/scene/read";
import { defaultConfig } from "../src/compiler/entry";
import {
  COLOR_SCHEME_OPTIONS,
  DEFAULT_COLOR_SCHEME_CHOICE,
  type ColorScheme,
  type ColorSchemeChoice,
  elementTableOf,
} from "../src/compile/color-schemes";
import { storedChoice } from "../src/ui/color-scheme";
import type { StructureModel } from "../src/ui/structure-model";
import { resolveTypes } from "../src/ui/type-resolution";
import { labeledStructureOf, panelFacts } from "../src/ui/panel-facts";
import { labelsOf } from "../src/compile/default-rules";
import { labeledStructure } from "../src/compile/pipeline";
import {
  type Color,
  type MaterialStyle,
  type SceneConfig,
  loadSceneConfig,
  parseSceneConfig,
} from "../src/compile/config";
import { configToData, configToJson, configToToml, jsonText } from "../src/compile/config-export";
import { defaultBondRules } from "../src/compile/default-rules";
import { defaultPolyhedronRules } from "../src/compile/default-shapes";
import { defaultRingRules } from "../src/compile/default-rings";
import { detectShapes } from "../src/compile/default-kind";
import * as schemeEdits from "../src/compile/config-edit-scheme";
import { redetectShapes } from "../src/react/style-panel/shapes-nodes";
import { MaterialTable } from "../src/compile/material-table";
import { styleOf } from "../src/compile/style-resolve";
import { MapFileSource, type SidecarFile } from "../src/compile/files";
import { compileScene, compileStructure, moleculesForScene } from "../src/compile/pipeline";
import { findClusters } from "../src/compile/clusters";
export { isFlatRing } from "../src/compile/clusters";
// Test-only: the piece counts of a dashed and a dotted line, which the Blender side (geom.py) must match at a tie.
export { dashCount, dotCount } from "../src/geom/dashes";

export * from "../src/structure/structure";
export * from "../src/structure/types";
export * from "../src/structure/elements";
export * from "../src/structure/readers";
export * from "../src/structure/fastatoms";
export * from "../src/compile/bonds";
export * from "../src/compile/hull";
export * from "../src/compile/polyhedra";
export * from "../src/compile/selection";
export * from "../src/compile/lattice";
export * from "../src/compile/sites";
export * from "../src/compile/labels";
export * from "../src/compile/displacements";
export * from "../src/compile/config";
export * from "../src/compile/color-math";
export * from "../src/compile/material-table";
export * from "../src/compile/style-resolve";
export * from "../src/compile/files";

// Test-only: the text a config's name finds among the dropped files (null when none), or the error (the class and message).
export function sidecarText(files: SidecarFile[], name: string): string | null {
  return new MapFileSource(files).read(name) ?? null;
}
export * from "../src/structure/types";

// The color scheme the fixtures below use when they need one: a registered id (web/src/compile/schemes/).
const VESTA = "vesta";

// Test-only (config): a config holds null for each unset key, and the runner refuses a null result, so configs come
// back as JSON text.
// Non-finite numbers (a TOML inf or nan) go out as the JSON tokens Python reads, since the runner refuses them as values.
export const parseSceneConfigJson = (raw: unknown): string => jsonText(parseSceneConfig(raw));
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

// The unit cell and its neighbor pairs as plain arrays (typed arrays do not survive JSON), in the order the pairs
// come in. The Python side compares these with ASE's neighbor_list on the same cell.
export function neighborSnapshot(structure: Structure, periodic: [boolean, boolean, boolean], cutoff: number) {
  return neighborRows(neighborSource(structure, periodic), cutoff);
}

function neighborRows(source: NeighborSource, cutoff: number) {
  const pairs = source.neighbors(cutoff);
  const copy = (rows: readonly Vec3[]) => rows.map((row) => [row[0], row[1], row[2]]);
  return {
    cell: copy(source.cell),
    positions: copy(source.positions),
    scaled: copy(source.scaled),
    symbols: source.symbols,
    i: Array.from(pairs.i),
    j: Array.from(pairs.j),
    S: Array.from(pairs.S),
    d: Array.from(pairs.d),
  };
}

// Test-only: the source is built, then the caller's structure and periodic arrays are changed. The rows must
// still be those of the cell built before the change (compare with neighborSnapshot on the unchanged input).
export function neighborSnapshotAfterMutation(
  structure: Structure,
  periodic: [boolean, boolean, boolean],
  cutoff: number,
) {
  const flags: [boolean, boolean, boolean] = [...periodic];
  const source = neighborSource(structure, flags);
  structure.atoms[0].fractional[0] += 0.3;
  structure.lattice[0][0] *= 2;
  structure.atoms.reverse();
  flags[0] = !flags[0];
  return neighborRows(source, cutoff);
}

// Test-only: one value of each kind the page runner must reject or pass (tests/ts_bundle.py).
export function runnerValue(kind: string): unknown {
  switch (kind) {
    case "undefined":
      return undefined;
    case "nan":
      return { fractional: [0, Number.NaN, 0] };
    case "typed":
      return new Float64Array([1, 2]);
    case "null":
      return { ref: null, list: [null, 1] };
    default:
      throw new Error(`unknown runner value ${kind}`);
  }
}

// Bond, polyhedron and selection helpers for tests/test_ts_bonds.py. A Map and a list of Sites do not survive JSON,
// so each helper takes plain rows (sites as they are, the neighbor graph as [index, neighbors] rows) and returns
// plain rows. A point is named by its pointKey.
export type GraphRows = [number, Neighbor[]][];
export type BondRow = [string, string, number];

const graphOf = (rows: GraphRows): NeighborGraph => new Map(rows);
const byIndexOf = (sites: Site[]): Map<number, Site> => new Map(sites.map((site) => [site.index, site]));

export function neighborGraphRows(
  structure: Structure,
  periodic: [boolean, boolean, boolean],
  cutoff: number,
): GraphRows {
  return [...buildNeighborGraph(neighborSource(structure, periodic), cutoff).entries()];
}

export function findBondRows(
  shown: Site[],
  base: Site[],
  graph: GraphRows,
  rules: BondRule[],
  cell: Cell,
  strict: boolean,
): BondRow[] {
  return findBonds(shown, byIndexOf(base), graphOf(graph), rules, cell, strict).map((spec) => [
    pointKey(spec.a),
    pointKey(spec.b),
    rules.indexOf(spec.rule),
  ]);
}

export function closingBondRows(
  shown: Site[],
  base: Site[],
  graph: GraphRows,
  rules: BondRule[],
  cell: Cell,
): BondRow[] {
  return closingBonds(shown, byIndexOf(base), graphOf(graph), rules, cell).map((spec) => [
    pointKey(spec.a),
    pointKey(spec.b),
    rules.indexOf(spec.rule),
  ]);
}

// Indices (into the bond rules) of the rules with complete: polyhedra.
export function completionRuleIndices(bondRules: BondRule[]): number[] {
  return completionRules(bondRules).map((rule) => bondRules.indexOf(rule));
}

// Completion of one ligand: [partner key, index of the bond rule] per completion.
export function completionRows(
  bondRules: BondRule[],
  ligand: Site,
  base: Site[],
  graph: GraphRows,
  cell: Cell,
): [string, number][] {
  return completeLigand(ligand, byIndexOf(base), graphOf(graph), completionRules(bondRules), bondRules, cell).map(
    (done) => [pointKey(done.partner), bondRules.indexOf(done.rule)],
  );
}

// Polyhedra for the given centers: the center key, ligand keys and positions in order, the name and the faces.
export function findPolyhedraRows(
  centers: Site[],
  base: Site[],
  graph: GraphRows,
  rules: PolyhedronRule[],
  cell: Cell,
) {
  return findPolyhedra(centers, byIndexOf(base), graphOf(graph), rules, cell).map((spec) => ({
    center: pointKey(spec.center),
    ligands: spec.ligands.map(pointKey),
    ligandPositions: spec.ligands.map((ligand) => ligand.position),
    name: spec.name,
    faces: spec.faces,
  }));
}

export function applySelectionKeys(
  shown: Site[],
  select: SelectConfig,
  base: Site[],
  graph: GraphRows,
  rules: PolyhedronRule[],
  cell: Cell,
  periodic: [boolean, boolean, boolean],
): string[] {
  return applySelection(shown, select, byIndexOf(base), graphOf(graph), rules, cell, periodic).map(pointKey);
}

// The center a ref names and its polyhedron ligands (keys).
export function polyhedronShellKeys(
  ref: number | string,
  base: Site[],
  graph: GraphRows,
  rules: PolyhedronRule[],
  cell: Cell,
  periodic: [boolean, boolean, boolean],
): [string, string[]] {
  const [center, ligands] = polyhedronShell(ref, byIndexOf(base), graphOf(graph), rules, cell, periodic);
  return [pointKey(center), ligands.map(pointKey)];
}

export function resolveCenterKey(
  ref: number | string,
  base: Site[],
  cell: Cell,
  periodic: [boolean, boolean, boolean],
): string {
  return pointKey(resolveCenter(ref, byIndexOf(base), cell, periodic));
}

// parseSiteRef with its null shift written as [] (the runner refuses a null result).
export function parseSiteRefRows(ref: number | string): [number, number[]] {
  const [index, shift] = parseSiteRef(ref);
  return [index, shift ?? []];
}

// Test-only: JSON has no null for the runner to pass (it rejects one), so "nothing moves" and "no score" are outcomes.
export function snapOutcome(
  fractional: Vec3,
  position: Vec3,
  cell: Cell,
  eps: number,
  periodic: [boolean, boolean, boolean],
) {
  const moved = snap(fractional, position, cell, eps, periodic);
  return moved === null ? { moved: false } : { moved: true, fractional: moved.fractional, position: moved.position };
}

export function nameMatchesOutcome(name: string, site: Site) {
  return { matched: nameMatches(name, site) };
}

// Test-only: the site stages in compile_structure's order (snap, wrap, display box, limits) on a structure text. `cells`
// is the config's cells table as JSON gives it: its defaults and the `limits` alias are read here, as config does.
export function siteStages(text: string, fileName: string, cells: Record<string, unknown>, labelText: string | null) {
  const { structure } = readStructure(text, { fileName });
  const periodic = resolvedPeriodic({ periodic: (cells.periodic ?? null) as boolean[] | null }, structure.pbc);
  const eps = (cells.eps ?? 1e-4) as number;
  const box = (cells.box ?? {}) as BoxRanges;
  const limits = (cells.limits ?? cells.cartesian_limits ?? null) as LimitRanges | null;
  const labels = labelText === null ? {} : loadLabelFile("labels.json", labelText);
  const source = neighborSource(structure, periodic);
  const cell = source.cell;
  const built = applyLabels(buildSites(structure, source), labels);
  const snapped = snapSites(built, cell, eps, periodic);
  const wrapped = wrapSites(snapped, cell, periodic);
  const boxed = baseBox(wrapped, cell, box, periodic, eps);
  return { built, snapped, wrapped, boxed, selected: selectSites(boxed, limits) };
}

// Test-only (pipeline): a structure and a config, read as the page reads them, compiled to a scene. `sidecars` holds the
// files the config names (name -> text). The scene is what compileScene returns; `warnings` are what the stages raised.
export function compileFixture(
  structureName: string,
  structureText: string,
  configName: string,
  configText: string,
  sidecars: Record<string, string>,
): { scene: unknown; warnings: string[] } {
  const config = loadSceneConfig(configName, configText);
  const { structure } = readStructure(structureText, { fileName: structureName, configTypes: config.types });
  const source = neighborSource(structure, resolvedPeriodic(config.cell, structure.pbc));
  const warnings: string[] = [];
  const scene = compileScene(structure, source, config, new MapFileSource(sidecars), warnings);
  return { scene, warnings };
}

// Test-only (type-resolution): the card's type resolution for a structure with a dropped config. A config's map is strict,
// so its error is the card's message: the call throws it, and returns null when the types resolve.
export function resolveConfigTypes(structureName: string, structureText: string, types: Record<string, string>): null {
  resolveTypes(
    { readStructure: readStructureOf },
    structureText,
    structureName,
    { config: types, page: undefined },
    true,
  );
  return null;
}

// Test-only (default rules): the bond rules a structure gets with no config, derived as the page derives them: from the
// periodic flags of the default config (`defaultsText`, configs/default.json). Returns the elements of the
// atoms, the rules, the rules as configToData writes them (after parseSceneConfig, so they are validated), and the
// default config with these bonds in place of its own, as the JSON text Export writes.
export function defaultRulesFixture(structureName: string, structureText: string, defaultsText: string) {
  const { structure } = readStructure(structureText, { fileName: structureName });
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

// The warnings findPolyhedra pushes (a center whose ligands have no hull), for tests/test_ts_bonds.py.
export function findPolyhedraWarnings(
  centers: Site[],
  base: Site[],
  graph: GraphRows,
  rules: PolyhedronRule[],
  cell: Cell,
): string[] {
  const warnings: string[] = [];
  findPolyhedra(centers, byIndexOf(base), graphOf(graph), rules, cell, warnings);
  return warnings;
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
// The clusters of a structure text as plain rows, for tests/test_ts_clusters.py: the display-box sites (siteStages),
// the neighbor graph (cutoff: the largest rule max_distance, or 0) and findClusters, with the warnings it gives. `cells`
// is the cells table as JSON gives it (periodic, eps, box). Each cluster: member point keys in order,
// centroid, centroidFractional, faces, name, and the index of its rule.
export function clusterRows(text: string, fileName: string, cells: Record<string, unknown>, rules: ClusterRule[]) {
  const { structure } = readStructure(text, { fileName });
  const periodic = resolvedPeriodic({ periodic: (cells.periodic ?? null) as boolean[] | null }, structure.pbc);
  const eps = (cells.eps ?? 1e-4) as number;
  const box = (cells.box ?? {}) as BoxRanges;
  const source = neighborSource(structure, periodic);
  const stages = siteStages(text, fileName, cells, null);
  const cutoff = Math.max(0, ...rules.map((rule) => rule.max_distance));
  const graph = buildNeighborGraph(source, cutoff);
  const byIndex = new Map(stages.snapped.map((site) => [site.index, site]));
  const warnings: string[] = [];
  const found = findClusters(stages.boxed, byIndex, graph, rules, source.cell, box, periodic, eps, warnings);
  const clusters = found.map((spec) => ({
    members: spec.members.map((site) => pointKey(site)),
    centroid: spec.centroid,
    centroidFractional: spec.centroidFractional,
    faces: spec.faces,
    name: spec.name,
    rule: rules.indexOf(spec.rule),
  }));
  return { clusters, warnings };
}

// Test-only (elements): the symbols the label rule knows, in atomic-number order (ASE's chemical_symbols).
export const chemicalSymbols = (): string[] => [...CHEMICAL_SYMBOLS];

// --- stage 6 edits ---
// Test-only (config-edit, pair-distances): the style panel's edits and its structure facts, for tests/test_ts_config_edit.py
// and tests/test_ts_pair_distances.py. The concept files' exports are re-exported here, and the rows below are plain data.
import * as bondEdits from "../src/compile/config-edit-bonds";
import * as cellEdits from "../src/compile/config-edit-cell";
import * as clusterEdits from "../src/compile/config-edit-clusters";
import * as elementEdits from "../src/compile/config-edit-elements";
import * as elementStyleEdits from "../src/compile/config-edit-element-styles";
import * as labelEdits from "../src/compile/config-edit-labels";
import * as motionEdits from "../src/compile/config-edit-motion";
import * as polyhedronEdits from "../src/compile/config-edit-polyhedra";
import { pairDistances, presentNames } from "../src/compile/pair-distances";

export * from "../src/compile/config-edit-bonds";
export * from "../src/compile/config-edit-cell";
export * from "../src/compile/config-edit-clusters";
export * from "../src/compile/config-edit-elements";
export * from "../src/compile/config-edit-element-styles";
export * from "../src/compile/config-edit-labels";
export * from "../src/compile/config-edit-motion";
export * from "../src/compile/config-edit-polyhedra";
export * from "../src/compile/pair-distances";

type Edit = (config: SceneConfig, ...args: unknown[]) => SceneConfig;

// The concept files whose exports are edits, searched in turn for an edit's name.
const EDIT_MODULES: Record<string, unknown>[] = [
  bondEdits,
  cellEdits,
  clusterEdits,
  elementEdits,
  elementStyleEdits,
  labelEdits,
  motionEdits,
  polyhedronEdits,
];

// One edit of a config, by its export's name in its concept file. An unknown name is a bug in the test, not a config error.
function applyEdit(config: SceneConfig, name: string, args: unknown[]): SceneConfig {
  const module = EDIT_MODULES.find((candidate) => Object.hasOwn(candidate, name));
  if (module === undefined) throw new Error(`no config edit named ${name}`);
  const edit = module[name] as Edit;
  return edit(config, ...args);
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

// Test-only (pair-distances): the distances of each element pair of a structure text, on the unit cell with these periodic
// flags, up to the cutoff. A Map does not survive JSON, so it comes back as an object.
export function pairDistanceRows(
  text: string,
  fileName: string,
  cutoff: number,
  periodic: [boolean, boolean, boolean],
): Record<string, number[]> {
  return pairDistanceRead(text, fileName, cutoff, periodic).distances;
}

// Test-only (pair-distances): the same read with its partial flag, for the budget tests.
export function pairDistanceRead(
  text: string,
  fileName: string,
  cutoff: number,
  periodic: [boolean, boolean, boolean],
): { distances: Record<string, number[]>; partial: boolean } {
  const { structure } = readStructure(text, { fileName });
  const read = pairDistances(neighborSource(structure, periodic), cutoff);
  return { distances: Object.fromEntries(read.distances), partial: read.partial };
}

// Test-only (pair-distances): the labels and elements of a structure text (presentNames).
export function presentNamesOf(text: string, fileName: string): string[] {
  return presentNames(readStructure(text, { fileName }).structure);
}

// --- end stage 6 edits ---

// Test-only (detection): the bond rules detection makes of a structure with these options (tolerance, metalPairs), on the
// unit cell of the defaults. The rules are parsed, as the page holds them.
export function detectedRulesFixture(
  structureName: string,
  structureText: string,
  defaultsText: string,
  tolerance: number,
  metalPairs: boolean,
) {
  const { structure } = readStructure(structureText, { fileName: structureName });
  const defaults = loadSceneConfig("default.json", defaultsText);
  const source = neighborSource(structure, resolvedPeriodic(defaults.cell, structure.pbc));
  return defaultBondRules(structure, source, { tolerance, metalPairs });
}

// Test-only (default config): the cell a structure opened alone gets (compiler/entry.ts defaultConfig): its
// periodic flags, how many bonds it derives, and the config's file form (`data`) for the edit tests.

// Test-only (default-shapes): the default polyhedron rules of a structure text, on its unit cell (defaultConfig's cell).
export function defaultPolyhedraFixture(structureName: string, structureText: string) {
  const { structure } = readStructure(structureText, { fileName: structureName });
  const periodic = [structure.pbc[0], structure.pbc[1], structure.pbc[2]] as [boolean, boolean, boolean];
  return defaultPolyhedronRules(structure, neighborSource(structure, periodic));
}

// Test-only (default rings): the ring rules detection makes of a structure text, on its unit cell (defaultConfig's cell).
export function defaultRingsFixture(structureName: string, structureText: string) {
  const { structure } = readStructure(structureText, { fileName: structureName });
  const periodic = [structure.pbc[0], structure.pbc[1], structure.pbc[2]] as [boolean, boolean, boolean];
  return defaultRingRules(structure, neighborSource(structure, periodic));
}

// Test-only (large inputs): the default bonds, polyhedra and rings of a structure text, as counts with the time each
// stage took, so a large structure comes back small.
export function detectDefaultsTimed(structureName: string, structureText: string) {
  const { structure } = readStructure(structureText, { fileName: structureName });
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

// Test-only (automatic rings): a structure opened alone, its automatic rings cleared or re-detected. Returns the ring rules
// after the edit (`rings`, by name), and the file form after a second re-detect (`again`).
export function automaticRingsFixture(structureName: string, structureText: string, action: "clear" | "redetect") {
  const { structure } = readStructure(structureText, { fileName: structureName });
  const config = defaultConfig(structureName, structure, VESTA);
  const periodic = [structure.pbc[0], structure.pbc[1], structure.pbc[2]] as [boolean, boolean, boolean];
  const detected = detectShapes(structure, neighborSource(structure, periodic), config);
  const owned = config.clusters.map(clusterEdits.ringKeyOf).filter((key) => key !== "");
  const edit = (current: SceneConfig) =>
    action === "clear"
      ? clusterEdits.clearAutomaticRings(current, owned)
      : clusterEdits.replaceAutomaticRings(current, owned, detected.rings);
  const once = edit(config);
  const again = edit(once);
  return { rings: once.clusters.map((rule) => rule.name), data: configToData(once), again: configToData(again) };
}

// Test-only (automatic rings): a structure opened alone with a ring of the user's added, then its automatic rings re-detected
// and cleared. Returns the ring names after each edit: the user's ring survives both.
export function userRingFixture(structureName: string, structureText: string) {
  const { structure } = readStructure(structureText, { fileName: structureName });
  const config = defaultConfig(structureName, structure, VESTA);
  const periodic = [structure.pbc[0], structure.pbc[1], structure.pbc[2]] as [boolean, boolean, boolean];
  const detected = detectShapes(structure, neighborSource(structure, periodic), config);
  const [user] = parseSceneConfig({
    clusters: [
      { kind: "ring", atoms: ["C"], min_distance: 1.2, max_distance: 1.6, min_size: 6, max_size: 6, name: "mine" },
    ],
  }).clusters;
  const withUser = { ...config, clusters: [...config.clusters, user] };
  const owned = config.clusters.map(clusterEdits.ringKeyOf).filter((key) => key !== "");
  const names = (current: SceneConfig) => current.clusters.map((rule) => rule.name);
  return {
    before: names(withUser),
    redetected: names(clusterEdits.replaceAutomaticRings(withUser, owned, detected.rings)),
    cleared: names(clusterEdits.clearAutomaticRings(withUser, owned)),
  };
}

// Test-only (center atoms): a structure opened alone, its automatic polyhedra cleared or re-detected. Returns each element's
// visibility after the edit (`visible`), the config's file form (`data`), and the file form after a second re-detect (`again`).
export function automaticCentersFixture(structureName: string, structureText: string, action: "clear" | "redetect") {
  const { structure } = readStructure(structureText, { fileName: structureName });
  const config = defaultConfig(structureName, structure, VESTA);
  const periodic = [structure.pbc[0], structure.pbc[1], structure.pbc[2]] as [boolean, boolean, boolean];
  const detected = detectShapes(structure, neighborSource(structure, periodic), config);
  const owned = config.polyhedra.map((rule) => rule.center);
  const edit = (current: SceneConfig) =>
    action === "clear"
      ? polyhedronEdits.clearAutomaticPolyhedra(current, owned)
      : polyhedronEdits.replaceAutomaticPolyhedra(current, owned, detected.polyhedra, detected.emitted);
  const once = edit(config);
  const again = edit(once);
  return {
    visible: Object.fromEntries(Object.entries(once.elements).map(([element, style]) => [element, style.visible])),
    data: configToData(once),
    again: configToData(again),
  };
}

// Test-only (Re-detect): a structure opened alone, with each center element in `colors` given that color (its element
// style), then its automatic polyhedra Re-detected. Detection writes no color, so a polyhedron is drawn in its center's
// color before and after. Returns the colors the compiled polyhedra are drawn in before and after (by name), and the
// config's file form (`data`) after.
export function redetectedPolyhedraFixture(
  structureName: string,
  structureText: string,
  colors: Record<string, Color>,
) {
  const { structure } = readStructure(structureText, { fileName: structureName });
  const config = defaultConfig(structureName, structure, "auto");
  const elements = { ...config.elements };
  for (const [element, color] of Object.entries(colors)) elements[element] = { ...elements[element], color };
  const styled = { ...config, elements };
  const periodic = [structure.pbc[0], structure.pbc[1], structure.pbc[2]] as [boolean, boolean, boolean];
  const source = neighborSource(structure, periodic);
  const detected = detectShapes(structure, source, styled);
  const owned = config.polyhedra.map((rule) => rule.center);
  const redetected = polyhedronEdits.replaceAutomaticPolyhedra(styled, owned, detected.polyhedra, detected.emitted);
  const drawn = (current: SceneConfig) => shapeColorsOf(compileStructure(structure, source, current));
  return { before: drawn(styled), after: drawn(redetected), data: configToData(redetected) };
}

// The color each compiled polyhedron (and cluster) is drawn in, by name.
function shapeColorsOf(scene: Scene): Record<string, Color> {
  return Object.fromEntries(
    scene.primitives.polyhedra.map((shape) => [shape.name, scene.materials[shape.material_id].base_color]),
  );
}

// Test-only (Re-detect): a structure opened alone, its automatic polyhedra and rings Re-detected as the Shapes panel does
// (redetectShapes, with the detection of the unit cell). Returns the automatic centers and ring patterns after the edit
// (`centers`, `patterns`) and the config's file form (`data`).
export function redetectShapesFixture(structureName: string, structureText: string) {
  const { structure } = readStructure(structureText, { fileName: structureName });
  const config = defaultConfig(structureName, structure, VESTA);
  const periodic = [structure.pbc[0], structure.pbc[1], structure.pbc[2]] as [boolean, boolean, boolean];
  const detected = detectShapes(structure, neighborSource(structure, periodic), config);
  const automatic = new Set(config.polyhedra.map((rule) => rule.center));
  const automaticRings = new Set(config.clusters.map(clusterEdits.ringKeyOf).filter((key) => key !== ""));
  const next = redetectShapes(config, automatic, automaticRings, new Map(), detected);
  return { centers: [...automatic], patterns: [...automaticRings], data: configToData(next) };
}

export function defaultConfigFixture(structureName: string, structureText: string) {
  const { structure } = readStructure(structureText, { fileName: structureName });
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

// Test-only (color schemes): a structure opened alone with the page's choice `choice`, then the steps. A step changes the
// config as the panel does (`scheme`: the Atoms scheme row; `bondScheme`: the Bonds one; `element`: an element's color;
// `label`: a label's own color; `shape`: the first polyhedron's or ring's own color; `reset`: Reset colors to scheme).
// After the start and after each step it returns the scheme table, the colors the compile draws (each atom label's, each
// shape's by name, each bond's halves), and the file form of the config.
interface ColorStep {
  scheme?: string;
  bondScheme?: "atoms" | "gray" | "white";
  element?: [string, Color];
  label?: [string, Color];
  shape?: Color;
  reset?: boolean;
}

export function colorFixture(
  structureName: string,
  structureText: string,
  choice: ColorSchemeChoice,
  steps: ColorStep[],
) {
  const { structure } = readStructure(structureText, { fileName: structureName });
  let config = defaultConfig(structureName, structure, choice);
  const source = neighborSource(structure, resolvedPeriodic(config.cell, structure.pbc));
  const look = (current: SceneConfig) => {
    const scene = compileStructure(structure, source, current);
    const colorOf = (id: string) => scene.materials[id].base_color;
    const pointLabel = new Map(scene.points.map((point) => [point.id, point.label]));
    return {
      scheme: current.scheme,
      atoms: Object.fromEntries(scene.primitives.atoms.map((atom) => [atom.label, colorOf(atom.material_id)])),
      shapes: shapeColorsOf(scene),
      bonds: scene.primitives.bonds.map((bond) => ({
        pair: [pointLabel.get(bond.a_point_id), pointLabel.get(bond.b_point_id)],
        a: colorOf(bond.material_id),
        b: bond.b_material_id === null ? null : colorOf(bond.b_material_id),
      })),
      data: configToData(current),
    };
  };
  const looks = [look(config)];
  for (const step of steps) {
    if (step.scheme !== undefined) config = schemeEdits.setSchemeAtoms(config, step.scheme);
    if (step.bondScheme !== undefined) config = schemeEdits.setSchemeBonds(config, step.bondScheme);
    if (step.element !== undefined) config = elementStyleEdits.setElementStyleColor(config, ...step.element);
    if (step.label !== undefined) config = elementEdits.setElementColor(config, ...step.label);
    if (step.shape !== undefined) {
      config =
        config.polyhedra.length > 0
          ? polyhedronEdits.setPolyhedronColor(config, 0, step.shape)
          : clusterEdits.setClusterColor(config, 0, step.shape);
    }
    if (step.reset === true) config = schemeEdits.clearColors(config);
    looks.push(look(config));
  }
  return looks;
}

// Test-only (color schemes): the options the dropdown lists, and the default choice.
export function colorSchemesFixture() {
  return { options: COLOR_SCHEME_OPTIONS.map((option) => ({ ...option })), default: DEFAULT_COLOR_SCHEME_CHOICE };
}

// Test-only (color schemes): the choice a stored value gives (ui/color-scheme.ts), null being nothing stored.
export function storedChoiceFixture(raw: string | null) {
  return storedChoice(raw);
}

// Test-only (color schemes): each element's color under a scheme, for the symbols asked (an element the scheme lacks is
// left out).
export function schemeColorsFixture(scheme: ColorScheme, symbols: string[]) {
  const table = elementTableOf(scheme);
  return Object.fromEntries(
    symbols.filter((symbol) => Object.hasOwn(table, symbol)).map((symbol) => [symbol, table[symbol].color]),
  );
}

// Test-only: readStructure with the ids as plain numbers (the bundle's runner takes plain values only).
export function readStructure(text: string, options: ReadStructureOptions) {
  const read = readStructureOf(text, options);
  return { ...read, ids: read.ids === null ? null : Array.from(read.ids) };
}

// Test-only (the reader contract): a structure file's bytes as the page reads them. fileText gunzips by the magic bytes
// (never by the name), then readStructure reads the text. `base64` is the file's raw bytes.
export async function readStructureFromBase64(base64: string, options: ReadStructureOptions) {
  const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
  return readStructure(await fileText(bytes), options);
}

// ---- trajectory reader ----
import { createScanner as refScanner } from "../src/scan/driver";
import { frameText as refFrameText } from "../src/scan/frame-text";
import type { FrameRef as RefRef } from "../src/scan/types";
import { readerNamed as refReaderNamed } from "../src/structure/readers";
import { Coordinator as RefCoordinator, type TrajectoryFrame as RefFrame } from "../src/trajectory/coordinator";
import type { Batch as RefBatch } from "../src/trajectory/frame-source";
import { decodeBatch as refDecodeBatch, frameTextIn as refFrameTextIn } from "../src/trajectory/text-batch";
import { errorText as refErrorText } from "../src/errors";
import { boxOf as refBoxOf } from "../src/structure/made-up-box";
import { readStructure as refReadStructure } from "../src/structure/fastatoms";
import { readFrameExact } from "../src/trajectory/text-batch";
import type { Structure as RefStructure } from "../src/structure/structure";

// Test-only (the reference read): a whole text read in one piece, the way the page's pipeline reads it, but synchronously:
// the scanner over the bytes, the batch reader in batches of `perBatch` frames, and the coordinator. Every other read is
// held to it. A framing or read error is thrown with its message, naming the frame.
export function readTrajectoryFrames(
  text: string,
  options: ReadStructureOptions,
  perBatch = 64,
  periodicOf: (pbc: readonly boolean[]) => readonly boolean[] = (pbc) => pbc,
): { structure: RefStructure; frames: RefFrame[]; note: string | null } {
  const name = options.fileName;
  const bytes = new TextEncoder().encode(text);
  const scanner = refScanner(name);
  const refs: RefRef[] = scanner.push(bytes, true);
  const end = scanner.end;
  if (end === null) throw new Error(`${name}: the scanner gave no end`);
  const reader = refReaderNamed(scanner.cursor.row ?? "extxyz");
  const head = refs[0];
  const headerBytes = (ref: RefRef) => (ref.header === null ? null : bytes.subarray(ref.header.start, ref.header.end));
  const first = readFrameExact(
    refFrameText(bytes.subarray(head.start, head.end), head, headerBytes(head)),
    head.number,
    options,
  );
  const coordinator = new RefCoordinator(name, first, periodicOf(first.pbc));
  // The later frames are read in frame 1's cell, made up when frame 1 has none (as structure-load.ts gives it).
  const batchOptions = { ...options, box: refBoxOf(first) };
  const frames: RefFrame[] = [];
  for (let at = 0; at < refs.length; at += perBatch) {
    const group = refs.slice(at, at + perBatch);
    const external = group.find((ref) => ref.header !== null && ref.header.start !== ref.start)?.header ?? null;
    const payload = bytes.slice(group[0].start, group[group.length - 1].end);
    const batch: RefBatch = {
      firstFrame: group[0].number,
      refs: group,
      frames: { bytes: payload, from: group[0].start },
      header: external === null ? null : { bytes: bytes.slice(external.start, external.end), start: external.start },
    };
    const accepted = coordinator.accept(decodeOrNamed(batch, payload, batchOptions, reader.name));
    if ("refused" in accepted) {
      const ref = group[accepted.refused.number - group[0].number];
      const later = readFrameExact(refFrameTextIn(batch, ref, payload, group[0].start), ref.number, options);
      throw coordinator.differenceOf(accepted.refused, later);
    }
    frames.push(...accepted.frames);
  }
  const note = end.droppedTail
    ? `${name}: the last frame is cut short and was dropped; ${refCount(end.frames)} kept`
    : null;
  return { structure: first, frames, note };
}

// The batch's frames, or the first frame that the reader refuses on its own, named as the read names it.
function decodeOrNamed(batch: RefBatch, payload: Uint8Array, options: ReadStructureOptions, row: string) {
  const reader = refReaderNamed(row);
  try {
    return refDecodeBatch(batch, payload, options, reader);
  } catch (error) {
    for (const ref of batch.refs) {
      try {
        refReadStructure(refFrameTextIn(batch, ref, payload, batch.frames.from), options);
      } catch (alone) {
        throw new Error(`${options.fileName}: frame ${ref.number}: ${refErrorText(alone)}`);
      }
    }
    throw error;
  }
}

function refCount(count: number): string {
  return count === 1 ? "1 frame" : `${count} frames`;
}

// Test-only (the trajectory reader): the reference read as plain arrays.
export const readTrajectoryPlain = (text: string, options: ReadStructureOptions) => {
  const trajectory = readTrajectoryFrames(text, options);
  return {
    ...trajectory,
    frames: trajectory.frames.map((frame) => ({ ...frame, fractional: Array.from(frame.fractional) })),
  };
};
// ---- end trajectory reader ----

// ---- motion positions ----
import { COORDS } from "../src/geom/axes";
import {
  type MotionPoint,
  type Playhead,
  playheadInto,
  pointPositions,
  shareOf,
  timeAtShare,
} from "../src/compile/motion";
import type { TrajectoryFrame } from "../src/trajectory/coordinator";

export { shareOf, timeAtShare };
export function playhead(t: number, frameCount: number): Playhead {
  const head: Playhead = { k: 0, alpha: 0 };
  playheadInto(head, t, frameCount);
  return head;
}

// Test-only (motion positions): JSON cannot carry NaN or Infinity, so a test passes those times as the strings "NaN" and
// "Infinity"; every other time is a number.
function timeOf(time: number | string): number {
  return typeof time === "string" ? Number(time) : time;
}

// Test-only (motion positions): frames and points from plain arrays, the positions at time t as a plain array.
export function motionPositionsForTest(
  points: MotionPoint[],
  frames: { lattice: number[][]; fractional: number[] }[],
  time: number | string,
): number[] {
  const built = frames.map(
    (frame): TrajectoryFrame => ({
      lattice: [frame.lattice[0] as Vec3, frame.lattice[1] as Vec3, frame.lattice[2] as Vec3],
      fractional: Float64Array.from(frame.fractional),
      timestep: null,
    }),
  );
  const out = new Float32Array(points.length * COORDS);
  pointPositions(points, built, timeOf(time), out);
  return Array.from(out);
}

// ---- end motion positions ----

// ---- page frames (motion.md §11.7 step 2) ----
import { type PageFrame, pageBase, pageFrame } from "../src/trajectory/store";

// Test-only (page frames, precision): one atom of a cubic cell (10 Å) stepping from `first` to `second` (its unwrapped
// fractions), read from the page's frames: the Cartesian displacement (Å) pointPositions gives the point `fraction` between
// the two frames.
export function pageStepForTest(lattice: number[][], fraction: number[], first: number[], second: number[]): number[] {
  const built: TrajectoryFrame[] = [first, second].map((frame) => ({
    lattice: [lattice[0] as Vec3, lattice[1] as Vec3, lattice[2] as Vec3],
    fractional: Float64Array.from(frame),
    timestep: null,
  }));
  const base = pageBase(built[0]);
  const page = built.map((frame) => pageFrame(frame, base));
  const points = [{ atom: 0, fractional: fraction as Vec3 }];
  const onFirst = new Float32Array(COORDS);
  const onSecond = new Float32Array(COORDS);
  pointPositions(points, page, 0, onFirst);
  pointPositions(points, page, 1, onSecond);
  return Array.from(onSecond, (value, axis) => value - onFirst[axis]);
}

// Test-only (page frames): one trajectory on the page's path and on the reference path. The page's frames are the motion
// worker's batches as the page gets them (Float32, from the page's read); the reference is readTrajectoryFrames's
// Float64 frames. At every frame and at the midpoints between frames, pointPositions gives each atom's Cartesian position on
// both paths. Returns the largest difference of those positions (Å), the number of values where the page's fraction is not
// the Float32 rounding of the reference's (0 when the page stores exactly that), the largest fraction magnitude (cells), and
// the page's and the reference's fractional coordinates as plain arrays.
export async function pageFramePrecisionForTest(text: string, options: ReadStructureOptions) {
  const reference = readTrajectoryFrames(text, options);
  const pageFrames: PageFrame[] = [];
  pageFrames.push(...(await pageFramesOf(text, options)));
  const points = reference.structure.atoms.map((atom, index) => ({ atom: index, fractional: atom.fractional as Vec3 }));
  const onReference = new Float32Array(points.length * COORDS);
  const onPage = new Float32Array(points.length * COORDS);
  let maxDifference = 0;
  for (let half = 0; half <= 2 * (reference.frames.length - 1); half++) {
    pointPositions(points, reference.frames, half / 2, onReference);
    pointPositions(points, pageFrames, half / 2, onPage);
    for (let k = 0; k < onPage.length; k++)
      maxDifference = Math.max(maxDifference, Math.abs(onPage[k] - onReference[k]));
  }
  const base = pageBase(reference.frames[0]);
  let roundingMismatches = 0;
  let maxFraction = 0;
  pageFrames.forEach((frame, n) => {
    frame.fractional.forEach((value, k) => {
      const exact = reference.frames[n].fractional[k] - base[k];
      if (value !== Math.fround(exact)) roundingMismatches += 1;
      maxFraction = Math.max(maxFraction, Math.abs(value + base[k]));
    });
  });
  return {
    frames: pageFrames.length,
    maxDifference,
    roundingMismatches,
    maxFraction,
    pageFractional: pageFrames.map((frame) => Array.from(frame.fractional, (value, k) => value + base[k])),
    referenceFractional: reference.frames.map((frame) => Array.from(frame.fractional)),
  };
}
// ---- end page frames ----

// ---- connectivity ----
import {
  type ConnectivityOptions,
  type FloorDistance,
  type Interval,
  bondRuns,
  type FormDistance,
} from "../src/compile/connectivity";
import { PairTrace } from "../src/compile/pair-trace";
import { type CandidatePairs, type PairKey, pairKey } from "../src/compile/pairs";

// Test-only (connectivity): the pair trace of frames of candidate pairs, added in order.
function traceOf(frames: readonly CandidatePairs[]): PairTrace {
  const trace = new PairTrace();
  for (const pairs of frames) trace.addFrame(pairs);
  return trace;
}

// Test-only (connectivity): each bond's intervals, keyed by pairKey, in frame order.
function bondIntervals(
  trace: PairTrace,
  formDistance: FormDistance,
  floorDistance: FloorDistance,
  options: ConnectivityOptions,
): Map<PairKey, Interval[]> {
  const intervals = new Map<PairKey, Interval[]>();
  for (const bond of bondRuns(trace, formDistance, floorDistance, options)) {
    intervals.set(pairKey(bond.pair.i, bond.pair.j, bond.pair.shift), bond.runs);
  }
  return intervals;
}

// Test-only (connectivity): frames from plain arrays (typed arrays do not survive JSON). formTable gives r_on by the atom
// pair "i,j" with i < j; a pair it does not name is ignored. Returns each bond's intervals, keyed by pairKey.
export function bondIntervalsForTest(
  frames: { i: number[]; j: number[]; shift: number[]; distance: number[] }[],
  formTable: Record<string, number>,
  options: ConnectivityOptions,
): Record<PairKey, Interval[]> {
  const candidates = frames.map(
    (frame): CandidatePairs => ({
      i: Int32Array.from(frame.i),
      j: Int32Array.from(frame.j),
      shift: Int32Array.from(frame.shift),
      distance: Float64Array.from(frame.distance),
    }),
  );
  const formDistance = (i: number, j: number) => formTable[`${Math.min(i, j)},${Math.max(i, j)}`] ?? null;
  return Object.fromEntries(bondIntervals(traceOf(candidates), formDistance, () => 0, options));
}
// ---- end connectivity ----

// ---- hull cache ----
import { HullCache, facesStillValid } from "../src/compile/hull-cache";
import type { Triangle } from "../src/compile/hull";
export { facesStillValid };

// One polyhedron of one frame: its id (one per center and ligand set) and its points, in the order the faces index them.
interface CachedPolyhedron {
  key: number;
  points: Vec3[];
}

// Runs one cache over scripted frames: each frame asks for its polyhedra in order, then sweeps. Returns, per frame, the
// faces of each polyhedron and how its calls were built, invalidated and reused.
export function traceHullCache(
  frames: CachedPolyhedron[][],
): { faces: Triangle[][]; built: number; invalidated: number; reused: number }[] {
  const cache = new HullCache();
  return frames.map((polyhedra) => {
    const before = { ...cache.stats };
    const faces = polyhedra.map(({ key, points }) => cache.faces(key, points));
    cache.sweep();
    return {
      faces,
      built: cache.stats.built - before.built,
      invalidated: cache.stats.invalidated - before.invalidated,
      reused: cache.stats.reused - before.reused,
    };
  });
}
// ---- end hull cache ----

// ---- candidates ----
import { type BatchSearch, type BatchSpec, batchCandidates, type KindCutoff } from "../src/compile/candidates";
import type { Shift } from "../src/compile/sites";

// Test-only (candidates): frames from plain arrays (the JSON the tests send), with no timestep.
interface CandidateFrameJson {
  lattice: number[][];
  fractional: number[];
}

function candidateFrames(frames: CandidateFrameJson[]): TrajectoryFrame[] {
  return frames.map((frame) => ({
    lattice: [frame.lattice[0] as Vec3, frame.lattice[1] as Vec3, frame.lattice[2] as Vec3],
    fractional: Float64Array.from(frame.fractional),
    timestep: null,
  }));
}

// Test-only (candidates): the axes. A Cartesian vector, and a fractional coordinate triple, have this many entries.
const CAND_AXIS_COUNT = 3;
const CAND_AXES = Array.from({ length: CAND_AXIS_COUNT }, (_, axis) => axis);
// The brute search reaches this many cells either side of the wrapped cell; the reference this many either side of the
// nearest image. Both are wider than a cutoff plus skin in the tests' cells needs.
const CAND_REACH = 3;
const CAND_REFERENCE_REACH = 2;

// Test-only (candidates): every integer offset within reach on each axis.
function cellOffsets(reach: number): number[][] {
  const steps = Array.from({ length: 2 * reach + 1 }, (_, k) => k - reach);
  const out: number[][] = [];
  for (const x of steps) for (const y of steps) for (const z of steps) out.push([x, y, z]);
  return out;
}

// Test-only (candidates): the length of the Cartesian vector g times the lattice rows, g in fractional coordinates.
function candidateLength(g: readonly number[], lattice: readonly (readonly number[])[]): number {
  let squared = 0;
  for (const column of CAND_AXES) {
    let x = 0;
    for (const row of CAND_AXES) x += g[row] * lattice[row][column];
    squared += x * x;
  }
  return Math.sqrt(squared);
}

// Test-only (candidates): the brute-force batch search. Every pair within its kind pair's cutoff, with the images within
// CAND_REACH cells on the periodic axes only. Each unordered pair once, as the batch gives it: i of the smaller kind, and
// for equal kinds the lower atom first, an atom with its own image at the positive shift. Positions are the batch's
// Cartesian positions and cells its flat lattices, so the search reads them as fastatoms does.
function candidateBruteBatch(pbc: readonly boolean[]): BatchSearch {
  const offsets = cellOffsets(CAND_REACH).filter((offset) =>
    CAND_AXES.every((axis) => pbc[axis] || offset[axis] === 0),
  );
  return (input) => {
    const count = input.kinds.length;
    const frames = input.cells.length / (CAND_AXIS_COUNT * CAND_AXIS_COUNT);
    const i: number[] = [];
    const j: number[] = [];
    const S: number[] = [];
    const d: number[] = [];
    const frameOffsets: number[] = [0];
    for (let f = 0; f < frames; f++) {
      const cell = (row: number, column: number) => input.cells[9 * f + CAND_AXIS_COUNT * row + column];
      const at = (atom: number, axis: number) => input.positions[(f * count + atom) * CAND_AXIS_COUNT + axis];
      for (let a = 0; a < count; a++) {
        for (let b = 0; b < count; b++) {
          const ka = input.kinds[a];
          const kb = input.kinds[b];
          if (ka > kb || (ka === kb && a > b)) continue;
          const pair = input.pairs.find((entry) => entry.a === ka && entry.b === kb);
          if (pair === undefined) continue;
          for (const offset of offsets) {
            if (a === b && !positiveFirst(offset)) continue;
            const v = CAND_AXES.map(
              (axis) =>
                at(b, axis) - at(a, axis) + CAND_AXES.reduce((sum, row) => sum + offset[row] * cell(row, axis), 0),
            );
            const length = Math.hypot(v[0], v[1], v[2]);
            if (length > pair.cutoff) continue;
            i.push(a);
            j.push(b);
            S.push(...offset);
            d.push(length);
          }
        }
      }
      frameOffsets.push(i.length);
    }
    return {
      offsets: Uint32Array.from(frameOffsets),
      i: Int32Array.from(i),
      j: Int32Array.from(j),
      S: Int32Array.from(S),
      d: Float64Array.from(d),
      rebuilds: frames,
    };
  };
}

// Test-only (candidates): whether a shift's first non-zero axis is positive (the one of a self pair's two orders kept).
function positiveFirst(offset: readonly number[]): boolean {
  const first = offset.find((step) => step !== 0);
  return first !== undefined && first > 0;
}

// Test-only (candidates): (key, distance) entries, sorted by key so that two lists compare position by position.
interface CandidateEntry {
  key: string;
  distance: number;
}

function sortedEntries(entries: CandidateEntry[]): CandidateEntry[] {
  return entries.sort((x, y) => (x.key < y.key ? -1 : x.key > y.key ? 1 : 0));
}

function entriesOf(pairs: CandidatePairs): CandidateEntry[] {
  const out: CandidateEntry[] = [];
  for (let p = 0; p < pairs.i.length; p++) {
    const shift: Shift = [0, 0, 0];
    for (const axis of CAND_AXES) shift[axis] = pairs.shift[CAND_AXIS_COUNT * p + axis];
    out.push({ key: pairKey(pairs.i[p], pairs.j[p], shift), distance: pairs.distance[p] });
  }
  return sortedEntries(out);
}

// Test-only (candidates): the batched candidates over the frames, all in one batch, with the brute-force search. Every atom has
// one kind, so the one kind pair carries the cutoff.
export function candidatesForTest(
  frames: CandidateFrameJson[],
  cutoff: number,
  skin: number,
  pbc: [boolean, boolean, boolean],
): { frames: CandidateEntry[][]; fullSearches: number } {
  const built = candidateFrames(frames);
  const spec: BatchSpec = {
    kinds: new Int32Array(built[0].fractional.length / CAND_AXIS_COUNT),
    kept: null,
    pbc,
    pairs: [{ a: 0, b: 0, cutoff }],
    skin,
  };
  const run = batchCandidates(built, spec, candidateBruteBatch(pbc));
  return { frames: run.frames.map(entriesOf), fullSearches: run.rebuilds };
}

// Test-only (candidates): the reference, by another method than the module's: for each atom pair (a at or before b), the
// images around the nearest one to the other atom, within the cutoff, on each frame as given (unwrapped). Non-periodic
// axes have no images. Keyed by pairKey, so a pair found in both orders is counted once.
export function candidateReferenceForTest(
  frames: CandidateFrameJson[],
  cutoff: number,
  pbc: [boolean, boolean, boolean],
): CandidateEntry[][] {
  const offsets = cellOffsets(CAND_REFERENCE_REACH);
  return candidateFrames(frames).map((frame) => {
    const found = new Map<string, number>();
    const count = frame.fractional.length / CAND_AXIS_COUNT;
    for (let a = 0; a < count; a++) {
      for (let b = a; b < count; b++) {
        const nearest = CAND_AXES.map((axis) =>
          pbc[axis]
            ? Math.round(frame.fractional[CAND_AXIS_COUNT * a + axis] - frame.fractional[CAND_AXIS_COUNT * b + axis])
            : 0,
        );
        for (const offset of offsets) {
          const shift: Shift = [0, 0, 0];
          for (const axis of CAND_AXES) shift[axis] = nearest[axis] + (pbc[axis] ? offset[axis] : 0);
          if (a === b && shift.every((step) => step === 0)) continue;
          if (CAND_AXES.some((axis) => !pbc[axis] && offset[axis] !== 0)) continue;
          const g = CAND_AXES.map(
            (axis) =>
              frame.fractional[CAND_AXIS_COUNT * b + axis] + shift[axis] - frame.fractional[CAND_AXIS_COUNT * a + axis],
          );
          const length = candidateLength(g, frame.lattice);
          if (length <= cutoff) found.set(pairKey(a, b, shift), length);
        }
      }
    }
    return sortedEntries([...found].map(([key, distance]) => ({ key, distance })));
  });
}
// ---- end candidates ----

// ---- bake ----
import { Baker, batchSpecOf } from "../src/motion/bake";
import { MAX_TUNED_HYSTERESIS } from "../src/compile/connectivity";
import { aliveOn, type BakedPairs, type BakeRules, sameExceptTuning } from "../src/compile/baked";

// Test-only (bake): the rules as plain arrays (typed arrays do not survive JSON), in the shape the page sends.
interface BakeRulesJson {
  kindOf: number[];
  kindCount: number;
  pbc: [boolean, boolean, boolean];
  bondDistance: number[];
  bondFloor?: number[]; // zeros when left out
  linkDistance: number[];
  linkFloor?: number[]; // zeros when left out
  hysteresis: number;
  debounce: number;
  skin: number;
}

function bakeRulesOf(rules: BakeRulesJson): BakeRules {
  return {
    kindOf: Int32Array.from(rules.kindOf),
    kindCount: rules.kindCount,
    pbc: rules.pbc,
    bondDistance: Float64Array.from(rules.bondDistance),
    bondFloor: Float64Array.from(rules.bondFloor ?? rules.bondDistance.map(() => 0)),
    linkDistance: Float64Array.from(rules.linkDistance),
    linkFloor: Float64Array.from(rules.linkFloor ?? rules.linkDistance.map(() => 0)),
    hysteresis: rules.hysteresis,
    debounce: rules.debounce,
    skin: rules.skin,
  };
}

// Test-only (bake): a baked set decoded to plain runs, keyed by pairKey, so a streamed bake and a whole-run reference
// compare as objects.
function decodePairs(baked: BakedPairs): Record<PairKey, { start: number; end: number }[]> {
  const out: Record<PairKey, { start: number; end: number }[]> = {};
  for (let p = 0; p < baked.i.length; p++) {
    const shift: Shift = [baked.shift[3 * p], baked.shift[3 * p + 1], baked.shift[3 * p + 2]];
    const runs: { start: number; end: number }[] = [];
    for (let r = baked.first[p]; r < baked.first[p + 1]; r++) runs.push({ start: baked.start[r], end: baked.end[r] });
    out[pairKey(baked.i[p], baked.j[p], shift)] = runs;
  }
  return out;
}

// Test-only (bake): the streamed bake with the brute-force search. The frames are pushed in batches of BAKE_TEST_BATCH, and each
// frame's buffer is filled with NaN after its batch is pushed, as the worker's transfer leaves it, so a baker that kept a
// frame's buffer would read NaN and differ from the reference.
const BAKE_TEST_BATCH = 7;
export function bakeStreamForTest(frames: CandidateFrameJson[], rules: BakeRulesJson) {
  const baker = new Baker(bakeRulesOf(rules), candidateBruteBatch(rules.pbc));
  const built = candidateFrames(frames);
  for (let at = 0; at < built.length; at += BAKE_TEST_BATCH) {
    const batch = built.slice(at, at + BAKE_TEST_BATCH);
    baker.push(batch);
    for (const frame of batch) frame.fractional.fill(Number.NaN);
  }
  const message = baker.finish();
  return {
    bonds: decodePairs(message.bonds),
    links: decodePairs(message.links),
    fullSearches: message.fullSearches,
    milliseconds: message.milliseconds,
  };
}

// Test-only (bake): the reference, by the whole-run path: every frame's pairs within one global cutoff (the largest form
// distance pushed out by the hysteresis band, as the bake was before per-kind cutoffs) by the brute-force search, then
// bondIntervals for the bonds and for the links.
// Test-only: pass 1 over frames with no kind pair (an atoms-only bake). The search throws if it runs; the result counts the
// pairs and the frames pass 1 gives back.
export function noPairPassForTest(frames: CandidateFrameJson[], pbc: [boolean, boolean, boolean]) {
  const search: BatchSearch = () => {
    throw new Error("pass 1 searched with no kind pair");
  };
  const atoms = frames[0].fractional.length / 3;
  const run = batchCandidates(
    candidateFrames(frames),
    { kinds: new Int32Array(atoms), kept: null, pbc, pairs: [], skin: 0.6 },
    search,
  );
  // Every array's buffer must be its own: the parse worker transfers them, and a transfer list may not repeat a buffer.
  const buffers = new Set<ArrayBuffer>();
  for (const pairs of run.frames) {
    for (const array of [pairs.i, pairs.j, pairs.shift, pairs.distance]) buffers.add(array.buffer as ArrayBuffer);
  }
  return {
    frames: run.frames.length,
    pairs: run.frames.reduce((n, pairs) => n + pairs.i.length, 0),
    arrays: 4 * run.frames.length,
    buffers: buffers.size,
  };
}

export function bakeReferenceForTest(frames: CandidateFrameJson[], rules: BakeRulesJson) {
  const bakeRules = bakeRulesOf(rules);
  const k = bakeRules.kindCount;
  const band = 1 + Math.max(rules.hysteresis, MAX_TUNED_HYSTERESIS);
  const cutoff = Math.max(...bakeRules.bondDistance, ...bakeRules.linkDistance) * band;
  const kinds = Int32Array.from(bakeRules.kindOf, (kind) => (kind < 0 ? k : kind));
  const pairs: KindCutoff[] = [];
  for (let a = 0; a < k; a++) for (let b = a; b < k; b++) pairs.push({ a, b, cutoff });
  const run = batchCandidates(
    candidateFrames(frames),
    { kinds, kept: null, pbc: rules.pbc, pairs, skin: rules.skin },
    candidateBruteBatch(rules.pbc),
  );
  const trace = traceOf(run.frames);
  const connectivity = { hysteresis: rules.hysteresis, debounce: rules.debounce };
  const bondForm = (i: number, j: number) => {
    const a = bakeRules.kindOf[i];
    const b = bakeRules.kindOf[j];
    if (a < 0 || b < 0) return null;
    const d = bakeRules.bondDistance[a * bakeRules.kindCount + b];
    return d > 0 ? d : null;
  };
  const bondFloor = (i: number, j: number) => {
    const a = bakeRules.kindOf[i];
    const b = bakeRules.kindOf[j];
    return a < 0 || b < 0 ? 0 : bakeRules.bondFloor[a * bakeRules.kindCount + b];
  };
  const linkForm = (i: number, j: number) => {
    const a = bakeRules.kindOf[i];
    const b = bakeRules.kindOf[j];
    if (a < 0 || b < 0) return null;
    const k = bakeRules.kindCount;
    const d = Math.max(bakeRules.linkDistance[a * k + b], bakeRules.linkDistance[b * k + a]);
    return d > 0 ? d : null;
  };
  const linkFloor = (i: number, j: number) => {
    const a = bakeRules.kindOf[i];
    const b = bakeRules.kindOf[j];
    if (a < 0 || b < 0) return 0;
    const k = bakeRules.kindCount;
    const named = [a * k + b, b * k + a].filter((at) => bakeRules.linkDistance[at] > 0);
    return named.length === 0 ? 0 : Math.min(...named.map((at) => bakeRules.linkFloor[at]));
  };
  return {
    bonds: Object.fromEntries(bondIntervals(trace, bondForm, bondFloor, connectivity)),
    links: Object.fromEntries(bondIntervals(trace, linkForm, linkFloor, connectivity)),
    fullSearches: run.rebuilds,
  };
}
// Test-only (bake): the streamed bake with the rules' hysteresis and debounce, then a retune with `options` over the same
// candidates. Both are decoded, so a retune compares with a fresh bake as objects.
export function bakeRetuneForTest(frames: CandidateFrameJson[], rules: BakeRulesJson, options: ConnectivityOptions) {
  const baker = new Baker(bakeRulesOf(rules), candidateBruteBatch(rules.pbc));
  baker.push(candidateFrames(frames));
  const retuned = baker.retune(options);
  return { bonds: decodePairs(retuned.bonds), links: decodePairs(retuned.links) };
}

// Test-only (bake): the streamed bake with fastatoms' batched neighbor list (the real search), the frames pushed in batches of
// `batch`. Parity with the brute-force reference is the test.
export function bakeRealForTest(frames: CandidateFrameJson[], rules: BakeRulesJson, batch: number) {
  const baker = new Baker(bakeRulesOf(rules), neighborPairsBatch);
  const built = candidateFrames(frames);
  for (let at = 0; at < built.length; at += batch) baker.push(built.slice(at, at + batch));
  const message = baker.finish();
  return { bonds: decodePairs(message.bonds), links: decodePairs(message.links), fullSearches: message.fullSearches };
}

// Test-only (bake): whether two rule sets differ at most in hysteresis and debounce (compile/baked.ts sameExceptTuning).
export function sameExceptTuningForTest(a: BakeRulesJson, b: BakeRulesJson): boolean {
  return sameExceptTuning(bakeRulesOf(a), bakeRulesOf(b));
}

// ---- end bake ----

// ---- trajectory bake drivers (the read's sinks: inline and nested bakes, a slow bake) ----
import {
  type BakeSink,
  InlineBake as RefInline,
  NestedBake as RefNested,
  type BakeRequest as RefBakeRequest,
} from "../src/motion/bake-sink";
import { inlineExecutor as refInlineExecutor } from "../src/motion/pool";

// Test-only (the bake's events): a read's events in order, with the bake given by an inline Baker over the brute search: the
// batches' frames and the done and the bake.
export async function postedBakeBatches(
  text: string,
  options: ReadStructureOptions,
  batchBytes: number,
  rules: BakeRulesJson,
) {
  const events: Record<string, unknown>[] = [];
  const brute = candidateBruteBatch(rules.pbc);
  const search: BatchSearch = (input) => {
    events.push({ event: "search", count: input.cells.length / 9 });
    return brute(input);
  };
  const post: Post = (message, transfer) => {
    if (message.kind === "frames") {
      events.push({ event: "frames", count: message.frames.length });
    } else if (message.kind === "done") {
      events.push({ event: "done" });
    } else if (message.kind === "bake") {
      const arrays = [message.bonds, message.links].flatMap((baked) => [
        baked.i,
        baked.j,
        baked.shift,
        baked.first,
        baked.start,
        baked.end,
      ]);
      events.push({
        event: "bake",
        bonds: decodePairs(message.bonds),
        links: decodePairs(message.links),
        transferred: arrays.every((array) => transfer.includes(array.buffer as ArrayBuffer)),
      });
    }
  };
  await readPipeline(
    text,
    options,
    refInlineExecutor(null, null),
    new RefInline(new Baker(bakeRulesOf(rules), search), post),
    "read",
    batchBytes,
    post,
  );
  return events;
}

// Test-only (the bake's events): the read's messages in order, with the bake given slowly: its finish takes a turn, and the
// read's return is recorded after the sink's finish. The frames go out before the bake is posted.
export async function postedSlowBakeBatches(text: string, options: ReadStructureOptions, batchBytes: number) {
  const events: string[] = [];
  const baked = new Promise<void>((ok) => {
    const slow: BakeSink = {
      frames: (frames) => events.push(`sink frames ${frames.length}`),
      candidates: () => events.push("sink candidates"),
      finish: () => {
        events.push("sink finish");
        setTimeout(() => {
          events.push("bake");
          ok();
        }, 20);
      },
      retune: () => events.push("sink retune"),
    };
    const post: Post = (message) =>
      events.push(message.kind === "frames" ? `frames ${message.frames.length}` : message.kind);
    void readPipeline(text, options, refInlineExecutor(null, null), slow, "read", batchBytes, post).then(() =>
      events.push("returned"),
    );
  });
  await baked;
  return events;
}

// Test-only (the nested bake): a read whose bake worker is a fake that never starts, or stops after it is ready. The bake is
// then made inline (never-starts), or reported as failed while the read goes on (stops-after-ready).
export async function nestedBakeFallbackForTest(
  text: string,
  options: ReadStructureOptions,
  batchBytes: number,
  rules: BakeRulesJson,
  mode: "never-starts" | "stops-after-ready",
) {
  const events: Record<string, unknown>[] = [];
  const requests: string[] = [];
  let finished: () => void = () => undefined;
  const bakeOver = new Promise<void>((ok) => {
    finished = ok;
  });
  const post: Post = (message) => {
    if (message.kind === "frames") events.push({ event: "frames", count: message.frames.length });
    else if (message.kind === "done") events.push({ event: "done" });
    else if (message.kind === "bake") {
      events.push({ event: "bake", bonds: decodePairs(message.bonds) });
      finished();
    } else if (message.kind === "bake-failed") {
      events.push({ event: "bake-failed", message: message.message });
      finished();
    }
  };
  const fake = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    onerror: null as ((event: { message: string; filename: string; lineno: number; type: string }) => void) | null,
    postMessage(request: RefBakeRequest) {
      requests.push(request.kind);
      if (request.kind === "start" && mode === "never-starts") {
        setTimeout(() => fake.onerror?.({ message: "", filename: "bake.js", lineno: 3, type: "error" }), 0);
      }
      if (request.kind === "start" && mode === "stops-after-ready") fake.onmessage?.({ data: { kind: "ready" } });
      if (request.kind === "finish" && mode === "stops-after-ready") {
        setTimeout(() => fake.onerror?.({ message: "", filename: "", lineno: 0, type: "error" }), 0);
      }
    },
    terminate() {
      requests.push("terminate");
    },
  };
  const nested = new RefNested(
    bakeRulesOf(rules),
    fake as unknown as Worker,
    post,
    () => new RefInline(new Baker(bakeRulesOf(rules), candidateBruteBatch(rules.pbc)), post),
  );
  await readPipeline(text, options, refInlineExecutor(null, null), nested, "read", batchBytes, post);
  await bakeOver;
  return { events, requests };
}
// ---- end trajectory bake drivers ----

// ---- trajectory read (the page's pipeline: TrajectoryRead, with fake executors and sinks) ----
import { inlineExecutor, type PoolWorker, workerPool } from "../src/motion/pool";
import { parseBatch as refParseBatch } from "../src/motion/parse-batch";
import type { ParseExecutor, ParseReply, ParseRequest, ParseRules } from "../src/motion/pool-protocol";
import type { BakeMessage as RefBake, Post, ReadMode } from "../src/motion/protocol";
import { TextFrameSource as RefTextSource } from "../src/trajectory/frame-source";
import { TrajectoryRead as RefRead } from "../src/trajectory/read-job";
import type { PageFrame as RefPageFrame } from "../src/trajectory/store";

// Test-only (the read): a text read by the page's pipeline, with the executor, the bake and the batch size given. Its
// messages go to `post`, and a failure is posted as an error message.
export async function readPipeline(
  text: string,
  options: ReadStructureOptions,
  executor: ParseExecutor,
  bake: BakeSink | null,
  mode: ReadMode,
  batchBytes: number | undefined,
  post: Post,
  periodicOf: (pbc: readonly boolean[]) => readonly boolean[] = (pbc) => pbc,
  kept: readonly number[] | null = null,
): Promise<void> {
  const file = new Blob([new TextEncoder().encode(text)]);
  const source = new RefTextSource(options.fileName, options, file, await openSource(file));
  const periodic = periodicOf((await source.open()).first.pbc);
  await new RefRead({ source, options, periodic, executor, bake, mode, post, batchBytes, kept }).run();
}

// The messages of a read, in order, with the frames' reconstructed Float64-less arrays: `frames` are the page's (less frame
// 1's base), `base` what the page adds back. A read error is thrown with its message.
export interface PostedRead {
  kinds: string[];
  frames: { lattice: unknown; fractional: number[]; timestep: number | null }[];
  structure: unknown;
  note: string | null;
  index: number | null;
  base: number[] | null;
}

// Test-only (the read): the messages of a read, the frames as the page has them (Float32, less base) and as a Float64 read
// adds the base back, so they compare with the reference read.
export async function postedReadOf(
  text: string,
  options: ReadStructureOptions,
  batchBytes: number,
  mode: ReadMode,
  kind: "inline" | "scrambled",
): Promise<PostedRead> {
  const executor: ParseExecutor =
    kind === "scrambled"
      ? {
          lanes: 3,
          run: (request) =>
            new Promise<void>((resolve) => setTimeout(resolve, (request.batch * 7) % 5)).then(() =>
              refParseBatch(request, null, null),
            ),
          close: () => undefined,
        }
      : inlineExecutor(null, null);
  const out: PostedRead = { kinds: [], frames: [], structure: null, note: null, index: null, base: null };
  let failure: string | null = null;
  const post: Post = (message) => {
    out.kinds.push(message.kind);
    if (message.kind === "frames") {
      if (message.structure !== null) out.structure = message.structure;
      if (message.base !== null) out.base = Array.from(message.base);
      for (const frame of message.frames) {
        out.frames.push({ lattice: frame.lattice, fractional: Array.from(frame.fractional), timestep: frame.timestep });
      }
    } else if (message.kind === "done") {
      out.note = message.note;
    } else if (message.kind === "index") {
      out.index = message.frames;
    } else if (message.kind === "error" || message.kind === "bake-failed") {
      failure = message.message;
    }
  };
  await readPipeline(text, options, executor, null, mode, batchBytes, post);
  if (failure !== null) throw new Error(failure);
  return out;
}

// Test-only (the read): the page's frames of a text as PageFrames, the way the page holds them (less frame 1's base).
export async function pageFramesOf(text: string, options: ReadStructureOptions): Promise<RefPageFrame[]> {
  const frames: RefPageFrame[] = [];
  await readPipeline(text, options, inlineExecutor(null, null), null, "read", undefined, (message) => {
    if (message.kind === "frames") frames.push(...message.frames);
  });
  return frames;
}

// Test-only (the read): a pooled read's frames, as a Float64 read gives them (the page's base added back), its structure and
// its note; a read error is thrown with its message. `scrambled` answers the parses out of order (later batches first), so the
// coordinator's ordering is what is tested.
export async function poolReadOfText(
  text: string,
  options: ReadStructureOptions,
  batchBytes: number,
  scrambled: boolean,
) {
  const read = await postedReadOf(text, options, batchBytes, "read", scrambled ? "scrambled" : "inline");
  const base = read.base ?? [];
  const frames = read.frames.map((frame) => ({
    ...frame,
    fractional: frame.fractional.map((value, k) => value + (base[k] ?? 0)),
  }));
  return { structure: read.structure, frames, note: read.note };
}

// Test-only (the parse pool): a fake parse worker that parses in this context after a turn. The first worker stops (an error,
// its request unanswered) when it has been given `failAfter` requests (0: never), so its held requests must go again.
class FakeParseWorker implements PoolWorker {
  onmessage: ((event: MessageEvent<ParseReply>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  // The pass 1 spec the pool gave this worker (null: none, the worker only parses).
  private spec: BatchSpec | null = null;
  private readonly index: number;
  private readonly log: { spawned: number; given: number[] };
  private readonly failAfter: number;

  constructor(index: number, log: { spawned: number; given: number[] }, failAfter: number) {
    this.index = index;
    this.log = log;
    this.failAfter = failAfter;
    log.given.push(0);
  }

  postMessage(message: ParseRequest | ParseRules): void {
    if (message.kind === "rules") {
      this.spec = message.spec;
      return;
    }
    this.log.given[this.index] += 1;
    if (this.index === 0 && this.failAfter > 0 && this.log.given[0] === this.failAfter) {
      setTimeout(() => this.onerror?.({} as ErrorEvent), 0);
      return;
    }
    void refParseBatch(message, this.spec, null).then((reply) =>
      this.onmessage?.({ data: reply } as MessageEvent<ParseReply>),
    );
  }

  terminate(): void {
    this.onmessage = null;
  }
}

// Test-only (the parse pool): a read through the pool's real WorkerPool with fake workers. The result is the read's frames,
// structure and note, plus how many workers started and how many requests each one was given.
export async function poolReadWithWorkers(
  text: string,
  options: ReadStructureOptions,
  batchBytes: number,
  lanes: number,
  failAfter: number,
) {
  const log = { spawned: 0, given: [] as number[] };
  const executor = workerPool(lanes, () => new FakeParseWorker(log.spawned++, log, failAfter), null, null);
  const read = await postedReadWith(text, options, batchBytes, executor);
  const base = read.base ?? [];
  const frames = read.frames.map((frame) => ({
    ...frame,
    fractional: frame.fractional.map((value, k) => value + (base[k] ?? 0)),
  }));
  return { structure: read.structure, frames, note: read.note, spawned: log.spawned, given: log.given };
}

// Test-only (the parse pool): a fake parse worker that answers only when the test says so, and notes each request it is given.
class HeldParseWorker implements PoolWorker {
  onmessage: ((event: MessageEvent<ParseReply>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  private readonly index: number;
  private readonly given: { worker: number; batch: number }[];

  constructor(index: number, given: { worker: number; batch: number }[]) {
    this.index = index;
    this.given = given;
  }

  postMessage(message: ParseRequest | ParseRules): void {
    if (message.kind === "parse") this.given.push({ worker: this.index, batch: message.batch });
  }

  answer(batch: number): void {
    this.onmessage?.({ data: { kind: "parsed", batch, frames: [] } } as unknown as MessageEvent<ParseReply>);
  }

  terminate(): void {
    this.onmessage = null;
  }
}

// Test-only (the parse pool): five requests, in file order, to a pool of three workers that answer when told. `steps` are
// batch numbers whose worker answers next; the result is, after each step, the requests given so far as (worker, batch)
// and the batches whose replies the pool has resolved, in the order they resolved.
export async function poolWhileWorkersAnswer(count: number, requests: number, steps: number[]) {
  const given: { worker: number; batch: number }[] = [];
  const workers: HeldParseWorker[] = [];
  const executor = workerPool(
    count,
    () => workers[workers.push(new HeldParseWorker(workers.length, given)) - 1],
    null,
    null,
  );
  const resolved: number[] = [];
  for (let batch = 0; batch < requests; batch++) {
    void executor.run({ kind: "parse", batch } as ParseRequest).then((reply) => resolved.push(reply.batch));
  }
  const snapshots = [{ given: given.map((g) => ({ ...g })), resolved: [...resolved], started: workers.length }];
  for (const batch of steps) {
    workers[given.find((g) => g.batch === batch)?.worker ?? -1].answer(batch);
    await Promise.resolve();
    snapshots.push({ given: given.map((g) => ({ ...g })), resolved: [...resolved], started: workers.length });
  }
  return snapshots;
}

// The posted read with a given executor (the read's own messages, as postedReadOf gives them).
async function postedReadWith(
  text: string,
  options: ReadStructureOptions,
  batchBytes: number,
  executor: ParseExecutor,
): Promise<PostedRead> {
  const out: PostedRead = { kinds: [], frames: [], structure: null, note: null, index: null, base: null };
  let failure: string | null = null;
  await readPipeline(text, options, executor, null, "read", batchBytes, (message) => {
    out.kinds.push(message.kind);
    if (message.kind === "frames") {
      if (message.structure !== null) out.structure = message.structure;
      if (message.base !== null) out.base = Array.from(message.base);
      for (const frame of message.frames) {
        out.frames.push({ lattice: frame.lattice, fractional: Array.from(frame.fractional), timestep: frame.timestep });
      }
    } else if (message.kind === "done") {
      out.note = message.note;
    } else if (message.kind === "error") {
      failure = message.message;
    }
  });
  if (failure !== null) throw new Error(failure);
  return out;
}

// Test-only (the parse pool's pass 1, motion.md §11.9): a read's bake, with the rules every trajectory of the text is baked
// with: kinds alternate by atom, so bonds and links form. `mode` is "bake" (the batches parsed inline, pass 1 in the bake: the
// reference), "workers" (the batches parsed inline, pass 1 in the parse, the answers scrambled) or "fake-workers" (the real
// WorkerPool with fake workers, pass 1 in the parse). The result is the bake's pairs and its full searches, and how the bake
// was given its batches; a read error is thrown.
export async function bakeOfPoolRead(
  text: string,
  options: ReadStructureOptions,
  batchBytes: number,
  mode: "bake" | "workers" | "fake-workers",
  scenePbc: [boolean, boolean, boolean] | null = null,
  pairless = false,
  kept: number[] | null = null,
) {
  const { structure } = readStructure(text, options);
  const rules: BakeRulesJson = {
    kindOf: Array.from({ length: kept?.length ?? structure.atoms.length }, (_atom, atom) => atom % 2),
    kindCount: 2,
    pbc: scenePbc ?? ([...structure.pbc] as [boolean, boolean, boolean]),
    bondDistance: pairless ? [0, 0, 0, 0] : [0, 2.2, 2.2, 0],
    linkDistance: pairless ? [0, 0, 0, 0] : [0, 0, 2.6, 0],
    skin: 0.6,
    hysteresis: 0.05,
    debounce: 3,
  };
  let bake: RefBake | null = null;
  let failure: string | null = null;
  const frameLengths: number[] = [];
  const post: Post = (message) => {
    if (message.kind === "bake") bake = message;
    else if (message.kind === "error" || message.kind === "bake-failed") failure = message.message;
    else if (message.kind === "frames") frameLengths.push(...message.frames.map((frame) => frame.fractional.length));
  };
  const inline = new RefInline(new Baker(bakeRulesOf(rules), neighborPairsBatch), post);
  // The batches the bake was given as candidates (pass 1 ran in a parse worker), and as frames (pass 1 in the bake).
  const given = { candidates: 0, frames: 0, pairs: 0 };
  const sink: BakeSink = {
    frames: (frames) => {
      given.frames += 1;
      inline.frames(frames);
    },
    candidates: (batch) => {
      given.candidates += 1;
      for (const pairs of batch.frames) given.pairs += pairs.i.length;
      inline.candidates(batch);
    },
    finish: () => inline.finish(),
    retune: (options) => inline.retune(options),
  };
  const spec = mode === "bake" ? null : batchSpecOf(bakeRulesOf(rules), kept);
  const log = { spawned: 0, given: [] as number[] };
  const executor =
    mode === "fake-workers"
      ? workerPool(3, () => new FakeParseWorker(log.spawned++, log, 0), spec, null)
      : inlineExecutor(spec, null);
  await readPipeline(text, options, executor, sink, "read", batchBytes, post, () => rules.pbc, kept);
  if (failure !== null) throw new Error(failure);
  const baked = bake as RefBake | null;
  if (baked === null) throw new Error("the read posted no bake");
  return {
    bonds: decodePairs(baked.bonds),
    links: decodePairs(baked.links),
    fullSearches: baked.fullSearches,
    given,
    frameLengths,
  };
}

// Test-only (the read's messages): the kinds a read posts in `mode`, in order (rebake posts no frames).
export async function postedKinds(text: string, options: ReadStructureOptions, mode: ReadMode): Promise<string[]> {
  const kinds: string[] = [];
  await readPipeline(text, options, inlineExecutor(null, null), null, mode, undefined, (message) =>
    kinds.push(message.kind),
  );
  return kinds;
}
// ---- end trajectory read ----

// ---- frame starts ----
// Test-only (trajectory head): the page's read of a file from its bytes (base64), with optional limits.
function fileOf(base64: string, name: string): File {
  return new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], name);
}
export const headTextPlain = async (base64: string, size: number) => {
  const { headText } = await import("../src/ui/trajectory-head");
  return headText(fileOf(base64, "head.bin"), size);
};
export const structureTextPlain = async (base64: string, fileName: string, head: number | null, cap: number | null) => {
  const { structureText } = await import("../src/ui/trajectory-head");
  const limits = { ...(head === null ? {} : { head }), ...(cap === null ? {} : { cap }) };
  return structureText(fileOf(base64, fileName), fileName, limits);
};
// ---- end frame starts ----

// ---- motion points ----
import { motionMap } from "../src/compile/motion-points";
import { drawnScene, scenePositions } from "../src/render/motion-frame";
import type { Scene } from "../src/types";

// Test-only (motion points): the scene compiled from frame 0 of a trajectory text (as the page does), then its motion
// map. `edit` (optional) replaces one scene point's ref and fractional before the map is built (the error paths).
function compiledMotionMap(
  trajectoryName: string,
  trajectoryText: string,
  configName: string,
  configText: string,
  edit?: { point: number; ref: string; fractional: Vec3 | null },
) {
  const loaded = loadSceneConfig(configName, configText);
  const trajectory = readTrajectoryFrames(
    trajectoryText,
    { fileName: trajectoryName, configTypes: loaded.types },
    undefined,
    (pbc) => resolvedPeriodic(loaded.cell, pbc),
  );
  const config = withPbc(loaded, trajectory.structure.pbc);
  const source = neighborSource(trajectory.structure, config.cell.periodic);
  const scene = compileScene(trajectory.structure, source, config, new MapFileSource({}));
  if (edit !== undefined) {
    scene.points[edit.point].ref = edit.ref;
    scene.points[edit.point].fractional = edit.fractional;
  }
  const molecules = moleculesForScene(trajectory.structure, source, config, new MapFileSource({}));
  return { trajectory, scene, config, molecules, map: motionMap(scene, trajectory.structure.atoms.length) };
}

// Test-only (motion points): one object per mapped point, with plain values: its atom, its fraction in the trajectory's
// cell, its scene point and the scene's element and position, the atom's element, and its position from pointPositions at
// time t (float32 in the page). Also the lattice of frame 0, the scene's point count, and for each polyhedron the scene
// point indices of its ligands.
export function motionMapForTest(
  trajectoryName: string,
  trajectoryText: string,
  configName: string,
  configText: string,
  t: number,
) {
  const { trajectory, scene, map } = compiledMotionMap(trajectoryName, trajectoryText, configName, configText);
  const positions = new Float32Array(map.points.length * COORDS);
  pointPositions(map.points, trajectory.frames, t, positions);
  const indexOfId = new Map(scene.points.map((point, k) => [point.id, k]));
  return {
    lattice: trajectory.frames[0].lattice.map((row) => [...row]),
    sceneCount: scene.points.length,
    points: map.points.map((point, i) => {
      const k = map.scenePoint[i];
      return {
        atom: point.atom,
        scenePoint: k,
        fractional: [...point.fractional],
        sceneElement: scene.points[k].element,
        atomElement: trajectory.structure.atoms[point.atom].element,
        scenePosition: [...scene.points[k].position],
        positionAt: Array.from({ length: COORDS }, (_, axis) => positions[i * COORDS + axis]),
      };
    }),
    polyhedra: scene.primitives.polyhedra.map((polyhedron) =>
      polyhedron.ligand_point_ids.map((id) => {
        const k = indexOfId.get(id);
        if (k === undefined) throw new Error(`motion: ligand point ${id} is not in the scene`);
        return k;
      }),
    ),
  };
}

// Test-only (motion points): the error paths. Scene point `point` gets this ref and fractional, then the map is built;
// the call throws for a bad reference, and returns null when the map builds.
export function motionMapEditForTest(
  trajectoryName: string,
  trajectoryText: string,
  configName: string,
  configText: string,
  point: number,
  ref: string,
  fractional: Vec3 | null,
) {
  compiledMotionMap(trajectoryName, trajectoryText, configName, configText, { point, ref, fractional });
  return null;
}

// Test-only (ring centroid): a hand-built scene's positions at time t, after its motion map is built. The scene's
// centroids are recomputed from their members at every t, frame 0 included.
export function ringPositionsForTest(scene: Scene, frames: TrajectoryFrame[], t: number): number[] {
  const map = motionMap(scene, frames[0].fractional.length / COORDS);
  const out = new Float32Array(scene.points.length * COORDS);
  scenePositions(scene, map, frames, t, out);
  return Array.from(out);
}
// ---- end motion points ----

// ---- motion topology ----
import { bakeRules, bondBreakLengths } from "../src/compile/motion-rules";
import { scanWanderHits, wholeRunScene } from "../src/compile/motion-topology";
import { wanderKey } from "../src/compile/motion-wander";

// The baked pairs as the bake sends them: plain arrays in, typed arrays for the code under test.
interface PlainBaked {
  i: number[];
  j: number[];
  shift: number[];
  first: number[];
  start: number[];
  end: number[];
}
function bakedOf(plain: PlainBaked): BakedPairs {
  return {
    i: Int32Array.from(plain.i),
    j: Int32Array.from(plain.j),
    shift: Int32Array.from(plain.shift),
    first: Int32Array.from(plain.first),
    start: Int32Array.from(plain.start),
    end: Int32Array.from(plain.end),
  };
}

// Test-only (motion topology): the real bake (the rules, the batched search, pass 2) and the whole-run scene it makes, against
// the static compile of each frame on its own. `frameTexts[k]` is frame k as a one-frame text. Per frame, the bonds and
// polyhedra drawn by the whole-run scene (alive on that frame) and by the static compile, each as a sorted list of keys:
// an atom is its point's ref, a bond is its two points' refs, its style and its material, a polyhedron its name, its center's ref and its material.
export function motionVersusStaticForTest(
  trajectoryName: string,
  trajectoryText: string,
  configName: string,
  configText: string,
  frameTexts: string[],
  hysteresis: number,
  debounce: number,
) {
  const { trajectory, scene, config, map, molecules } = compiledMotionMap(
    trajectoryName,
    trajectoryText,
    configName,
    configText,
  );
  const atomCount = trajectory.structure.atoms.length;
  const rules = bakeRules(scene, map, atomCount, config, { hysteresis, debounce }, 1.5);
  const baker = new Baker(rules, neighborPairsBatch);
  baker.push(trajectory.frames);
  const baked = baker.finish();
  const zero = new Float64Array(atomCount * COORDS);
  const hits = scanWanderHits(scene, map, trajectory.frames, config, zero, molecules);
  const whole = wholeRunScene(scene, map, trajectory.frames, baked.bonds, baked.links, config, zero, hits, molecules);
  const keysOf = (
    doc: Scene,
    alive: { atoms: (Interval[] | null)[]; bonds: (Interval[] | null)[]; polyhedra: (Interval[] | null)[] } | null,
    k: number,
  ) => {
    const refOf = new Map(doc.points.map((point) => [point.id, point.ref]));
    const on = (runs: Interval[] | null | undefined) => alive === null || aliveOn(runs ?? null, k);
    const bonds = doc.primitives.bonds
      .filter((_bond, n) => on(alive?.bonds[n]))
      .map(
        (bond) =>
          `${[refOf.get(bond.a_point_id), refOf.get(bond.b_point_id)].sort().join("|")}|${bond.style}|${bond.material_id}`,
      )
      .sort();
    const polyhedra = doc.primitives.polyhedra
      .filter((_polyhedron, n) => on(alive?.polyhedra[n]))
      .map((polyhedron) => `${polyhedron.name}@${refOf.get(polyhedron.center_point_id)}|${polyhedron.material_id}`)
      .sort();
    const atoms = doc.primitives.atoms
      .filter((_atom, n) => on(alive?.atoms[n]))
      .map((atom) => refOf.get(atom.point_id) as string)
      .sort();
    return { atoms, bonds, polyhedra };
  };
  return frameTexts.map((text, k) => {
    const loaded = loadSceneConfig(configName, configText);
    const single = readStructureOf(text, { fileName: trajectoryName, configTypes: loaded.types }).structure;
    const frameConfig = withPbc(loaded, single.pbc);
    const source = neighborSource(single, frameConfig.cell.periodic);
    const still = compileScene(single, source, frameConfig, new MapFileSource({}));
    return { motion: keysOf(whole.scene, whole.alive, k), static: keysOf(still, null, k) };
  });
}

// Test-only (motion topology): the whole-run scene of a trajectory's frame 0 compiled with `config`, with the given baked
// bond and link pairs. Returns the frame-0 scene as it was (`base`), the whole-run scene, its alive table, and whether
// the frame-0 scene was left unchanged by the call.
export function wholeRunSceneForTest(
  trajectoryName: string,
  trajectoryText: string,
  configName: string,
  configText: string,
  bonds: PlainBaked,
  links: PlainBaked,
) {
  const { trajectory, scene, config, map, molecules } = compiledMotionMap(
    trajectoryName,
    trajectoryText,
    configName,
    configText,
  );
  const before = JSON.stringify(scene);
  const zero = new Float64Array(trajectory.structure.atoms.length * COORDS);
  const hits = scanWanderHits(scene, map, trajectory.frames, config, zero, molecules);
  const whole = wholeRunScene(
    scene,
    map,
    trajectory.frames,
    bakedOf(bonds),
    bakedOf(links),
    config,
    zero,
    hits,
    molecules,
  );
  return {
    base: JSON.parse(before),
    scene: whole.scene,
    alive: whole.alive,
    unchanged: JSON.stringify(scene) === before,
  };
}

// Test-only (page frames and images): the whole-run scene of one trajectory read two ways. `reference` reads the Float64
// frames with no base (the frames as they are); `page` reads the page's frames as the motion worker posts them (less
// frame 1's whole cells), with the base the page gets. Both return the bonds and the alive table as JSON; they must agree.
export async function pageWholeRunForTest(
  trajectoryName: string,
  trajectoryText: string,
  configName: string,
  configText: string,
  bonds: PlainBaked,
  links: PlainBaked,
) {
  const { trajectory, scene, config, map, molecules } = compiledMotionMap(
    trajectoryName,
    trajectoryText,
    configName,
    configText,
  );
  const loaded = loadSceneConfig(configName, configText);
  const pageFrames: PageFrame[] = [];
  const bases: Float64Array[] = [];
  await readPipeline(
    trajectoryText,
    { fileName: trajectoryName, configTypes: loaded.types },
    inlineExecutor(null, null),
    null,
    "read",
    undefined,
    (message) => {
      if (message.kind !== "frames") return;
      pageFrames.push(...message.frames);
      if (message.base !== null) bases.push(message.base);
    },
    (pbc) => resolvedPeriodic(loaded.cell, pbc),
  );
  const summary = (whole: { scene: Scene; alive: unknown }) => ({
    bonds: JSON.stringify(whole.scene.primitives.bonds),
    alive: JSON.stringify(whole.alive),
  });
  const zero = new Float64Array(trajectory.structure.atoms.length * COORDS);
  const referenceHits = scanWanderHits(scene, map, trajectory.frames, config, zero, molecules);
  const reference = wholeRunScene(
    scene,
    map,
    trajectory.frames,
    bakedOf(bonds),
    bakedOf(links),
    config,
    zero,
    referenceHits,
    molecules,
  );
  const pageHits = scanWanderHits(scene, map, pageFrames, config, bases[0], molecules);
  const page = wholeRunScene(
    scene,
    map,
    pageFrames,
    bakedOf(bonds),
    bakedOf(links),
    config,
    bases[0],
    pageHits,
    molecules,
  );
  return { reference: summary(reference), page: summary(page) };
}

// Test-only (motion wander): the scan's key (wanderKey) after a style edit (a radius) and after a geometry edit (a point
// moved). A style edit keeps the key, so the scan is reused; a move changes it.
export function wanderKeyEdits(trajectoryName: string, trajectoryText: string, configName: string, configText: string) {
  const { scene, config, molecules } = compiledMotionMap(trajectoryName, trajectoryText, configName, configText);
  const key = wanderKey(scene, config, molecules);
  const restyled = structuredClone(scene);
  for (const atom of restyled.primitives.atoms) atom.radius *= 2;
  const moved = structuredClone(scene);
  moved.points[0].position[0] += 0.5;
  return { style: wanderKey(restyled, config, molecules) === key, moved: wanderKey(moved, config, molecules) === key };
}

// Test-only (motion topology): the bake's rules of a trajectory's scene, with the typed arrays as plain arrays (null when
// the config has no visible rule).
export function bakeRulesForTest(
  trajectoryName: string,
  trajectoryText: string,
  configName: string,
  configText: string,
  hysteresis: number,
  debounce: number,
  skin: number,
) {
  const { trajectory, scene, config, map } = compiledMotionMap(trajectoryName, trajectoryText, configName, configText);
  const rules = bakeRules(scene, map, trajectory.structure.atoms.length, config, { hysteresis, debounce }, skin);
  if (rules === null) return null;
  return {
    kindOf: Array.from(rules.kindOf),
    kindCount: rules.kindCount,
    bondDistance: Array.from(rules.bondDistance),
    bondFloor: Array.from(rules.bondFloor),
    linkDistance: Array.from(rules.linkDistance),
    linkFloor: Array.from(rules.linkFloor),
    hysteresis: rules.hysteresis,
    debounce: rules.debounce,
    skin: rules.skin,
  };
}
// Test-only (the SVG export and the canvas, audit 2 item 7): the scene as drawn on frame `frame` of the trajectory, with the
// bake's bond runs (`aliveBonds`, null before the bake: every atom alive, and a bond hidden past its break length, as the
// canvas hides it). The counts of atoms and bonds drawn.
export function drawnCountsForTest(
  trajectoryName: string,
  trajectoryText: string,
  configName: string,
  configText: string,
  frame: number,
  aliveBonds: { start: number; end: number }[][] | null,
) {
  const { trajectory, scene, config, map } = compiledMotionMap(trajectoryName, trajectoryText, configName, configText);
  const positions = new Float32Array(scene.points.length * COORDS);
  scenePositions(scene, map, trajectory.frames, frame, positions);
  const alive =
    aliveBonds === null ? null : { atoms: scene.primitives.atoms.map(() => null), bonds: aliveBonds, polyhedra: [] };
  const breaks = alive === null ? bondBreakLengths(scene, config) : null;
  const drawn = drawnScene(scene, alive, frame, positions, breaks);
  return { atoms: drawn.primitives.atoms.length, bonds: drawn.primitives.bonds.length };
}
// ---- end motion topology ----

// Test-only (panel facts): the panel's distances of a structure text, read for each config in turn, as one model's panel
// reads them: a config edit reads them again only when the resolved periodic flags change (ui/panel-facts.ts).
export function panelDistanceSequence(fileName: string, text: string, configs: unknown[]) {
  const { structure } = readStructure(text, { fileName });
  let current = parseSceneConfig({});
  const model = {
    structure,
    compiler: { neighborSource },
    config: { peek: () => current },
  } as unknown as StructureModel;
  return configs.map((raw) => {
    current = parseSceneConfig(raw);
    return Object.fromEntries(panelFacts(model).distances);
  });
}

// Test-only (panel labels): the names, labels and distance pairs the panel offers a structure whose config names a label file
// (labels.file renames atoms), as the panel reads them: the labels the compile gives the atoms (ui/panel-facts.ts).
export function panelLabelsWithFile(fileName: string, text: string, configRaw: unknown, files: Record<string, string>) {
  const { structure } = readStructure(text, { fileName });
  const config = parseSceneConfig(configRaw);
  const model = {
    structure,
    kept: null,
    files: new MapFileSource(files),
    compiler: { neighborSource, labeledStructure },
    config: { peek: () => config },
  } as unknown as StructureModel;
  const facts = panelFacts(model);
  return {
    names: facts.names,
    labels: labelsOf(labeledStructureOf(model, config)).map((entry) => `${entry.label}:${entry.count}`),
    pairs: [...facts.distances.keys()].map((key) => JSON.parse(key)),
  };
}

// Test-only (cell key): the key a config's neighbor source is built for, against a structure's pbc (ui/structure-config.ts).
export function cellKeyOf(configRaw: unknown, pbc: boolean[]): string {
  return cellKey(parseSceneConfig(configRaw), pbc);
}

// ---- bytes (bytes/source.ts, one gzip error on every path) ----
import { decodeText, openSource } from "../src/bytes/source";
import { headText } from "../src/ui/trajectory-head";
import { readCapped } from "../src/scene/read";

// Test-only (bytes): a file's base64 bytes as a Blob, the way a dropped file is read.
function blobOfBase64(base64: string): Blob {
  return new Blob([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))]);
}

// Test-only (bytes): the whole text of a file read through its source, as scene/read.ts reads it (gunzipped when gzip).
export async function gzipWholeText(base64: string): Promise<string> {
  const source = await openSource(blobOfBase64(base64));
  return decodeText(await readCapped(source.stream(), "the file"));
}

// Test-only (bytes): the head the page reads of a file (ui/trajectory-head.ts headText), budget decoded bytes.
export async function gzipHeadText(base64: string, budget: number): Promise<string> {
  return headText(blobOfBase64(base64) as File, budget);
}

// Test-only (bytes): the byte count a file's source streams (the decompressed bytes of a gzip file), and whether it is seekable.
export async function sourceShape(base64: string): Promise<{ seekable: boolean; streamed: number }> {
  const source = await openSource(blobOfBase64(base64));
  let streamed = 0;
  for await (const chunk of source.stream()) streamed += chunk.byteLength;
  return { seekable: source.seekable, streamed };
}

export * from "./binary-entry";

// ---- trajectory source (trajectory/frame-source.ts, coordinator.ts) ----
import { type Batch, TextFrameSource } from "../src/trajectory/frame-source";
import { createStop } from "../src/trajectory/stop";
import { Coordinator } from "../src/trajectory/coordinator";
import type { FrameRef } from "../src/scan/types";

// Test-only (the trajectory source): a text read the new way, through TextFrameSource and the coordinator, in batches of
// perBatch frames. The result has the keys readTrajectory's does (structure, frames, note), and the scanner's frame count.
export async function sourceTrajectory(text: string, options: ReadStructureOptions, perBatch: number) {
  const file = new Blob([new TextEncoder().encode(text)]);
  const source = new TextFrameSource(options.fileName, options, file, await openSource(file));
  const { first } = await source.open();
  const refs: FrameRef[] = [];
  for await (const found of source.index(createStop())) refs.push(...found);
  const coordinator = new Coordinator(options.fileName, first, first.pbc);
  const frames: TrajectoryFrame[] = [];
  for (let at = 0; at < refs.length; at += perBatch) {
    const group = refs.slice(at, at + perBatch);
    const header = group.find((ref) => ref.header !== null && ref.header.start !== ref.start)?.header ?? null;
    const batch: Batch = await source.batchOf(group, at + 1, header);
    const accepted = coordinator.accept(await source.decode(batch));
    if ("refused" in accepted) throw new Error(`refused frame ${at + 1}`);
    frames.push(...accepted.frames);
  }
  return {
    structure: first,
    frames: frames.map((frame) => ({ ...frame, fractional: Array.from(frame.fractional) })),
    count: source.end?.frames ?? null,
    droppedTail: source.end?.droppedTail ?? null,
  };
}

// ---- the read's contract (TrajectoryRead on a counted byte source) ----
// Test-only (the read's contract): a read of `text` through a byte source that yields `chunkBytes` chunks and counts the ones
// it pulls, with an executor that counts the frames each parse decodes. Returns the messages' kinds, the frame numbers
// decoded (in order, one per decode), the chunks pulled, and the error message with the pulls made when it was posted.
// `seekable` false reads the bytes as a gzip file's stream is read: once, through the window (TextFrameSource).
export async function readSpy(
  text: string,
  options: ReadStructureOptions,
  chunkBytes: number,
  batchBytes: number,
  seekable = true,
) {
  const bytes = new TextEncoder().encode(text);
  const counts = { pulled: 0 };
  async function* chunks(): AsyncGenerator<Uint8Array> {
    for (let at = 0; at < bytes.length; at += chunkBytes) {
      counts.pulled += 1;
      yield bytes.slice(at, at + chunkBytes);
    }
  }
  const source = seekable
    ? {
        seekable: true as const,
        size: bytes.length,
        slice: async (from: number, to: number) => bytes.slice(from, to),
        stream: () => chunks(),
      }
    : { seekable: false as const, size: bytes.length, consumed: 0, stream: () => chunks() };
  const decoded: number[] = [];
  const executor = {
    lanes: 0,
    run: async (request: Parameters<typeof refParseBatch>[0]) => {
      const reply = await refParseBatch(request, null, null);
      if (reply.kind === "parsed") decoded.push(...reply.frames.map((frame) => frame.number));
      return reply;
    },
    close: () => undefined,
  };
  const kinds: string[] = [];
  const spy = { error: null as string | null, pulledAtError: null as number | null };
  const file = new Blob([bytes]);
  const read = new RefRead({
    source: new RefTextSource(options.fileName, options, file, source as never),
    options,
    periodic: [true, true, true], // the file's first frame is the failure, so its pbc is never read
    executor,
    bake: null,
    mode: "read",
    batchBytes,
    post: (message) => {
      kinds.push(message.kind);
      if (message.kind === "error") {
        spy.error = message.message;
        spy.pulledAtError = counts.pulled;
      }
    },
  });
  await read.run();
  return { kinds, decoded, pulled: counts.pulled, error: spy.error, pulledAtError: spy.pulledAtError };
}
// ---- end the read's contract ----
export function dbgCanonical(text: string, name: string) {
  const bytes = new TextEncoder().encode(text);
  const refs = refScanner(name).push(bytes, true);
  const last = refs[refs.length - 1];
  const header = last.header === null ? null : bytes.subarray(last.header.start, last.header.end);
  return { refs, canonical: refFrameText(bytes.subarray(last.start, last.end), last, header) };
}

// Test-only (trajectory head): the canonical text of frame 1 of a whole text, as the page's head gives it (the scanner's refs,
// frameText of the first one).
export function firstFrameTextOf(text: string, name: string): string {
  const bytes = new TextEncoder().encode(text);
  const [frame] = refScanner(name).push(bytes, true);
  const header = frame.header === null ? null : bytes.subarray(frame.header.start, frame.header.end);
  return refFrameText(bytes.subarray(frame.start, frame.end), frame, header);
}

// Test-only (detection follows labels.elements): the bond rules detection makes of a structure text when its labels are
// given elements by a map, as the panel's Re-detect reads them (ui/detection-view.ts). Each rule's pair and max distance.
import { detectionView } from "../src/ui/detection-view";

export function detectedWithLabelElements(structureName: string, structureText: string, map: Record<string, string>) {
  const { structure } = readStructure(structureText, { fileName: structureName });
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

// ---- slice ----
import { runNow, type Steps } from "../src/compile/slice";
import { runSliced } from "../src/ui/sliced-run";

// A computation of `count` steps, each about a millisecond, that returns the sum of its step numbers.
function* slowSum(count: number): Steps<number> {
  let sum = 0;
  for (let step = 0; step < count; step++) {
    const until = performance.now() + 1;
    while (performance.now() < until);
    sum += step;
    yield;
  }
  return sum;
}

// Test-only (slice): the steps run at once, in slices, and in slices that are stopped at the second yield (the result is null,
// and `wanted` was asked twice).
export async function sliceStory(count: number) {
  const now = runNow(slowSum(count));
  const sliced = await runSliced(slowSum(count), () => true);
  let asked = 0;
  const stopped = await runSliced(slowSum(count), () => ++asked < 2);
  return { now, sliced, stopped, asked };
}
// ---- end slice ----
