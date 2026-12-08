// Bonds: the neighbor graph, rule matching, bond detection, closing (the last pass over the shown set) and secondary
// completion of polyhedron ligands (compile/bonds.py). Every order here is Python's: lists keep their order.

import { type BondRule, type SceneConfig } from "@/build/config/config";
import { type NeighborSource } from "@/read/structure/structure";
import { type LatticeRows, type Shift } from "./lattice";
import { type PairTest } from "./pair-test";
import { addShifts, image, isExcepted, type Named, type PointKey, pointKey, ruleNameMatches, type Site } from "./sites";

// The neighbor lists are strict (ASE and fastatoms return distances below the cutoff), but the rules match inclusively
// (min <= d <= max). The search radius is wider than the longest max by this relative margin, so a neighbor exactly at
// a rule's max is found; the rules still compare exactly. Mirrored in src/gemmy/compile/bonds.py.
const NEIGHBOR_CUTOFF_MARGIN = 1e-9;

// The neighbor search radius: the longest visible bond, polyhedron or cluster rule, widened by NEIGHBOR_CUTOFF_MARGIN
// (0 when there is none). Every rule's max_distance is finite (config.ts), so the radius is too.
export function bondCutoff(config: SceneConfig, includeHidden = false): number {
  const bondReach = Math.max(
    0,
    ...config.bonds.filter((rule) => includeHidden || rule.visible).map((rule) => rule.max_distance),
  );
  const polyhedronReach = Math.max(
    0,
    ...config.polyhedra.filter((rule) => includeHidden || rule.visible).map((rule) => rule.max_distance),
  );
  const clusterReach = Math.max(
    0,
    ...config.clusters.filter((rule) => includeHidden || rule.visible).map((rule) => rule.max_distance),
  );
  return Math.max(bondReach, polyhedronReach, clusterReach) * (1 + NEIGHBOR_CUTOFF_MARGIN);
}

export interface Neighbor {
  index: number;
  shift: Shift;
  distance: number;
}

export type NeighborGraph = Map<number, Neighbor[]>;

// Python's tuple order on (index, shift): the list order every stage depends on.
function compareNeighbors(a: Neighbor, b: Neighbor): number {
  if (a.index !== b.index) return a.index - b.index;
  for (let axis = 0; axis < 3; axis++) {
    if (a.shift[axis] !== b.shift[axis]) return a.shift[axis] - b.shift[axis];
  }
  return 0;
}

// Neighbors of each unit-cell atom within the cutoff, each list sorted by (index, shift).
export function buildNeighborGraph(source: NeighborSource, cutoff: number): NeighborGraph {
  const graph: NeighborGraph = new Map();
  if (cutoff <= 0) return graph;
  const pairs = source.neighbors(cutoff);
  for (let n = 0; n < pairs.i.length; n++) {
    const shift: Shift = [pairs.S[3 * n], pairs.S[3 * n + 1], pairs.S[3 * n + 2]];
    const item: Neighbor = { index: pairs.j[n], shift, distance: pairs.d[n] };
    const list = graph.get(pairs.i[n]);
    if (list === undefined) graph.set(pairs.i[n], [item]);
    else list.push(item);
  }
  for (const items of graph.values()) items.sort(compareNeighbors);
  return graph;
}

// The site with this unit-cell index (the unshifted, snapped origin of every image).
export function siteAt(byIndex: Map<number, Site>, index: number): Site {
  const site = byIndex.get(index);
  if (site === undefined) throw new Error(`no site with index ${index}`);
  return site;
}

// The identity of an unordered pair of points, as one string (Python keys a frozenset of two point keys). Exported so
// the pipeline can key the bonds it has drawn the same way.
export function pairKey(a: PointKey, b: PointKey): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

// Whether a bond rule names the pair, in either orientation, and leaves neither atom out (its `except`).
export function bondMatches(rule: Pick<BondRule, "a" | "b" | "match" | "except">, a: Named, b: Named): boolean {
  const { match } = rule;
  if (isExcepted(rule.except, a) || isExcepted(rule.except, b)) return false;
  return (
    (ruleNameMatches(match, rule.a, a) && ruleNameMatches(match, rule.b, b)) ||
    (ruleNameMatches(match, rule.a, b) && ruleNameMatches(match, rule.b, a))
  );
}

// Whether a rule draws the pair: it is visible, the pair test admits it and it names the pair.
function bondDraws(rule: BondRule, a: Site, b: Site, shift: Shift, distance: number, test: PairTest): boolean {
  return rule.visible && test(rule, a, b, shift, distance) && bondMatches(rule, a, b);
}

// Every rule that draws the pair, in rule order: rules are additive, so two that match both draw.
function bondsDrawing(rules: BondRule[], a: Site, b: Site, shift: Shift, distance: number, test: PairTest): BondRule[] {
  return rules.filter((rule) => bondDraws(rule, a, b, shift, distance, test));
}

// Whether a rule pulls in a bond's far end when only one end is shown: every rule does but `complete: none`, and none does
// under an active selection (`strict`). The static compile (findBonds) and the motion bake (motion-topology.ts) both ask it.
function pullsInFarEnd(rule: BondRule, strict: boolean): boolean {
  return !strict && rule.complete !== "none";
}

export interface BondSpec {
  a: Site;
  b: Site; // periodic image next to `a`
  rule: BondRule;
}

// Bonds from every shown site to its neighbor images; every rule that draws a pair draws its own bond. A bond whose far
// atom is not in `shown` (by index) is skipped. Rules with `complete: none`, and every rule under an active selection
// (`strict`), also skip a far end outside `shown`. Each geometric bond is returned once per rule.
export function findBonds(
  shown: Site[],
  byIndex: Map<number, Site>,
  graph: NeighborGraph,
  rules: BondRule[],
  cell: LatticeRows,
  test: PairTest,
  strict = false,
): BondSpec[] {
  const shownKeys = new Set(shown.map(pointKey));
  const seen = new Set<string>(); // the pair and the rule's place in `rules`
  const out: BondSpec[] = [];
  for (const a of shown) {
    for (const nb of graph.get(a.index) ?? []) {
      const b = image(siteAt(byIndex, nb.index), addShifts(a.shift, nb.shift), cell);
      const pair = pairKey(pointKey(a), pointKey(b));
      rules.forEach((rule, place) => {
        const key = `${pair}#${place}`;
        if (seen.has(key) || !bondDraws(rule, a, b, nb.shift, nb.distance, test)) return;
        if (!pullsInFarEnd(rule, strict) && !shownKeys.has(pointKey(b))) return;
        seen.add(key);
        out.push({ a, b, rule });
      });
    }
  }
  return out;
}

// Every bond between two shown points, whatever its rule's `complete` mode. Runs once the shown set is final: it adds
// bonds only, never atoms.
export function closingBonds(
  shown: Site[],
  byIndex: Map<number, Site>,
  graph: NeighborGraph,
  rules: BondRule[],
  cell: LatticeRows,
  test: PairTest,
): BondSpec[] {
  const shownKeys = new Set(shown.map(pointKey));
  const seenPairs = new Set<string>(); // each geometric pair is seen from both ends; keep one
  const out: BondSpec[] = [];
  for (const a of shown) {
    for (const nb of graph.get(a.index) ?? []) {
      // The far end's key comes first (pointKey reads only index and shift), so an atom outside the shown set costs no image.
      const farShift = addShifts(a.shift, nb.shift);
      const farKey = pointKey({ index: nb.index, shift: farShift });
      if (!shownKeys.has(farKey)) continue;
      const pair = pairKey(pointKey(a), farKey);
      if (seenPairs.has(pair)) continue;
      seenPairs.add(pair);
      const far = image(siteAt(byIndex, nb.index), farShift, cell);
      for (const rule of bondsDrawing(rules, a, far, nb.shift, nb.distance, test)) out.push({ a, b: far, rule });
    }
  }
  return out;
}

export interface Completion {
  partner: Site; // image of the bonded atom
  rule: BondRule;
}

// Rules with `complete: polyhedra`: an atom pulled in as a polyhedron ligand gets this bond too.
export function completionRules(rules: BondRule[]): BondRule[] {
  return rules.filter((rule) => rule.visible && rule.complete === "polyhedra");
}

// The nearest bonded partner per rule (one per ligand per rule), one hop only. `rules` are the completing rules.
export function completeLigand(
  ligand: Site,
  byIndex: Map<number, Site>,
  graph: NeighborGraph,
  rules: BondRule[],
  cell: LatticeRows,
  test: PairTest,
): Completion[] {
  const out: Completion[] = [];
  for (const rule of rules) {
    let best: { distance: number; partner: Site } | null = null;
    for (const nb of graph.get(ligand.index) ?? []) {
      const partner = image(siteAt(byIndex, nb.index), addShifts(ligand.shift, nb.shift), cell);
      if (!bondDraws(rule, ligand, partner, nb.shift, nb.distance, test)) continue;
      if (best === null || nb.distance < best.distance) {
        best = { distance: nb.distance, partner };
      }
    }
    if (best !== null) out.push({ partner: best.partner, rule });
  }
  return out;
}
