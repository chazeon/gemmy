// The bake's rules, read from the scene and the config (docs/plans/motion.md §4 and §10.7h): one kind per distinct
// (label, element) of the scene's atom points, and the form distance of each kind pair that a visible bond rule or a
// visible polyhedron rule names. The worker bakes from these numbers alone, so it never sees a rule.
import type { PolyhedronRule, ResolvedConfig, SceneConfig } from "./config";
import { rulesNaming } from "./bonds";
import { breakDistanceOf, type ConnectivityOptions } from "./connectivity";
import type { BakeRules } from "./baked";
import type { MotionMap } from "./motion";
import { rulesForCenter, takesLigand } from "./polyhedra";
import type { Site } from "./sites";
import type { Scene } from "../types";

// The rules of a scene that has a pair rule (ui/trajectory-bake.ts rulesFor asks only for those: the window's atom runs are
// computed on the page, from the frames, so an atoms-only trajectory has no bake). A bake with no pair rule has zero
// distances, so it bakes no pairs. `atomCount` is the trajectory's atoms per frame. An atom that no scene point follows
// gets kind -1.
export function bakeRules(
  scene: Scene,
  map: MotionMap,
  atomCount: number,
  config: ResolvedConfig,
  connectivity: ConnectivityOptions,
  skin: number,
): BakeRules {
  // All the rules, hidden ones too: a hidden label rule still takes its pair from the element rules (rulesNaming and
  // takesLigand read the visibility themselves).
  const bondRules = config.bonds;
  const polyhedronRules = config.polyhedra;

  const kinds: Site[] = [];
  const kindOfKey = new Map<string, number>();
  const kindOf = new Int32Array(atomCount).fill(-1);
  map.points.forEach((motionPoint, m) => {
    const point = scene.points[map.scenePoint[m]];
    // The matchers below read only the label and the element, so a kind is keyed by those two.
    const key = JSON.stringify([point.label, point.element]);
    let kind = kindOfKey.get(key);
    if (kind === undefined) {
      kind = kinds.length;
      kindOfKey.set(key, kind);
      kinds.push(siteLike(point.label, point.element));
    }
    kindOf[motionPoint.atom] = kind;
  });

  const kindCount = kinds.length;
  const bondDistance = new Float64Array(kindCount * kindCount);
  const bondFloor = new Float64Array(kindCount * kindCount);
  const linkDistance = new Float64Array(kindCount * kindCount);
  const linkFloor = new Float64Array(kindCount * kindCount);
  for (let a = 0; a < kindCount; a++) {
    for (let b = 0; b < kindCount; b++) {
      const bond = windowOf(rulesNaming(bondRules, kinds[a], kinds[b]));
      bondDistance[a * kindCount + b] = bond.ceiling;
      bondFloor[a * kindCount + b] = bond.floor;
      const link = windowOf(rulesTaking(polyhedronRules, kinds[a], kinds[b]));
      linkDistance[a * kindCount + b] = link.ceiling;
      linkFloor[a * kindCount + b] = link.floor;
    }
  }
  return {
    kindOf,
    kindCount,
    // The scene was compiled with these periodic axes, so its bonds were found with them too.
    pbc: [...config.cell.periodic],
    bondDistance,
    bondFloor,
    linkDistance,
    linkFloor,
    hysteresis: connectivity.hysteresis,
    debounce: connectivity.debounce,
    skin,
  };
}

// The length past which each bond of the scene is broken: its rule's max distance pushed out by the hysteresis
// (breakDistanceOf), the largest when several visible rules name the pair, and Infinity for a bond no visible rule names.
// Before the bake (and after a recompile, until its bake) the page draws frame 0's bonds and hides one on the frames it is
// longer than this, so a bond to a diffusing atom does not stretch across the cell (docs/plans/motion.md §10.7j).
export function bondBreakLengths(scene: Scene, config: SceneConfig): Float64Array {
  const rules = config.bonds;
  return Float64Array.from(scene.primitives.bonds, (bond) => {
    const a = siteLike(bond.a_label, bond.a_element);
    const b = siteLike(bond.b_label, bond.b_element);
    const longest = largestMaxDistance(rulesNaming(rules, a, b));
    return longest > 0 ? breakDistanceOf(longest, config.motion.hysteresis) : Number.POSITIVE_INFINITY;
  });
}

// A site that stands for a kind in the rule matchers: only its label and element are read.
function siteLike(label: string, element: string): Site {
  return { index: -1, element, label, fractional: [0, 0, 0], position: [0, 0, 0], shift: [0, 0, 0], copy: false };
}

// The largest max_distance of the rules, or 0 for none (the bake's "no rule").
function largestMaxDistance(rules: { max_distance: number }[]): number {
  return Math.max(0, ...rules.map((rule) => rule.max_distance));
}

// The polyhedron rules of a center that take this ligand.
function rulesTaking(rules: PolyhedronRule[], center: Site, ligand: Site): PolyhedronRule[] {
  return rulesForCenter(rules, center).filter((rule) => takesLigand(rules, rule, center, ligand));
}

// The window of a link between two sites as the bake has it (bake.ts linkForm and linkFloor): the rules of either as the
// center, one window. A polyhedron rule with a window inside it keeps its own links by distance (motion-polyhedra.ts).
export function linkWindow(rules: PolyhedronRule[], a: Site, b: Site): { floor: number; ceiling: number } {
  return windowOf([...rulesTaking(rules, a, b), ...rulesTaking(rules, b, a)]);
}

// The window the bake reads of the rules that name a pair: from the smallest min_distance (the floor) to the largest
// max_distance (the ceiling), both 0 for no rule. Several rules with a gap between their windows bake as one window.
function windowOf(rules: { min_distance: number; max_distance: number }[]): { floor: number; ceiling: number } {
  if (rules.length === 0) return { floor: 0, ceiling: 0 };
  return { floor: Math.min(...rules.map((rule) => rule.min_distance)), ceiling: largestMaxDistance(rules) };
}
