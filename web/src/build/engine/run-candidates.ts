// The run's candidate pairs and far masks, per frame (phase-4 contract §5, "Candidates" and "Far atoms"; §5.1 for the cache).
//
// Data shapes:
// - AtomNames: an atom's element and label, the two names a rule matches (`match` picks one).
// - CandidateRule: one visible geometry rule's names (a and b, either order; a cluster rule has a = b = its atoms), its
//   `except`, its max distance and its reach R = max · (1 + h_reach) · (1 + 1e-6).
// - CandidatePolicy: the atoms, the periodic flags, the rules, the far cutoff (bondCutoff), and h_reach.
//   candidatePolicyOf builds it from the config.
// - PairSearch (injected): `pairs` is the neighbor search over Cartesian points in the cell (NeighborPairs, indices into
//   the points, S on those points); `far` is today's static far rule (farAtomsFolded in read/structure/neighbors.ts), the
//   atoms the search refuses at a cutoff. The module never imports fastatoms.
// - FrameInput: one frame's unwrapped fractional positions (3 per atom, as read) and its lattice (9 numbers, rows = cell vectors).
// - FramePairs: the frame's candidate pairs, canonical (i < j, or i = j with the positive first non-zero shift), each with
//   its shift S on the unwrapped basis (3 per pair) and its distance as Float32 (what the machines compare).
// - FrameCandidates: a frame's FramePairs and far mask (the sorted atoms whose pairs are dropped on that frame).
//
// A pair is a candidate when the search finds it, both atoms are not far, and some visible rule names it with its Float32
// distance within that rule's R. The search runs once per frame at the largest R.

import { type RuleMatch, type SceneConfig } from "@/build/config/config";
import { bondCutoff } from "@/build/rules/bonds";
import { isExcepted, ruleNames } from "@/build/rules/sites";
import { cartesianInto } from "@/core/geom/lattice";
import { type NeighborPairs } from "@/read/structure/structure";

// The reach's slack: covers the Float32 rounding of the hold bound (its relative error is below 6e-8).
const REACH_SLACK = 1e-6;
// The smallest hysteresis the reach covers: the tuned band (connectivity.ts MAX_TUNED_HYSTERESIS).
const H_REACH_FLOOR = 0.2;

export interface AtomNames {
  readonly element: string;
  readonly label: string;
}

export interface CandidateRule {
  readonly match: RuleMatch;
  readonly a: readonly string[];
  readonly b: readonly string[];
  readonly except: readonly string[];
  readonly maxDistance: number;
  readonly reach: number;
}

export interface CandidatePolicy {
  readonly atoms: readonly AtomNames[];
  readonly pbc: readonly [boolean, boolean, boolean];
  readonly rules: readonly CandidateRule[];
  // Whether each atom is named by some rule: an atom no rule names is never searched.
  readonly named: readonly boolean[];
  readonly hReach: number;
  readonly farCutoff: number;
}

export interface FrameInput {
  readonly fractional: Float64Array;
  readonly lattice: Float64Array;
}

// The cell a search reads: the points (Cartesian, flat), the lattice (nine numbers) and the periodic flags. The same fields as the
// reader's CellPoints (read/structure/neighbors.ts), so the reader's search takes it as it stands.
export interface SearchCell {
  points: Float64Array;
  lattice: Float64Array;
  pbc: readonly boolean[];
}

export interface KindCutoff {
  a: number;
  b: number;
  cutoff: number;
  reach: number;
}

export interface PairSearch {
  // An injected detector for the independent reference workloads.
  skin?(policy: CandidatePolicy, search: PairSearch): SkinSearch;
  batch?(input: {
    kinds: Int32Array;
    pbc: readonly boolean[];
    pairs: readonly KindCutoff[];
    positions: Float64Array;
    cells: Float64Array;
    skin: number;
  }): NeighborPairs & { offsets: Uint32Array; rebuilds: number };

  pairs(cell: SearchCell, cutoff: number): NeighborPairs;
  far(cell: SearchCell, cutoff: number): Int32Array;
}

export interface SkinSearch {
  prepare?(frames: readonly FrameInput[]): FrameCandidates[] | undefined;
  // The candidates of the next frame of the run.
  next(frame: FrameInput): FrameCandidates;
  // The full searches run so far.
  readonly rebuilds: number;
  readonly rows: Int32Array | Uint16Array;
  readonly pairIds: Int32Array;
  readonly bytesHeld: number;
  readonly measured: number;
}

export interface FramePairs {
  readonly i: Int32Array;
  readonly j: Int32Array;
  readonly shift: Int32Array;
  readonly distance: Float32Array;
}

export interface FrameCandidates {
  readonly pairs: FramePairs;
  readonly far: Int32Array;
}

// The policy of a config at a hysteresis h: the candidate rules (visible geometry rules, each with its reach), the far
// cutoff (bondCutoff).
export function candidatePolicyOf(
  config: SceneConfig,
  atoms: readonly AtomNames[],
  pbc: readonly [boolean, boolean, boolean],
  hysteresis: number,
): CandidatePolicy {
  const hReach = Math.max(hysteresis, H_REACH_FLOOR);
  const rules = [
    ...config.bonds
      .filter((rule) => rule.visible)
      .map((rule) => ruleOf(rule.match, [rule.a], [rule.b], rule.except, rule.max_distance, hReach)),
    ...config.polyhedra
      .filter((rule) => rule.visible)
      .map((rule) => ruleOf(rule.match, [rule.center], rule.ligands ?? [], rule.except, rule.max_distance, hReach)),
    ...config.clusters
      .filter((rule) => rule.visible)
      .map((rule) => ruleOf(rule.match, rule.atoms, rule.atoms, rule.except, rule.max_distance, hReach)),
  ];
  return {
    atoms,
    pbc,
    rules,
    named: atoms.map((atom) => rules.some((rule) => matchesAny(rule, atom))),
    hReach,
    farCutoff: bondCutoff(config),
  };
}

function ruleOf(
  match: RuleMatch,
  a: readonly string[],
  b: readonly string[],
  except: readonly string[] | null | undefined,
  maxDistance: number,
  hReach: number,
): CandidateRule {
  return {
    match,
    a,
    b,
    except: except ?? [],
    maxDistance,
    reach: maxDistance * (1 + hReach) * (1 + REACH_SLACK),
  };
}

// The rule's two name lists, the one bond rule's a and b, a polyhedron's center and ligands, or a cluster's atoms.
function matchesAny(rule: CandidateRule, atom: AtomNames): boolean {
  return ruleNames(rule.match, rule.a, atom) || ruleNames(rule.match, rule.b, atom);
}

// Whether a pair is named by a rule: one atom matches a and the other b, in either order, and neither is excepted.
export function ruleNamesPair(rule: CandidateRule, x: AtomNames, y: AtomNames): boolean {
  if (isExcepted(rule.except, x) || isExcepted(rule.except, y)) return false;
  return (
    (ruleNames(rule.match, rule.a, x) && ruleNames(rule.match, rule.b, y)) ||
    (ruleNames(rule.match, rule.a, y) && ruleNames(rule.match, rule.b, x))
  );
}

// A frame folded into the cell on its periodic axes: the whole cells each atom was moved by (3 per atom, 0 on an open axis) and
// the folded positions as Cartesian points. The search reads the points; a pair on them has the unwrapped shift S + wraps_i − wraps_j.
export function foldFrame(
  { fractional, lattice }: FrameInput,
  [periodicX, periodicY, periodicZ]: readonly boolean[],
  points = new Float64Array(fractional.length),
): { wraps: Int32Array; points: Float64Array } {
  const wraps = new Int32Array(points.length);
  for (let at = 0; at < fractional.length; at += 3) {
    wraps[at] = periodicX ? Math.floor(fractional[at]) : 0;
    wraps[at + 1] = periodicY ? Math.floor(fractional[at + 1]) : 0;
    wraps[at + 2] = periodicZ ? Math.floor(fractional[at + 2]) : 0;
    points[at] = fractional[at] - wraps[at];
    points[at + 1] = fractional[at + 1] - wraps[at + 1];
    points[at + 2] = fractional[at + 2] - wraps[at + 2];
    cartesianInto(points, at, lattice, points, at);
  }
  return { wraps, points };
}

// The one search cutoff: the largest reach of any rule.
export function reachOf(policy: CandidatePolicy): number {
  return Math.max(...policy.rules.map((rule) => rule.reach));
}
