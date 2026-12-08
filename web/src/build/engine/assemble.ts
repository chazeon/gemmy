// The keyed assembler (phase-4 contract §4 stages 5 to 13, §6.1 and §6.2): the points, atoms, bonds, polyhedra, clusters,
// rings, arrows and topologies of a frame. Every record is keyed by its images, not numbered in the order it was added. The dedup
// and coverage rules are the assembler's: one bond per rule per pair, a bond a polyhedron covers is dropped, a hidden atom
// keeps its point and loses its sphere, a ghost keeps its color lightened. The stage helpers are called, not copied.

import { type ClusterSpec } from "@/build/compile/clusters";
import { type ArrowSpec } from "@/build/compile/displacements";
import { type SceneConfig } from "@/build/config/config";
import { type BondSpec, pairKey } from "@/build/rules/bonds";
import { type Covered, type PolyhedronSpec } from "@/build/rules/polyhedra";
import { styledBond } from "@/build/rules/rule-styles";
import { pointKey, type Site } from "@/build/rules/sites";
import { type Coloring, isHidden, styleFor } from "@/build/rules/style-resolve";
import { type Vec3 } from "@/core/model/ids";
import {
  type Arrow,
  type Atom,
  type Bond,
  type Cluster,
  type Face,
  type Point,
  type Polyhedron,
  type Rules,
  type Scene,
  type Topology,
  type TopologyKind,
} from "@/core/model/scene";
import { SCENE_SCHEMA_VERSION } from "@/core/model/scene-version";
import { siteRef } from "@/read/structure/atom-identity";
import { type HullId } from "./frame-facts";
import { arrowKeys, bondKeys, clusterKeys, imageKey, type Keyed, polyhedronKeys, ringKeys, topologyKey } from "./keys";
import { type End, endOf, type FrameStyleFacts } from "./style-facts";
import {
  DefinedMaterials,
  DISPLACEMENT_RADIUS,
  type PaintContext,
  paintArrow,
  paintAtom,
  paintBond,
  paintCluster,
  paintHull,
} from "./style-paint";
import { type AtomImage } from "./types";

// The header a document carries from the frame (§6.1): its boxes, origin and comment.
export type SceneHeader = Pick<Scene, "cell" | "origin" | "display_box" | "made_up_box" | "source_comment">;

// The image a site stands for: its file index and the integer shift that places it (the site's total shift).
function imageOf(site: Site): AtomImage {
  return { atom: site.index, n: [site.shift[0], site.shift[1], site.shift[2]] };
}

// The document's rule lists, in config order (§6.1): a bond rule is named "a-b" (bond rules have no name).
export function rulesOf(config: SceneConfig): Rules {
  return {
    bonds: config.bonds.map((rule) => `${rule.a}-${rule.b}`),
    polyhedra: config.polyhedra.map((rule) => rule.name || null),
    clusters: config.clusters.map((rule) => rule.name || null),
  };
}

export class KeyedAssembler {
  readonly config: SceneConfig;
  readonly materials: DefinedMaterials;
  // The records by their keys, in first-added order (the document's order).
  private readonly points = new Map<string, Point>();
  private readonly atoms: Atom[] = [];
  private readonly bonds: Bond[] = [];
  private readonly polyhedra: Polyhedron[] = [];
  private readonly clusters: Cluster[] = [];
  private readonly arrows: Arrow[] = [];
  private readonly topologies: Topology[] = [];
  // Every site that gets a point, by point key, in first-seen order (arrows and closing bonds follow it).
  readonly drawn = new Map<string, Site>();
  // The fractions of the atoms that have a sphere: the images an uncut open axis's outline spans (§2, "Outlines").
  readonly sphereFractions: Vec3[] = [];
  private readonly atomKeys = new Set<string>();
  private readonly bondKeySet = new Set<string>();
  // What each record was resolved from (style-facts.ts), by record key: the styling pass resolves them again.
  private readonly facts: FrameStyleFacts = {
    atoms: new Map(),
    bonds: new Map(),
    polyhedra: new Map(),
    clusters: new Map(),
    arrows: new Map(),
  };
  private readonly paint: PaintContext;

  // wrapShift: 3·N ints, the shift that wrapped each atom into the cell (refs are relative to it, §1.2).
  constructor(
    readonly coloring: Coloring,
    private readonly wrapShift: Int32Array,
    private readonly covered: Covered = { centers: new Set(), pairs: new Set() },
  ) {
    this.config = coloring.config;
    this.materials = new DefinedMaterials(this.config.materials);
    this.paint = { coloring, materials: this.materials };
  }

  // The element the fallback color of a label reads on this frame: the lookup over the present atoms, else the label itself.
  private fallbackOf(label: string): string {
    return this.coloring.elementOf.get(label) ?? label;
  }

  // The sites a covering polyhedron does not hide.
  uncovered(sites: Site[]): Site[] {
    return sites.filter((site) => !this.covered.centers.has(pointKey(site)));
  }

  // Registers the site's point and its atom (unless hidden or covered), and remembers the site as drawn.
  addSite(site: Site): string {
    const key = this.addAtom(site);
    if (!this.drawn.has(key)) this.drawn.set(key, site);
    return key;
  }

  // The point of a site, registered on first use. Its ref is what the user types for the image (siteRef).
  pointOf(site: Site): string {
    const key = imageKey(imageOf(site));
    if (!this.points.has(key)) {
      this.points.set(key, {
        key,
        element: site.element,
        label: site.label,
        position: site.position,
        fractional: site.fractional,
        ref: siteRef(site, this.wrapOf(site.index)),
      });
    }
    return key;
  }

  // The atom of a site: one per image, none for a hidden or covered site (its point stays).
  private addAtom(site: Site): string {
    const key = this.pointOf(site);
    const style = styleFor(this.config, site, this.coloring.table);
    if (this.atomKeys.has(key) || isHidden(style) || this.covered.centers.has(pointKey(site))) return key;
    const facts = { end: endOf(site) };
    this.facts.atoms.set(key, facts);
    this.atoms.push({ key, point: key, ...paintAtom(facts, this.paint) });
    this.atomKeys.add(key);
    this.sphereFractions.push(site.fractional);
    return key;
  }

  // The bond its rule draws between two points, in the look the style rules give it. One bond per rule per pair; a bond
  // a polyhedron covers is not drawn and registers no point (as the static assembler).
  addBond(bond: BondSpec): void {
    if (this.covered.pairs.has(pairKey(pointKey(bond.a), pointKey(bond.b)))) return;
    const a = this.pointOf(bond.a);
    const keyed = bondKeys(imageOf(bond.a), imageOf(bond.b), this.config.bonds.indexOf(bond.rule));
    this.pointOf(bond.b);
    if (this.bondKeySet.has(keyed.key)) return;
    this.bondKeySet.add(keyed.key);
    if (!styledBond(bond.rule, this.config.bond_styles, bond.a, bond.b).visible) return;
    // The canonical order puts one end first; materials[0] belongs to points[0], so the facts list the ends in that order.
    const [first, second] = keyed.ends.map(imageKey);
    const ends: [Site, Site] = first === a ? [bond.a, bond.b] : [bond.b, bond.a];
    const rule = this.config.bonds.indexOf(bond.rule);
    const facts = { rule, ends: [endOf(ends[0]), endOf(ends[1])] as [End, End] };
    this.facts.bonds.set(keyed.key, facts);
    this.bonds.push({
      key: keyed.key,
      entity: keyed.entity,
      points: [first, second] as [string, string],
      rule,
      ...paintBond(facts, this.paint),
    });
  }

  // A polyhedron: its center and ligands are registered by the caller (their bonds too), and its hull lists the ligands in
  // their order. Its name is the drawn name (§6.1). Its key carries the hull occurrence's epoch and hull (§6.2).
  addPolyhedron(spec: PolyhedronSpec, ghost: boolean, occurrence: HullId): void {
    const center = this.pointOf(spec.center);
    const ligands = spec.ligands.map((ligand) => this.pointOf(ligand));
    const keyed = polyhedronKeys(imageOf(spec.center), spec.ruleIndex, occurrence.epoch, occurrence.hull);
    const topology = this.addTopology(keyed, "hull", ligands, spec.faces);
    const facts = {
      rule: spec.ruleIndex,
      center: endOf(spec.center),
      ligands: spec.ligands.map(endOf),
      fallback: this.fallbackOf(spec.center.label),
      ghost,
    };
    this.facts.polyhedra.set(keyed.key, facts);
    this.polyhedra.push({
      key: keyed.key,
      entity: keyed.entity,
      name: spec.name,
      center,
      ligands,
      rule: spec.ruleIndex,
      topology,
      mode: spec.rule.topology_mode,
      ...paintHull(facts, this.paint),
    });
  }

  // A cluster or a ring: its members in canonical order (clusterKeys sorts them, ringKeys takes the cycle's order), its
  // centroid as a computed point keyed by the cluster's key, and its topology over the members (and the centroid for a
  // ring). The faces are the spec's, renumbered to the canonical member order.
  addCluster(spec: ClusterSpec, ghost: boolean): void {
    const ruleIndex = this.config.clusters.indexOf(spec.rule);
    const isRing = spec.rule.kind === "ring";
    const specImages = spec.members.map((member) => imageOf(member));
    const keyed = isRing ? ringKeys(ruleIndex, specImages) : clusterKeys(ruleIndex, specImages);
    for (const member of spec.members) this.addSite(member);
    const memberPoints = keyed.members.map(imageKey);
    const centroid = this.addComputed(keyed.key, spec.centroid, spec.centroidFractional);
    const specOrder = specImages.map((image) => keyed.members.findIndex((m) => imageKey(m) === imageKey(image)));
    const faces = spec.faces.map((face): Face => face.map((i) => (i < specOrder.length ? specOrder[i] : i)) as Face);
    const topology = this.addTopology(
      keyed,
      isRing ? "ring" : "hull",
      isRing ? [...memberPoints, centroid] : memberPoints,
      faces,
    );
    const members: End[] = [];
    spec.members.forEach((member, at) => {
      members[specOrder[at]] = endOf(member);
    });
    // The fallback reads the rule's first atom name, which need not be a member (R30.1).
    const name = spec.rule.atoms[0];
    const facts = {
      rule: ruleIndex,
      members,
      fallback: spec.rule.match === "elements" ? name : this.fallbackOf(name),
      ghost,
    };
    this.facts.clusters.set(keyed.key, facts);
    this.clusters.push({
      key: keyed.key,
      entity: keyed.entity,
      members: memberPoints,
      centroid,
      rule: ruleIndex,
      topology,
      ...paintCluster(facts, this.paint),
    });
  }

  // Arrows, one per (site image, group), all in the displacement material. Resolved per arrow, so no arrow-less document
  // lists it (R13.2).
  addArrows(arrows: { arrow: ArrowSpec; group: number }[]): void {
    for (const { arrow, group } of arrows) {
      const keyed = arrowKeys(imageOf(arrow.site), group);
      const facts = { end: endOf(arrow.site) };
      this.facts.arrows.set(keyed.key, facts);
      this.arrows.push({
        key: keyed.key,
        entity: keyed.entity,
        point: this.pointOf(arrow.site),
        vector: arrow.vector,
        mode: arrow.mode,
        anchor: arrow.anchor,
        radius: DISPLACEMENT_RADIUS,
        ...paintArrow(facts, this.paint),
      });
    }
  }

  // What each record was resolved from, by record key (style-facts.ts).
  toStyleFacts(): FrameStyleFacts {
    return this.facts;
  }

  // The document: the header, the rule lists and every record, with the schema version. Order is free (R52.1): the tests sort.
  toDocument(header: SceneHeader): Scene {
    return {
      schema_version: SCENE_SCHEMA_VERSION,
      ...header,
      rules: rulesOf(this.config),
      materials: Object.fromEntries(this.materials.materials),
      points: [...this.points.values()],
      topologies: this.topologies,
      atoms: this.atoms,
      bonds: this.bonds,
      polyhedra: this.polyhedra,
      clusters: this.clusters,
      arrows: this.arrows,
    };
  }

  // The wrapping shift of an atom, from the flat 3·N array.
  private wrapOf(atom: number): Vec3 {
    return [this.wrapShift[3 * atom], this.wrapShift[3 * atom + 1], this.wrapShift[3 * atom + 2]];
  }

  // A computed point (a cluster's centroid): no element and no ref, its fractional from its position (§6.1).
  private addComputed(clusterKey: string, position: Vec3, fractional: Vec3): string {
    const key = `c:${clusterKey}`;
    if (!this.points.has(key)) {
      this.points.set(key, { key, element: "", position, fractional, ref: "" });
    }
    return key;
  }

  // The topology of a polyhedron or cluster, keyed by its owner ("t:" plus the owner's key).
  private addTopology(owner: Keyed, kind: TopologyKind, points: string[], faces: Face[]): string {
    const key = topologyKey(owner.key);
    this.topologies.push({ key, kind, points, faces: faces.map((face): Face => [...face]) });
    return key;
  }
}
