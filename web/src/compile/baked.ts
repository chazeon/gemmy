// The bake's inputs and outputs (docs/plans/motion.md §4, §8 step 6): what the page tells the motion worker about the
// rules, what the worker sends back once the frames are read, and the alive table the render reads per frame. Types and
// two small readers only; motion/bake.ts makes BakedPairs, compile/motion-topology.ts reads them.
import type { Interval } from "./connectivity";

// The rules the bake needs, by atom kind. A kind is one distinct (label, element) of the scene's atom points; an atom of
// the trajectory that no scene point follows has kind -1 and is never baked.
// bondDistance[a * kindCount + b] is the form distance r_on of a bond between kinds a and b (symmetric), 0 for none.
// linkDistance[c * kindCount + l] is the form distance of a ligand of kind l around a center of kind c (not symmetric:
// row is the center), 0 for none. Both are a rule's max_distance (the largest when several rules name the pair).
// bondFloor[a * kindCount + b] is the bond's other end, r_min: a rule's min_distance (the smallest when several rules name
// the pair, so a pair is baked as one window from its smallest min to its largest max), 0 where no rule has one.
// linkFloor[c * kindCount + l] is the link's r_min, by the same rows as linkDistance.
export interface BakeRules {
  kindOf: Int32Array; // per trajectory atom
  kindCount: number;
  pbc: [boolean, boolean, boolean]; // the trajectory's periodic axes (the same on every frame)
  bondDistance: Float64Array;
  bondFloor: Float64Array;
  linkDistance: Float64Array;
  linkFloor: Float64Array;
  hysteresis: number;
  debounce: number;
  skin: number;
}

// The alive runs of a set of pairs, flat for transfer. Pair p is (i[p], j[p], shift[3p..3p+2]) in canonical order
// (compile/pairs.ts), and its runs are start[r], end[r] for r in [first[p], first[p + 1]). first has one more entry than
// there are pairs. Runs are in frame order, end exclusive, as connectivity.ts gives them.
export interface BakedPairs {
  i: Int32Array;
  j: Int32Array;
  shift: Int32Array;
  first: Int32Array;
  start: Int32Array;
  end: Int32Array;
}

// What the scene's primitives do over the run. null for a primitive that is always alive; otherwise its runs, in
// frame order. Indexed like scene.primitives.atoms, .bonds and .polyhedra of the whole-run scene.
export interface AliveTable {
  atoms: (Interval[] | null)[];
  bonds: (Interval[] | null)[];
  polyhedra: (Interval[] | null)[];
}

// Whether a primitive with these runs is alive on frame k.
export function aliveOn(runs: Interval[] | null, frame: number): boolean {
  if (runs === null) return true;
  for (const run of runs) if (run.start <= frame && frame < run.end) return true;
  return false;
}

// The runs of pair p of a baked set.
export function runsOf(baked: BakedPairs, p: number): Interval[] {
  const runs: Interval[] = [];
  for (let r = baked.first[p]; r < baked.first[p + 1]; r++) runs.push({ start: baked.start[r], end: baked.end[r] });
  return runs;
}

// Whether two rule sets differ at most in hysteresis and debounce: the same kinds, periodic axes, form distances and skin.
// A bake with one is then the other's bake retuned (motion/bake.ts Baker.retune), so no second read of the file is needed.
export function sameExceptTuning(a: BakeRules, b: BakeRules): boolean {
  return (
    a.kindCount === b.kindCount &&
    a.pbc.every((periodic, axis) => periodic === b.pbc[axis]) &&
    sameNumbers(a.kindOf, b.kindOf) &&
    sameNumbers(a.bondDistance, b.bondDistance) &&
    sameNumbers(a.bondFloor, b.bondFloor) &&
    sameNumbers(a.linkDistance, b.linkDistance) &&
    sameNumbers(a.linkFloor, b.linkFloor) &&
    a.skin === b.skin
  );
}

function sameNumbers(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return false;
  return true;
}
