// The one-frame compile (phase-4 contract §4, stages 5 to 13): the frame's facts (frame-facts.ts) to a keyed document.
// The stages read the facts only: the placed images, the graph, the pair test and the hull at a center image. A structure's
// facts come from its geometry; a run's frame, from the settled stages (run-facts.ts). The stages are compile/pipeline.ts's
// order, with the KeyedAssembler in place of the positional one.

import { type ClusterSpec, findClusters } from "@/build/compile/clusters";
import { type ArrowSpec, makeDisplacements, type VectorMap } from "@/build/compile/displacements";
import { type LabelMap } from "@/build/compile/labels";
import { applySelection, type CheckedRef } from "@/build/compile/selection";
import { type SceneConfig, selectIsActive } from "@/build/config/config";
import { schemeTableOf } from "@/build/config/config-kind";
import { closingBonds, completeLigand, completionRules, findBonds } from "@/build/rules/bonds";
import { cellBox } from "@/build/rules/lattice";
import { coveredBy, type PolyhedronSpec, rulesForCenter } from "@/build/rules/polyhedra";
import { styledHulls } from "@/build/rules/rule-styles";
import { type PointKey, pointKey, type Site } from "@/build/rules/sites";
import { Coloring, visibleSites } from "@/build/rules/style-resolve";
import { type Vec3 } from "@/core/model/ids";
import { type Scene } from "@/core/model/scene";
import { type NeighborSource, type Structure } from "@/read/structure/structure";
import { KeyedAssembler } from "./assemble";
import { type FrameFacts, type Hull, type HullId, structureFacts } from "./frame-facts";
import { type FrameDraft } from "./style-facts";
import { displayBox } from "./window";

// The stages' inputs beyond the facts: the config, the header's origin and the structure's comment and made-up corner
// (the scheme's kind too), the displacement vectors (undefined when displacements are off) and the warnings.
export interface FrameSetup {
  config: SceneConfig;
  structure: Structure;
  origin: Vec3;
  vectors: VectorMap | undefined;
  warnings: string[];
}

// The inputs the files give to a structure: the displacement vectors and the label overrides.
export interface FrameInputs {
  vectors: VectorMap | undefined;
  labels: LabelMap;
}

// The compile of a structure at N = 1 (§4). Warnings collect the messages the stages raise without failing.
export function compileStructureFrame(
  structure: Structure,
  source: NeighborSource,
  config: SceneConfig,
  inputs: FrameInputs,
  warnings: string[] = [],
): Scene {
  const facts = structureFacts(structure, source, config, inputs.labels);
  return compileFacts(facts, { config, structure, origin: structure.origin, vectors: inputs.vectors, warnings });
}

// The stages 5 to 13 of one frame, on its facts (§4).
export function compileFacts(facts: FrameFacts, setup: FrameSetup): Scene {
  return draftFacts(facts, setup).doc;
}

// The same, with the style facts of the frame's records beside the document (style-facts.ts): the run keeps them for repaints.
export function draftFacts(facts: FrameFacts, setup: FrameSetup): FrameDraft {
  const { config, structure, warnings } = setup;
  const shown = selectedImages(facts, config);
  const markedCenters = facts.refs.highlight.map((ref) => facts.resolveRef(ref));
  const marked = new Set(markedCenters.map(pointKey));
  const { specs, ids } = polyhedraToShow(shown, markedCenters, facts, config, warnings);
  const labels = new Map([...facts.byIndex.values()].map((site) => [site.label, site.element] as const));
  const coloring = new Coloring(config, schemeTableOf(structure, config), labels);
  const asm = new KeyedAssembler(coloring, facts.wrapShift, coveredBy(specs));

  for (const site of shown) asm.addSite(site);
  for (const spec of clusterSpecsOf(shown, facts, config, warnings)) {
    asm.addCluster(spec, marked.size > 0 && !spec.members.some((site) => marked.has(pointKey(site))));
  }
  for (const bond of findBonds(
    shown,
    facts.byIndex,
    facts.graph,
    config.bonds,
    facts.cell,
    facts.test,
    selectIsActive(config.select),
  )) {
    asm.addSite(bond.a);
    asm.addSite(bond.b);
    asm.addBond(bond);
  }
  addPolyhedra(asm, specs, ids, marked, facts, config);
  if (config.displacements.enabled) {
    asm.addArrows(arrowsOf(asm, setup.vectors ?? {}, facts, config));
  }
  for (const bond of closingBonds(
    [...asm.drawn.values()],
    facts.byIndex,
    facts.graph,
    config.bonds,
    facts.cell,
    facts.test,
  )) {
    asm.addBond(bond);
  }

  const doc = asm.toDocument({
    cell: cellBox(facts.cell, {}),
    origin: setup.origin,
    display_box: displayBox(facts.window, facts.cell, asm.sphereFractions),
    made_up_box: structure.madeUpCorner === null ? null : { origin: structure.madeUpCorner, vectors: facts.cell },
    source_comment: structure.comment,
  });
  return { doc, facts: asm.toStyleFacts() };
}

// The images the selection keeps (stage 5): the placed images that `labels` or `indices` name (all of their copies), then
// the shell of `shell_of`, its center and ligands (added to the kept set). An empty selection keeps every placed image.
function selectedImages(facts: FrameFacts, config: SceneConfig): Site[] {
  const { select } = config;
  if (!selectIsActive(select)) return facts.placed;
  const kept =
    select.labels.length === 0 && select.indices.length === 0
      ? []
      : applySelection(
          facts.placed,
          select,
          null,
          facts.byIndex,
          facts.file,
          facts.graph,
          config.polyhedra,
          facts.cell,
          facts.periodic,
        );
  const shell = facts.refs.select;
  if (shell === null) return kept;
  const [center, ligands] = shellOf(facts, config, shell);
  const have = new Set(kept.map(pointKey));
  for (const site of [center, ...ligands]) {
    if (!have.has(pointKey(site))) kept.push(site);
  }
  return kept;
}

// The center a ref names and its polyhedron ligands: the ligands of every hull it has, in rule order, each once (§4 stage 5).
function shellOf(facts: FrameFacts, config: SceneConfig, ref: CheckedRef): [Site, Site[]] {
  const center = facts.resolveRef(ref);
  const ligands: Site[] = [];
  const seen = new Set<PointKey>();
  for (const rule of rulesForCenter(config.polyhedra, center)) {
    const spec = facts.hullAt(center, rule).spec;
    if (spec === null) continue;
    for (const site of spec.ligands) {
      if (!seen.has(pointKey(site))) {
        seen.add(pointKey(site));
        ligands.push(site);
      }
    }
  }
  return [center, ligands];
}

// The polyhedra to draw (stage 6): each shown center's hulls by rule (a copy only under image_centers), then the hull of each
// highlighted center and rule the placed pass has no hull for (R12.4: the fallback is per (center, rule)), with the styles
// applied. A center named twice is looked up once (R11.5). Warnings: the rule book's skip message, as it always was. `ids`
// gives each drawn hull its occurrence (its polyhedron key's ligand and face identities), by hullKey.
function polyhedraToShow(
  shown: Site[],
  markedCenters: Site[],
  facts: FrameFacts,
  config: SceneConfig,
  warnings: string[],
): { specs: PolyhedronSpec[]; ids: Map<string, HullId> } {
  const specs: PolyhedronSpec[] = [];
  const ids = new Map<string, HullId>();
  const add = (hull: Hull) => {
    if (hull.spec === null) return;
    specs.push(hull.spec);
    ids.set(hullKey(hull.spec), hull.occurrence);
  };
  for (const center of shown) {
    for (const rule of rulesForCenter(config.polyhedra, center)) {
      if (center.copy && !rule.image_centers) continue;
      const hull = facts.hullAt(center, rule);
      if (hull.warning !== null) warnings.push(hull.warning);
      add(hull);
    }
  }
  const placed = new Set(specs.map(hullKey));
  const centers = [...new Map(markedCenters.map((center) => [pointKey(center), center])).values()];
  const fallback: Hull[] = [];
  for (const center of centers) {
    for (const rule of rulesForCenter(config.polyhedra, center)) {
      const hull = facts.hullAt(center, rule);
      if (hull.warning !== null) warnings.push(hull.warning);
      if (hull.spec !== null && !placed.has(hullKey(hull.spec))) fallback.push(hull);
    }
  }
  fallback.forEach(add);
  const styled = styledHulls(specs, config.polyhedron_styles);
  return { specs: styled, ids };
}

// A hull's identity on one frame: its center's image and its rule.
function hullKey(spec: PolyhedronSpec): string {
  return `${pointKey(spec.center)}|${spec.ruleIndex}`;
}

// The clusters and rings of the rules, in rule order. With an active selection, a cluster is kept only when every member is
// shown (as the static compile's addClusters).
function clusterSpecsOf(shown: Site[], facts: FrameFacts, config: SceneConfig, warnings: string[]): ClusterSpec[] {
  const found = findClusters(
    shown,
    facts.byIndex,
    facts.graph,
    config.clusters,
    facts.cell,
    facts.test,
    config.cell.box,
    facts.periodic,
    config.cell.eps,
    warnings,
  );
  if (!selectIsActive(config.select)) return found;
  const shownKeys = new Set(shown.map(pointKey));
  return found.filter((spec) => spec.members.every((site) => shownKeys.has(pointKey(site))));
}

// Each polyhedron: its center and ligands, the bonds that complete each ligand (rules with complete: polyhedra), then the
// polyhedron, which is a ghost when some center is highlighted and this one is not.
function addPolyhedra(
  asm: KeyedAssembler,
  specs: PolyhedronSpec[],
  ids: Map<string, HullId>,
  marked: Set<string>,
  facts: FrameFacts,
  config: SceneConfig,
): void {
  const secondary = completionRules(config.bonds);
  for (const spec of specs) {
    asm.addSite(spec.center);
    for (const ligand of spec.ligands) {
      asm.addSite(ligand);
      for (const done of completeLigand(ligand, facts.byIndex, facts.graph, secondary, facts.cell, facts.test)) {
        asm.addSite(done.partner);
        asm.addBond({ a: ligand, b: done.partner, rule: done.rule });
      }
    }
    const id = ids.get(hullKey(spec)) as HullId;
    asm.addPolyhedron(spec, marked.size > 0 && !marked.has(pointKey(spec.center)), id);
  }
}

// The arrows (stage 11): the corners of each ref's polyhedron get their points; with no refs, every drawn site gets an arrow.
// Each group (a ref's shell, or the single group of every site) is its index in this order (§4.1).
function arrowsOf(
  asm: KeyedAssembler,
  vectors: VectorMap,
  facts: FrameFacts,
  config: SceneConfig,
): { arrow: ArrowSpec; group: number }[] {
  const disp = config.displacements;
  const refs = facts.refs.displacements.length > 0 ? facts.refs.displacements : facts.refs.highlight;
  const groups: { sites: Site[]; inwardFrom: Vec3 | null }[] = [];
  for (const ref of refs) {
    const [center, corners] = shellOf(facts, config, ref);
    for (const site of corners) asm.addSite(site);
    groups.push({ sites: corners, inwardFrom: disp.inward === "outside" ? center.position : null });
  }
  if (refs.length === 0) groups.push({ sites: [...asm.drawn.values()], inwardFrom: null });
  return groups.flatMap((group, index) => {
    const sites = disp.include_hidden
      ? group.sites
      : asm.uncovered(visibleSites(config, group.sites, asm.coloring.table));
    return makeDisplacements(sites, vectors, disp.scale, disp.style, group.inwardFrom).map((arrow) => ({
      arrow,
      group: index,
    }));
  });
}
