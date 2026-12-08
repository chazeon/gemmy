// Coordination polyhedra: which centers get one, their ligand images and hull faces (compile/polyhedra.py).

import { type PolyhedronRule } from "@/build/config/config";
import { type NeighborGraph, pairKey, siteAt } from "./bonds";
import { type Triangle } from "./canonical-faces";
import { convexHullFaces, isPlanar, MIN_POLYGON_CORNERS } from "./hull";
import { type LatticeRows } from "./lattice";
import { type PairTest } from "./pair-test";
import {
  addShifts,
  image,
  isExcepted,
  type Named,
  type PointKey,
  pointKey,
  ruleNameMatches,
  ruleNames,
  type Site,
} from "./sites";

export interface PolyhedronSpec {
  center: Site;
  ligands: Site[]; // periodic images
  faces: Triangle[];
  rule: PolyhedronRule;
  ruleIndex: number;
  name: string;
}

// What a rule names: a polyhedron rule, or a style rule (which has no window).
type PolyhedronNames = Pick<PolyhedronRule, "center" | "match" | "except"> & { ligands?: readonly string[] };

// Whether the rule's center is this site's label (match "labels") or element (match "elements"), and the rule does not
// leave the site out (`except`).
export function namesCenter(rule: PolyhedronNames, site: Named): boolean {
  return ruleNameMatches(rule.match, rule.center, site) && !isExcepted(rule.except, site);
}

// The visible rules that name this site as a center.
export function rulesForCenter(rules: PolyhedronRule[], center: Site): PolyhedronRule[] {
  return rules.filter((rule) => rule.visible && namesCenter(rule, center));
}

// Whether the site is one of the rule's ligand names and not one it leaves out (`except`).
export function isLigand(rule: PolyhedronNames, site: Named): boolean {
  return ruleNames(rule.match, rule.ligands, site) && !isExcepted(rule.except, site);
}

// Whether a rule names a hull: it takes the hull's center, and, when it names ligands, one of the hull's ligands is among
// them (a style rule without ligands names every hull of its center).
export function namesHull(rule: PolyhedronNames, center: Named, ligands: Named[]): boolean {
  return namesCenter(rule, center) && (rule.ligands === undefined || ligands.some((ligand) => isLigand(rule, ligand)));
}

// What the polyhedra that hide their covered bonds draw in place of atoms and bonds: the point keys of their centers, and
// the bonds (as the pair keys of their two ends, bonds.ts pairKey) between each such center and its ligands.
export interface Covered {
  centers: Set<PointKey>;
  pairs: Set<string>;
}

// The center atoms and center-ligand bonds that the drawn polyhedra with `hide_covered_bonds` cover. Each hull covers the
// bonds to its own ligands only; the membership of every hull is settled before this runs.
export function coveredBy(specs: PolyhedronSpec[]): Covered {
  const hiding = specs.filter((spec) => spec.rule.hide_covered_bonds);
  return {
    centers: new Set(hiding.map((spec) => pointKey(spec.center))),
    pairs: new Set(
      hiding.flatMap((spec) => spec.ligands.map((ligand) => pairKey(pointKey(spec.center), pointKey(ligand)))),
    ),
  };
}

// The name of a rule's polyhedron: its own name, or the default `<center><ligands><count>` when it has none. An empty
// name takes the default. Same as polyhedron_name in compile/polyhedra.py.
export function polyhedronName(rule: PolyhedronRule, cn: number): string {
  return rule.name || `${rule.center}${[...rule.ligands].sort().join("")}${cn}`;
}

// Why a center has no polyhedron: its ligands have no hull. Same text as compile/polyhedra.py skipped_message.
export function skippedMessage(center: Site, rule: PolyhedronRule, cn: number): string {
  const name = polyhedronName(rule, cn);
  const shiftText = `(${center.shift.join(", ")})`;
  // Two or more ligands without a hull must lie on one line; fewer than two cannot make one.
  const reason = cn >= 2 ? "its ligands are collinear" : `it has only ${cn} ligand(s)`;
  return (
    `polyhedron ${name} skipped for center ${center.label} (atom ${center.index}, image ${shiftText}): ${reason}, ` +
    `so there is no polygon to draw (a polygon needs ${MIN_POLYGON_CORNERS} ligands that are not on one line)`
  );
}

// A flat polygon has no inside: each triangle is drawn once from each side (the opposite winding), so the renderers,
// which cull back faces, show it from either side.
export function withBackFaces(faces: Triangle[]): Triangle[] {
  return [...faces, ...faces.map(([i, j, k]): Triangle => [i, k, j])];
}

// Polyhedra for the centers that meet their rule's coordination. A center whose ligands have no hull (on a line, or
// fewer than 3) is skipped, and a message naming it is pushed to `warnings` when given.
export function findPolyhedra(
  centers: Site[],
  byIndex: Map<number, Site>,
  graph: NeighborGraph,
  rules: PolyhedronRule[],
  cell: LatticeRows,
  test: PairTest,
  warnings?: string[],
): PolyhedronSpec[] {
  const out: PolyhedronSpec[] = [];
  for (const center of centers) {
    for (const rule of rulesForCenter(rules, center)) {
      if (center.copy && !rule.image_centers) continue;
      const ligands: Site[] = [];
      const seen = new Set<PointKey>();
      for (const nb of graph.get(center.index) ?? []) {
        const base = siteAt(byIndex, nb.index);
        if (!isLigand(rule, base)) continue;
        const ligand = image(base, addShifts(center.shift, nb.shift), cell);
        if (!test(rule, center, ligand, nb.shift, nb.distance)) continue;
        const key = pointKey(ligand);
        if (seen.has(key)) continue;
        seen.add(key);
        ligands.push(ligand);
      }
      const cn = ligands.length;
      if (cn < rule.min_coordination || (rule.max_coordination !== null && cn > rule.max_coordination)) continue;
      const name = polyhedronName(rule, cn);
      const positions = ligands.map((ligand) => ligand.position);
      let faces = convexHullFaces(positions);
      if (faces.length === 0) {
        warnings?.push(skippedMessage(center, rule, cn));
        continue;
      }
      if (isPlanar(positions)) faces = withBackFaces(faces);
      out.push({ center, ligands, faces, rule, ruleIndex: rules.indexOf(rule), name });
    }
  }
  return out;
}
