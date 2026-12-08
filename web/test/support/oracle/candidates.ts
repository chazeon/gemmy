import { type SceneConfig } from "@/build/config/config";
import {
  type AtomNames,
  type CandidatePolicy,
  candidatePolicyOf,
  type FrameCandidates,
  type FrameInput,
  type FramePairs,
  foldFrame,
  type PairSearch,
  reachOf,
  ruleNamesPair,
} from "@/build/engine/run-candidates";
import { type Run } from "@/build/engine/types";
import { type NeighborPairs } from "@/read/structure/structure";
import { skinSearchOf } from "../skin-candidates";

type ReferencePolicy = CandidatePolicy & { classHash: string };

export function referenceCandidatePolicy(
  config: SceneConfig,
  atoms: readonly AtomNames[],
  pbc: readonly [boolean, boolean, boolean],
  hysteresis: number,
): ReferencePolicy {
  return { ...candidatePolicyOf(config, atoms, pbc, hysteresis), classHash: classHashOf(config, atoms, pbc) };
}

export interface CandidateIdentity {
  readonly generation: number;
  readonly classHash: string;
}

export interface CandidateCache {
  readonly identity: CandidateIdentity;
  readonly hReach: number;
  readonly frames: Run;
  // Frame k's candidates are candidates[k - frames.start].
  readonly candidates: readonly FrameCandidates[];
}

// What the candidates and the machines over them read, hashed (FNV-1a, 32 bits): the candidate-class fields of every rule, the
// atoms' names (the labels and elements a rule matches) and the periodic axes. A change to one re-searches the run. A cluster
// rule's min_distance is in it though it only moves the machines' window: the machines run on every candidate change.
function classHashOf(config: SceneConfig, atoms: readonly AtomNames[], pbc: readonly boolean[]): string {
  const fields = {
    names: atoms.map((atom) => [atom.element, atom.label]),
    pbc,
    bonds: config.bonds.map((r) => [r.visible, r.min_distance, r.max_distance, r.a, r.b, r.match, r.except]),
    polyhedra: config.polyhedra.map((r) => [
      r.visible,
      r.min_distance,
      r.max_distance,
      r.center,
      r.ligands,
      r.match,
      r.except,
    ]),
    clusters: config.clusters.map((r) => [
      r.visible,
      r.kind,
      r.min_distance,
      r.max_distance,
      r.atoms,
      r.match,
      r.except,
    ]),
  };
  return fnv1a(JSON.stringify(fields));
}

function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let k = 0; k < text.length; k++) {
    hash ^= text.charCodeAt(k);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

// One frame's candidates. The far mask comes from the static rule at the far cutoff, on the folded positions; the search
// runs once, at the largest reach, over the named atoms that are not far, and each pair is kept when a rule names it within
// that rule's reach.
// The atoms the search refuses on a frame at the far cutoff (none when the cutoff is zero), sorted.
function farOf(input: {
  policy: CandidatePolicy;
  search: PairSearch;
  frame: FrameInput;
  points: Float64Array;
}): Int32Array {
  const { policy, search, frame, points } = input;
  return policy.farCutoff > 0
    ? search.far({ points, lattice: frame.lattice, pbc: policy.pbc }, policy.farCutoff)
    : new Int32Array(0);
}

export function frameCandidates(frame: FrameInput, policy: CandidatePolicy, search: PairSearch): FrameCandidates {
  const { wraps, points } = foldFrame(frame, policy.pbc);
  const far = farOf({ policy, search, frame, points });
  const masked = new Set(far);
  const searched: number[] = [];
  for (let atom = 0; atom < policy.atoms.length; atom++) {
    if (policy.named[atom] && !masked.has(atom)) searched.push(atom);
  }
  if (searched.length === 0) return { pairs: emptyPairs(), far };
  const subset = new Float64Array(3 * searched.length);
  searched.forEach((atom, at) => {
    subset.set(points.subarray(3 * atom, 3 * atom + 3), 3 * at);
  });
  const found = search.pairs({ points: subset, lattice: frame.lattice, pbc: policy.pbc }, reachOf(policy));
  return { pairs: keptPairs(found, searched, wraps, policy), far };
}

// The search's pairs (indices into `searched`, on folded positions) as the frame's canonical pairs on the unwrapped basis:
// S_u = S + floor_i − floor_j per axis. A pair the search gives in both orders, or a self pair in both signs, is kept once.
function keptPairs(
  found: NeighborPairs,
  searched: readonly number[],
  wraps: Int32Array,
  policy: CandidatePolicy,
): FramePairs {
  const seen = new Set<string>();
  const kept: { i: number; j: number; shift: number[]; distance: number }[] = [];
  for (let p = 0; p < found.i.length; p++) {
    const a = searched[found.i[p]];
    const b = searched[found.j[p]];
    const shift = [0, 1, 2].map((axis) => found.S[3 * p + axis] + wraps[3 * a + axis] - wraps[3 * b + axis]);
    const pair = canonical(a, b, shift);
    const distance = Math.fround(found.d[p]);
    if (
      !policy.rules.some(
        (rule) => distance <= rule.reach && ruleNamesPair(rule, policy.atoms[pair.i], policy.atoms[pair.j]),
      )
    ) {
      continue;
    }
    const key = `${pair.i} ${pair.j} ${pair.shift.join(" ")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push({ i: pair.i, j: pair.j, shift: pair.shift, distance });
  }
  return {
    i: Int32Array.from(kept, (pair) => pair.i),
    j: Int32Array.from(kept, (pair) => pair.j),
    shift: Int32Array.from(kept.flatMap((pair) => pair.shift)),
    distance: Float32Array.from(kept, (pair) => pair.distance),
  };
}

// The one order a pair is written in (pairs.ts canonicalPair): the smaller atom first, and for a self pair the positive
// shift at its first non-zero axis.
function canonical(a: number, b: number, shift: number[]): { i: number; j: number; shift: number[] } {
  const negated = shift.map((step) => -step);
  if (b > a) return { i: a, j: b, shift };
  if (b < a) return { i: b, j: a, shift: negated };
  const first = shift.find((step) => step !== 0) ?? 0;
  return first < 0 ? { i: a, j: a, shift: negated } : { i: a, j: a, shift };
}

function emptyPairs(): FramePairs {
  return { i: new Int32Array(0), j: new Int32Array(0), shift: new Int32Array(0), distance: new Float32Array(0) };
}

// Whether a cache serves a tuning change: the same read and candidate classes, a hysteresis within its reach (h ≤ h_reach),
// and the frames asked for all covered. A larger hysteresis, or a frame it does not cover, needs a new search.
export function canReuse(cache: CandidateCache, identity: CandidateIdentity, hysteresis: number, frames: Run): boolean {
  return (
    cache.identity.generation === identity.generation &&
    cache.identity.classHash === identity.classHash &&
    hysteresis <= cache.hReach &&
    cache.frames.start <= frames.start &&
    frames.end <= cache.frames.end
  );
}

// The candidates of every frame of a run, cached with the identity they were searched under, at the policy's h_reach.
export function candidateCacheOf(input: {
  generation: number;
  policy: ReferencePolicy;
  frames: readonly FrameInput[];
  search: PairSearch;
}): CandidateCache {
  const { generation, policy, frames, search } = input;
  const skin = skinSearchOf(policy, search);
  return {
    identity: { generation, classHash: policy.classHash },
    hReach: policy.hReach,
    frames: { start: 0, end: frames.length },
    candidates: frames.map((frame) => skin.next(frame)),
  };
}
