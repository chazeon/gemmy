// The run's candidate pairs with a Verlet skin list (phase-4 contract R47, R48; v5's batched search at 1e6c6f70, ported).
//
// A full pair search per frame is the cost of the run's search stage. Atoms move little between frames, so the search runs
// once at the largest reach plus a skin, and the pairs it finds are kept as a list. Each later frame only measures the listed
// pairs again, and the list is searched anew when it could be missing a pair:
// - an atom has moved more than half the skin since the list was made (two atoms closing on each other move one skin);
// - the cell has strained, which scales every pair vector (the strain bound below);
// - an atom the list left out as far is no longer far.
// The pairs a frame gets are those of a full search of that frame: the same set, and the Float32 distance the machines compare.
//
// Pairs are kept on the unwrapped basis (frameCandidates, run-candidates.ts): a pair (i, j, S) names the image of j at S cells
// from the unwrapped position of i, which does not change as atoms cross the faces, so the list keeps its pairs across frames.
// A far atom is masked from the list on its frames, as the full search leaves it out.
//
// The skin bound. A listed pair has distance at most R + SKIN on the list's frame, with R its largest rule reach. Another pair
// has more. On a later frame an atom's displacement u_i (Å, on that frame's cell) and the strain E = L_ref⁻¹ (L − L_ref) of the
// cell (L the lattice rows) change a pair vector v to v (I + E) + (u_j − u_i), so
//     d ≥ d_ref (1 − |E|) − 2 max|u|.
// A pair outside the list has d_ref > R + SKIN, so it is still outside R when 2 max|u| + |E| (R + SKIN) ≤ SKIN. |E| is the
// Frobenius norm, which bounds the operator norm.

import {
  type CandidatePolicy,
  type FrameCandidates,
  type FrameInput,
  type FramePairs,
  foldFrame,
  type PairSearch,
  reachOf,
  ruleNamesPair,
  type SkinSearch,
} from "@/build/engine/run-candidates";
import { bufferBytes } from "./buffer-bytes";

// The skin, in Å. v5 measured it on a real NPT dump: 1 Å rebuilt the list on 15% of frames, 1.5 Å once in 1,000 frames
// (4 times faster than a search per frame), and 2 Å was slower again, because the list holds more pairs to measure. The same
// sweep on this engine (web/bench/engine-bench.ts, search ms per frame, on the desktop) agrees:
//   skin (Å)                               0.5    1.0    1.5    2.0    3.0
//   5,000 atoms x 40 frames (Si-O)         2.06   1.24   1.13   1.75   2.63
//   400-atom dense walk x 300 frames       2.99   1.43   1.23   1.18   1.51
// A smaller skin searches again on most frames, a larger one measures many pairs that never come in. So the run keeps 1.5.
const SKIN = 1.5;

// Float32 rounds a distance to the nearest value, so a Float32 distance can be within a rule's reach while the Float64 one is
// above it by half a Float32 step: the reach a listed pair needs is widened by this relative amount (6e-8 is a half step).
const FLOAT32_SLACK = 1e-7;

const AXES = 3;
const LATTICE_VALUES = 9;

// A frame folded into the cell (foldFrame).
interface Folded {
  wraps: Int32Array;
  points: Float64Array;
}

interface Reference {
  readonly fractional: Float64Array;
  readonly lattice: Float64Array;
  readonly inverse: Float64Array;
  // Whether an atom is in the search that made the list (named by a rule, and not far on the list's frame).
  readonly listed: Uint8Array;
  // The named atoms that were far on the list's frame: the list has none of their pairs.
  readonly absent: Int32Array;
}

// The list: pair p joins atom i[p] to the image of atom j[p] at shift[3p..3p+2], and is a candidate on a frame while its Float32
// distance is at most limit[p].
interface PairList {
  readonly count: number;
  readonly i: Int32Array;
  readonly j: Int32Array;
  readonly shift: Int32Array;
  readonly limit: Float64Array;
}

export function skinSearchOf(policy: CandidatePolicy, search: PairSearch): SkinCandidates {
  return new SkinCandidates(policy, search);
}

class SkinCandidates implements SkinSearch {
  rebuilds = 0;
  measured = 0;
  rows = new Int32Array(0);
  pairIds = new Int32Array(0);
  private reference: Reference | null = null;
  private list: PairList = emptyList();
  private readonly classOf: Int32Array;
  private readonly limits: Float64Array;
  private readonly classCount: number;
  private readonly representatives: number[] = [];
  private readonly reach: number;

  constructor(
    private readonly policy: CandidatePolicy,
    private readonly search: PairSearch,
  ) {
    const classes = new Map<string, number>();
    this.classOf = Int32Array.from(policy.atoms, (atom, index) => {
      const key = `${atom.element}\0${atom.label}`;
      let found = classes.get(key);
      if (found === undefined) {
        found = classes.size;
        classes.set(key, found);
        this.representatives.push(index);
      }
      return found;
    });
    this.classCount = classes.size;
    this.limits = new Float64Array(this.classCount * this.classCount).fill(Number.NaN);
    this.reach = policy.rules.length === 0 ? 0 : reachOf(policy);
  }

  get bytesHeld(): number {
    return (
      bufferBytes(this) +
      bufferBytes(this.list) +
      (this.reference === null ? 0 : bufferBytes(this.reference)) +
      work.p.byteLength +
      work.distance.byteLength -
      this.rows.byteLength
    );
  }

  next(frame: FrameInput): FrameCandidates {
    const { wraps, points } = foldFrame(frame, this.policy.pbc);
    const cutoff = this.policy.farCutoff;
    const cell = { points, lattice: frame.lattice, pbc: this.policy.pbc };
    const far = cutoff > 0 ? this.search.far(cell, cutoff) : new Int32Array(0);
    const farMask = new Uint8Array(this.policy.atoms.length);
    for (const atom of far) farMask[atom] = 1;
    if (this.reference === null || this.listIsStale(frame, farMask)) {
      this.rebuild(frame, { wraps, points }, farMask);
      this.pairIds = new Int32Array(this.list.count);
    }
    return { pairs: this.measure(frame.lattice, { wraps, points }, farMask), far };
  }

  // The largest reach of the rules naming a pair of atoms of these two classes, or -1 when none does.
  private limitOf(a: number, b: number): number {
    const at = a * this.classCount + b;
    if (Number.isNaN(this.limits[at])) {
      const x = this.policy.atoms[this.representatives[a]];
      const y = this.policy.atoms[this.representatives[b]];
      let limit = -1;
      for (const rule of this.policy.rules) {
        if (ruleNamesPair(rule, x, y)) limit = Math.max(limit, rule.reach);
      }
      this.limits[at] = limit;
    }
    return this.limits[at];
  }

  // Whether a pair could have come within reach that the list lacks (the header's bound).
  private listIsStale(frame: FrameInput, farMask: Uint8Array): boolean {
    const reference = this.reference as Reference;
    if (reference.absent.some((atom) => farMask[atom] === 0)) return true;
    const strain = strainOf(reference, frame.lattice);
    const { fractional, listed } = reference;
    const L = frame.lattice;
    let moved = 0;
    for (let atom = 0; atom < listed.length; atom++) {
      if (listed[atom] === 0 || farMask[atom] === 1) continue;
      const at = AXES * atom;
      const a = frame.fractional[at] - fractional[at];
      const b = frame.fractional[at + 1] - fractional[at + 1];
      const c = frame.fractional[at + 2] - fractional[at + 2];
      const x = a * L[0] + b * L[3] + c * L[6];
      const y = a * L[1] + b * L[4] + c * L[7];
      const z = a * L[2] + b * L[5] + c * L[8];
      moved = Math.max(moved, x * x + y * y + z * z);
    }
    const reach = this.reach * (1 + FLOAT32_SLACK);
    return 2 * Math.sqrt(moved) + strain * (reach + SKIN) > SKIN;
  }

  // The full search at the largest reach plus the skin, kept as the list: each pair once, on the unwrapped basis, with the
  // reach of its rules, when it is within that reach plus the skin.
  private rebuild(frame: FrameInput, folded: Folded, farMask: Uint8Array): void {
    const { wraps, points } = folded;
    this.rebuilds += 1;
    const { atoms, pbc, named } = this.policy;
    const searched: number[] = [];
    const absent: number[] = [];
    const listed = new Uint8Array(atoms.length);
    for (let atom = 0; atom < atoms.length; atom++) {
      if (!named[atom]) continue;
      if (farMask[atom] === 1) absent.push(atom);
      else {
        searched.push(atom);
        listed[atom] = 1;
      }
    }
    this.reference = {
      fractional: frame.fractional.slice(),
      lattice: frame.lattice.slice(),
      inverse: inverseOf(frame.lattice),
      listed,
      absent: Int32Array.from(absent),
    };
    if (searched.length === 0) {
      this.list = emptyList();
      return;
    }
    const subset = new Float64Array(AXES * searched.length);
    searched.forEach((atom, at) => {
      subset.set(points.subarray(AXES * atom, AXES * atom + AXES), AXES * at);
    });
    const found = this.search.pairs({ points: subset, lattice: frame.lattice, pbc }, this.reach + SKIN);
    this.list = this.listOf(found, searched, wraps);
  }

  private listOf(
    found: { i: Int32Array; j: Int32Array; S: Int32Array; d: Float64Array },
    searched: number[],
    wraps: Int32Array,
  ): PairList {
    const total = found.i.length;
    const i = new Int32Array(total);
    const j = new Int32Array(total);
    const shift = new Int32Array(AXES * total);
    const limit = new Float64Array(total);
    let count = 0;
    for (let p = 0; p < total; p++) {
      // The search gives each pair in both orders (a self pair in both signs): the canonical order is the one kept.
      if (found.i[p] > found.j[p]) continue;
      const a = searched[found.i[p]];
      const b = searched[found.j[p]];
      const s0 = found.S[AXES * p] + wraps[AXES * a] - wraps[AXES * b];
      const s1 = found.S[AXES * p + 1] + wraps[AXES * a + 1] - wraps[AXES * b + 1];
      const s2 = found.S[AXES * p + 2] + wraps[AXES * a + 2] - wraps[AXES * b + 2];
      if (a === b && !positiveFirst(s0, s1, s2)) continue;
      const reach = this.limitOf(this.classOf[a], this.classOf[b]);
      if (reach < 0 || !(found.d[p] <= reach * (1 + FLOAT32_SLACK) + SKIN)) continue;
      i[count] = a;
      j[count] = b;
      shift[AXES * count] = s0;
      shift[AXES * count + 1] = s1;
      shift[AXES * count + 2] = s2;
      limit[count] = reach;
      count += 1;
    }
    return {
      count,
      i: i.slice(0, count),
      j: j.slice(0, count),
      shift: shift.slice(0, AXES * count),
      limit: limit.slice(0, count),
    };
  }

  // The listed pairs on this frame that a full search would give: neither atom far, the Float64 distance within the search's
  // cutoff, and the Float32 distance within the reach of a rule that names the pair.
  private measure(lattice: Float64Array, folded: Folded, farMask: Uint8Array): FramePairs {
    const { wraps, points } = folded;
    const { count, i, j, shift, limit } = this.list;
    this.measured += count;
    const L = lattice;
    const out = scratch(count);
    this.rows = out.p;
    let kept = 0;
    for (let p = 0; p < count; p++) {
      const a = i[p];
      const b = j[p];
      if (farMask[a] === 1 || farMask[b] === 1) continue;
      const s0 = shift[AXES * p] - wraps[AXES * a] + wraps[AXES * b];
      const s1 = shift[AXES * p + 1] - wraps[AXES * a + 1] + wraps[AXES * b + 1];
      const s2 = shift[AXES * p + 2] - wraps[AXES * a + 2] + wraps[AXES * b + 2];
      const x = points[AXES * b] - points[AXES * a] + (s0 * L[0] + s1 * L[3] + s2 * L[6]);
      const y = points[AXES * b + 1] - points[AXES * a + 1] + (s0 * L[1] + s1 * L[4] + s2 * L[7]);
      const z = points[AXES * b + 2] - points[AXES * a + 2] + (s0 * L[2] + s1 * L[5] + s2 * L[8]);
      const d = Math.sqrt(x * x + y * y + z * z);
      if (!(d < this.reach)) continue;
      const d32 = Math.fround(d);
      if (!(d32 <= limit[p])) continue;
      out.p[kept] = p;
      out.distance[kept] = d32;
      kept += 1;
    }
    const pairs: FramePairs = {
      i: new Int32Array(kept),
      j: new Int32Array(kept),
      shift: new Int32Array(AXES * kept),
      distance: out.distance.slice(0, kept),
    };
    for (let k = 0; k < kept; k++) {
      const p = out.p[k];
      pairs.i[k] = i[p];
      pairs.j[k] = j[p];
      pairs.shift[AXES * k] = shift[AXES * p];
      pairs.shift[AXES * k + 1] = shift[AXES * p + 1];
      pairs.shift[AXES * k + 2] = shift[AXES * p + 2];
    }
    return pairs;
  }
}

// Whether the first non-zero shift is positive: the one of a self pair's two signs the list keeps.
function positiveFirst(s0: number, s1: number, s2: number): boolean {
  return (s0 !== 0 ? s0 : s1 !== 0 ? s1 : s2) > 0;
}

function emptyList(): PairList {
  return {
    count: 0,
    i: new Int32Array(0),
    j: new Int32Array(0),
    shift: new Int32Array(0),
    limit: new Float64Array(0),
  };
}

// Per-frame work arrays, reused while the list keeps its size.
let work = { p: new Int32Array(0), distance: new Float32Array(0) };
function scratch(size: number): { p: Int32Array; distance: Float32Array } {
  if (work.p.length < size) work = { p: new Int32Array(size), distance: new Float32Array(size) };
  return work;
}

// |E| of the strain from the list's cell to this one: the Frobenius norm of L_ref⁻¹ (L − L_ref), 0 for the same cell.
function strainOf(reference: Reference, lattice: Float64Array): number {
  const { lattice: base, inverse } = reference;
  const delta = new Float64Array(LATTICE_VALUES);
  let same = true;
  for (let k = 0; k < LATTICE_VALUES; k++) {
    delta[k] = lattice[k] - base[k];
    if (delta[k] !== 0) same = false;
  }
  if (same) return 0;
  let sum = 0;
  for (let row = 0; row < AXES; row++) {
    for (let column = 0; column < AXES; column++) {
      let entry = 0;
      for (let k = 0; k < AXES; k++) entry += inverse[AXES * row + k] * delta[AXES * k + column];
      sum += entry * entry;
    }
  }
  return Math.sqrt(sum);
}

// The inverse of a 3 × 3 matrix (row-major), by its cofactors.
function inverseOf(m: Float64Array): Float64Array {
  const c00 = m[4] * m[8] - m[5] * m[7];
  const c01 = m[5] * m[6] - m[3] * m[8];
  const c02 = m[3] * m[7] - m[4] * m[6];
  const determinant = m[0] * c00 + m[1] * c01 + m[2] * c02;
  return Float64Array.from(
    [
      c00,
      m[2] * m[7] - m[1] * m[8],
      m[1] * m[5] - m[2] * m[4],
      c01,
      m[0] * m[8] - m[2] * m[6],
      m[2] * m[3] - m[0] * m[5],
      c02,
      m[1] * m[6] - m[0] * m[7],
      m[0] * m[4] - m[1] * m[3],
    ],
    (value) => value / determinant,
  );
}
