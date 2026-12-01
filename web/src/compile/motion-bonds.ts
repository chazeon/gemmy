// Bonds of the whole-run scene (docs/plans/motion.md §10.7h). A frame-0 bond keeps its index and gets the runs of its
// trajectory pair; a baked pair that joins two shown points and is not a frame-0 bond becomes a new bond, appended after
// them and styled by the rule whose window holds its length on the frame it first forms.
import type { BondRule, SceneConfig } from "./config";
import { bestBondRule, rulesNaming } from "./bonds";
import { type BakedPairs, runsOf } from "./baked";
import type { Interval } from "./connectivity";
import type { Coloring } from "./style-resolve";
import type { MaterialTable } from "./material-table";
import type { PointImages } from "./motion-images";
import { type MotionMap, pointPositions } from "./motion";
import { normalizeRuns } from "./motion-runs";
import { pairKey, type PairKey } from "./pairs";
import { pointIndexOf } from "./point-index";
import type { BondPrimitive, Scene } from "../types";
import { COORDS, vec3At } from "../geom/axes";
import type { FrameArrays } from "../trajectory/coordinator";
import { type Shift, type Site, addShifts, negateShift } from "./sites";

export interface WholeBonds {
  bonds: BondPrimitive[]; // the frame-0 bonds, then the new ones
  runs: (Interval[] | null)[]; // per bond; null for a bond that is always alive
}

// Scratch for the two points whose distance picks a new bond's rule.
const endsScratch = new Float32Array(2 * COORDS);

export function wholeRunBonds(
  scene: Scene,
  map: MotionMap,
  frames: readonly FrameArrays[],
  images: PointImages,
  baked: BakedPairs,
  config: SceneConfig,
  materials: MaterialTable,
  coloring: Coloring,
): WholeBonds {
  const indexOfId = pointIndexOf(scene);
  const pairOf = new Map<PairKey, number>();
  for (let p = 0; p < baked.i.length; p++) pairOf.set(pairKey(baked.i[p], baked.j[p], vec3At(baked.shift, p)), p);

  const alive: (Interval[] | null)[] = scene.primitives.bonds.map((bond) => {
    const a = indexOfId.get(bond.a_point_id) as number;
    const b = indexOfId.get(bond.b_point_id) as number;
    const p = pairOf.get(pairKey(images.atom[a], images.atom[b], shiftBetween(images, a, b)));
    return p === undefined ? null : normalizeRuns(runsOf(baked, p));
  });
  const bonds = [...scene.primitives.bonds];
  const taken = new Set<string>(
    scene.primitives.bonds.map((bond) =>
      pointPairKey(indexOfId.get(bond.a_point_id) as number, indexOfId.get(bond.b_point_id) as number),
    ),
  );

  // Each pair is looked for from both ends. For two different atoms the second search only finds bonds the first
  // one did, and the taken set drops them; a self pair (an atom bonded to its own image) needs the second search.
  const addNewBond = (k: number, partner: number, p: number): void => {
    const key = pointPairKey(k, partner);
    if (taken.has(key)) return;
    taken.add(key);
    const siteK = images.siteAt(k);
    const siteQ = images.siteAt(partner);
    const runs = normalizeRuns(runsOf(baked, p));
    // A pair alive on no frame never forms: it has no length to pick its rule by, and nothing to draw.
    if (runs.length === 0) return;
    const rule = bondRuleAt(config.bonds, siteK, siteQ, lengthAt(map, frames, images, k, partner, runs[0].start));
    const { material, bMaterial } = coloring.bond(materials, rule, siteK, siteQ);
    bonds.push({
      id: `bond_${bonds.length}_${rule.a}_${rule.b}`,
      a_point_id: scene.points[k].id,
      b_point_id: scene.points[partner].id,
      radius: rule.radius,
      material_id: material,
      b_material_id: bMaterial,
      a_element: siteK.element,
      b_element: siteQ.element,
      a_label: siteK.label,
      b_label: siteQ.label,
      style: rule.style,
    });
    alive.push(runs);
  };
  for (let p = 0; p < baked.i.length; p++) {
    const shift = vec3At(baked.shift, p);
    for (const k of images.pointsOf(baked.i[p])) {
      const partner = images.find(baked.j[p], addShifts(images.image[k], shift));
      if (partner !== undefined) addNewBond(k, partner, p);
    }
    for (const k of images.pointsOf(baked.j[p])) {
      const partner = images.find(baked.i[p], addShifts(images.image[k], negateShift(shift)));
      if (partner !== undefined) addNewBond(k, partner, p);
    }
  }
  return { bonds, runs: alive };
}

// The shift from atom a's image to atom b's, as a pair's shift: whole cells from a to b.
function shiftBetween(images: PointImages, a: number, b: number): Shift {
  const [ax, ay, az] = images.image[a];
  const [bx, by, bz] = images.image[b];
  return [bx - ax, by - ay, bz - az];
}

// The identity of an unordered pair of scene points, by their indices.
function pointPairKey(a: number, b: number): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

// The distance between two scene points on a frame, in Å.
function lengthAt(
  map: MotionMap,
  frames: readonly FrameArrays[],
  images: PointImages,
  a: number,
  b: number,
  frame: number,
): number {
  pointPositions([map.points[images.motionOf[a]], map.points[images.motionOf[b]]], frames, frame, endsScratch);
  return Math.hypot(
    endsScratch[0] - endsScratch[COORDS],
    endsScratch[1] - endsScratch[COORDS + 1],
    endsScratch[2] - endsScratch[COORDS + 2],
  );
}

// The rule that draws the pair at this length, as the static compile picks it (bestBondRule). The positions are float32
// and the bake's distances are too, so a pair on an edge of a window can fall just outside it here: it takes the first rule that
// names the pair. The bake only bakes pairs some visible rule names, so one is found.
function bondRuleAt(rules: BondRule[], a: Site, b: Site, length: number): BondRule {
  const rule = bestBondRule(rules, a, b, length) ?? rulesNaming(rules, a, b)[0];
  if (rule === undefined) throw new Error(`motion: no visible bond rule names ${a.label}-${b.label}`);
  return rule;
}
