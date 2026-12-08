// The compile area's node entry (tests/ts_bundle.py `ts_entry("compile")`): the site stages, bonds, polyhedra, clusters,
// selection of a static compile, and the compile of a structure and a config to a scene. Bond, polyhedron
// and selection helpers take plain rows, since a Map and a list of Sites do not survive JSON. Run by tests/rules/test_ts_bonds.py,
// test_ts_sites.py, test_ts_clusters.py, test_ts_compile.py, test_ts_periodic.py and test_golden.py.

export { resolvedPeriodic } from "@/build/config/config";
export { convexHullFaces, isPlanar } from "@/build/rules/hull";
export {
  axisRange,
  boxShifts,
  cellBox,
  MAX_BOX_SITES,
  MAX_IMAGES_PER_AXIS,
  offset,
  resolveBox,
  snap,
  withinLimits,
  wrapShift,
} from "@/build/rules/lattice";
export { baseBox, pointKey } from "@/build/rules/sites";
export { isFlatRing } from "../../src/build/compile/clusters";
export { DisplacementFileError, loadDisplacementFile, makeDisplacements } from "../../src/build/compile/displacements";
export { applyLabels, LabelError, loadLabelFile } from "../../src/build/compile/labels";
export { siteRef } from "../../src/read/structure/atom-identity";
export { initStructureReader } from "../../src/read/structure/fastatoms";
export { readStructure } from "../support/read";

import {
  type BondRule,
  type ClusterRule,
  type PolyhedronRule,
  parseSceneConfig,
  resolvedPeriodic,
  type SelectConfig,
} from "@/build/config/config";
import { MapFileSource } from "@/build/config/files";
import { labelsOf } from "@/build/detect/default-rules";
import {
  buildNeighborGraph,
  closingBonds,
  completeLigand,
  completionRules,
  findBonds,
  type Neighbor,
  type NeighborGraph,
} from "@/build/rules/bonds";
import { type BoxRanges, type LatticeRows, type LimitRanges, snap } from "@/build/rules/lattice";
import { windowTest } from "@/build/rules/pair-test";
import { findPolyhedra } from "@/build/rules/polyhedra";
import {
  baseBox,
  buildSites,
  nameMatches,
  pointKey,
  type Site,
  selectSites,
  snapSites,
  wrapSites,
} from "@/build/rules/sites";
import { labeledStructureOf, panelFacts } from "../../src/app/react/style-panel/panel-facts";
import { type StructureModel } from "../../src/app/tab/structure-model";
import { findClusters } from "../../src/build/compile/clusters";
import { applyLabels, loadLabelFile } from "../../src/build/compile/labels";
import { labeledStructure } from "../../src/build/compile/pipeline";
import {
  applySelection,
  checkRef,
  type FileAtoms,
  polyhedronShell,
  resolveCenter,
} from "../../src/build/compile/selection";
import { type Vec3 } from "../../src/core/model/ids";
import { parseSiteRef } from "../../src/read/structure/atom-identity";
import { neighborSource } from "../../src/read/structure/neighbors";
import { type Structure } from "../../src/read/structure/structure";
import { readStructure } from "../support/read";

// Bond, polyhedron and selection helpers for tests/rules/test_ts_bonds.py. A Map and a list of Sites do not survive JSON,
// so each helper takes plain rows (sites as they are, the neighbor graph as [index, neighbors] rows) and returns
// plain rows. A point is named by its pointKey.
export type GraphRows = [number, Neighbor[]][];

export type BondRow = [string, string, number];

const graphOf = (rows: GraphRows): NeighborGraph => new Map(rows);

const byIndexOf = (sites: Site[]): Map<number, Site> => new Map(sites.map((site) => [site.index, site]));

// The file's atoms as JSON gives them: how many there are, and which are far (they have no base site).
export interface FileRows {
  count: number;
  far: number[];
}

const fileOf = (rows: FileRows): FileAtoms => ({
  count: rows.count,
  far: { cutoff: 0, atoms: Int32Array.from(rows.far) },
});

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
  cell: LatticeRows,
  strict: boolean,
): BondRow[] {
  return findBonds(shown, byIndexOf(base), graphOf(graph), rules, cell, windowTest, strict).map((spec) => [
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
  cell: LatticeRows,
): BondRow[] {
  return closingBonds(shown, byIndexOf(base), graphOf(graph), rules, cell, windowTest).map((spec) => [
    pointKey(spec.a),
    pointKey(spec.b),
    rules.indexOf(spec.rule),
  ]);
}

// Completion of one ligand: [partner key, index of the bond rule] per completion.
export function completionRows(
  bondRules: BondRule[],
  ligand: Site,
  base: Site[],
  graph: GraphRows,
  cell: LatticeRows,
): [string, number][] {
  return completeLigand(ligand, byIndexOf(base), graphOf(graph), completionRules(bondRules), cell, windowTest).map(
    (done) => [pointKey(done.partner), bondRules.indexOf(done.rule)],
  );
}

// Polyhedra for the given centers: the center key, ligand keys and positions in order, the name and the faces.
export function findPolyhedraRows(
  centers: Site[],
  base: Site[],
  graph: GraphRows,
  rules: PolyhedronRule[],
  cell: LatticeRows,
) {
  return findPolyhedra(centers, byIndexOf(base), graphOf(graph), rules, cell, windowTest).map((spec) => ({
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
  file: FileRows,
  graph: GraphRows,
  rules: PolyhedronRule[],
  cell: LatticeRows,
  periodic: [boolean, boolean, boolean],
): string[] {
  const shell = select.shell_of === null ? null : checkRef(select.shell_of, "select.shell_of", periodic);
  return applySelection(shown, select, shell, byIndexOf(base), fileOf(file), graphOf(graph), rules, cell, periodic).map(
    pointKey,
  );
}

// The center a ref names and its polyhedron ligands (keys).
export function polyhedronShellKeys(
  ref: number | string,
  base: Site[],
  file: FileRows,
  graph: GraphRows,
  rules: PolyhedronRule[],
  cell: LatticeRows,
  periodic: [boolean, boolean, boolean],
): [string, string[]] {
  const checked = checkRef(ref, "ref", periodic);
  const [center, ligands] = polyhedronShell(
    checked,
    byIndexOf(base),
    fileOf(file),
    graphOf(graph),
    rules,
    cell,
    periodic,
  );
  return [pointKey(center), ligands.map(pointKey)];
}

export function resolveCenterKey(
  ref: number | string,
  base: Site[],
  file: FileRows,
  cell: LatticeRows,
  periodic: [boolean, boolean, boolean],
): string {
  return pointKey(resolveCenter(checkRef(ref, "ref", periodic), byIndexOf(base), fileOf(file), cell, periodic));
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
  cell: LatticeRows,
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
export async function siteStages(
  text: string,
  fileName: string,
  cells: Record<string, unknown>,
  labelText: string | null,
) {
  const { structure } = await readStructure(text, { fileName });
  const periodic = resolvedPeriodic({ periodic: (cells.periodic ?? null) as boolean[] | null }, structure.pbc);
  const eps = (cells.eps ?? 1e-4) as number;
  const box = (cells.box ?? {}) as BoxRanges;
  const limits = (cells.limits ?? cells.cartesian_limits ?? null) as LimitRanges | null;
  const labels = labelText === null ? {} : loadLabelFile("labels.json", labelText);
  const source = neighborSource(structure, periodic);
  const cell = source.cell;
  const built = applyLabels(buildSites(structure, source, source.far(0)), labels);
  const snapped = snapSites(built, cell, eps, periodic);
  const wrapped = wrapSites(snapped, cell, periodic);
  const boxed = baseBox(wrapped, cell, box, periodic, eps);
  return { built, snapped, wrapped, boxed, selected: selectSites(boxed, limits) };
}

// The warnings findPolyhedra pushes (a center whose ligands have no hull), for tests/rules/test_ts_bonds.py.
export function findPolyhedraWarnings(
  centers: Site[],
  base: Site[],
  graph: GraphRows,
  rules: PolyhedronRule[],
  cell: LatticeRows,
): string[] {
  const warnings: string[] = [];
  findPolyhedra(centers, byIndexOf(base), graphOf(graph), rules, cell, windowTest, warnings);
  return warnings;
}

// The clusters of a structure text as plain rows, for tests/compile/test_ts_clusters.py: the display-box sites (siteStages),
// the neighbor graph (cutoff: the largest rule max_distance, or 0) and findClusters, with the warnings it gives. `cells`
// is the cells table as JSON gives it (periodic, eps, box). Each cluster: member point keys in order,
// centroid, centroidFractional, faces, name, and the index of its rule.
export async function clusterRows(
  text: string,
  fileName: string,
  cells: Record<string, unknown>,
  rules: ClusterRule[],
) {
  const { structure } = await readStructure(text, { fileName });
  const periodic = resolvedPeriodic({ periodic: (cells.periodic ?? null) as boolean[] | null }, structure.pbc);
  const eps = (cells.eps ?? 1e-4) as number;
  const box = (cells.box ?? {}) as BoxRanges;
  const source = await neighborSource(structure, periodic);
  const stages = await siteStages(text, fileName, cells, null);
  const cutoff = Math.max(0, ...rules.map((rule) => rule.max_distance));
  const graph = buildNeighborGraph(source, cutoff);
  const byIndex = new Map(stages.snapped.map((site) => [site.index, site]));
  const warnings: string[] = [];
  const found = findClusters(
    stages.boxed,
    byIndex,
    graph,
    rules,
    source.cell,
    windowTest,
    box,
    periodic,
    eps,
    warnings,
  );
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

// Test-only (panel facts): the panel's distances of a structure text, read for each config in turn, as one model's panel
// reads them: a config edit reads them again only when the resolved periodic flags change (app/react/style-panel/panel-facts.ts).
export async function panelDistanceSequence(fileName: string, text: string, configs: unknown[]) {
  const { structure } = await readStructure(text, { fileName });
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
// (labels.file renames atoms), as the panel reads them: the labels the compile gives the atoms (app/react/style-panel/panel-facts.ts).
export async function panelLabelsWithFile(
  fileName: string,
  text: string,
  configRaw: unknown,
  files: Record<string, string>,
) {
  const { structure } = await readStructure(text, { fileName });
  const config = parseSceneConfig(configRaw);
  const model = {
    structure,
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

// Test-only (cell key): the key a config's neighbor source is built for, against a structure's pbc (the graph's neighbors node).
export function cellKeyOf(configRaw: unknown, pbc: boolean[]): string {
  return JSON.stringify(resolvedPeriodic(parseSceneConfig(configRaw).cell, pbc));
}
