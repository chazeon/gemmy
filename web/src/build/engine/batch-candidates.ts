import { isExcepted, ruleNames } from "@/build/rules/sites";
import {
  type AtomNames,
  type CandidatePolicy,
  type CandidateRule,
  type FrameCandidates,
  type FrameInput,
  foldFrame,
  type KindCutoff,
  type PairSearch,
  reachOf,
  ruleNamesPair,
  type SkinSearch,
} from "./run-candidates";

const SKIN = 1.5;
const FLOAT32_SLACK = 6e-8;
const AXES = 3;

export function batchSearchOf(policy: CandidatePolicy, search: PairSearch): SkinSearch {
  const { kinds, pairs, limits } = kindsOf(policy);
  let prepared: FrameCandidates[] = [];
  let at = 0;
  const detector = {
    rows: new Int32Array(0),
    pairIds: new Int32Array(0),
    rebuilds: 0,
    measured: 0,
    get bytesHeld() {
      return prepared.slice(at).reduce((bytes, { pairs }) => bytes + pairs.distance.length * 24, 0);
    },
    prepare(frames: readonly FrameInput[]) {
      at = 0;
      prepared = candidatesOf(frames, { policy, search, kinds, pairs, limits }, (count) => {
        this.rebuilds += count;
      });
      return prepared;
    },
    next(frame: FrameInput) {
      if (at === prepared.length) this.prepare([frame]);
      const found = prepared[at++];
      const count = found.pairs.distance.length;
      if (count > this.rows.length) this.rows = Int32Array.from({ length: 2 * count }, (_, row) => row);
      this.pairIds = new Int32Array(count);
      this.measured += count;
      return found;
    },
  };
  return detector;
}

interface BatchKinds {
  kinds: Int32Array;
  pairs: KindCutoff[];
  limits: Float64Array[];
}

function kindsOf(policy: CandidatePolicy): BatchKinds {
  const byName = new Map<string, number>();
  const bySides = new Map<string, number>();
  const representatives: CandidatePolicy["atoms"][number][] = [];
  const kinds = Int32Array.from(policy.atoms, (atom) => {
    const name = JSON.stringify([atom.element, atom.label]);
    const known = byName.get(name);
    if (known !== undefined) return known;
    // Different names share a kind when every rule sees them on the same sides.
    const sides = JSON.stringify(policy.rules.map((rule) => ruleSides(rule, atom)));
    const kind = bySides.get(sides) ?? representatives.length;
    if (kind === representatives.length) representatives.push(atom);
    bySides.set(sides, kind);
    byName.set(name, kind);
    return kind;
  });
  const pairs: KindCutoff[] = [];
  const limits = representatives.map(() => new Float64Array(representatives.length));
  const reach = reachOf(policy);
  for (let a = 0; a < representatives.length; a++) {
    for (let b = a; b < representatives.length; b++) {
      let cutoff = 0;
      for (const rule of policy.rules) {
        if (ruleNamesPair(rule, representatives[a], representatives[b])) cutoff = Math.max(cutoff, rule.reach);
      }
      if (cutoff > 0) {
        pairs.push({ a, b, cutoff: Math.min(reach, cutoff * (1 + FLOAT32_SLACK)), reach: cutoff });
        limits[a][b] = cutoff;
      }
    }
  }
  return { kinds, pairs, limits };
}

function candidatesOf(
  frames: readonly FrameInput[],
  { policy, search, kinds, pairs, limits }: BatchKinds & { policy: CandidatePolicy; search: PairSearch },
  rebuilt: (count: number) => void,
): FrameCandidates[] {
  const stride = kinds.length * AXES;
  const positions = new Float64Array(frames.length * stride);
  const cells = new Float64Array(frames.length * 9);
  const folded = frames.map((frame, f) => {
    const { wraps, points } = foldFrame(frame, policy.pbc, positions.subarray(f * stride, (f + 1) * stride));
    const cell = { points, lattice: frame.lattice, pbc: policy.pbc };
    const cutoff = policy.farCutoff;
    const far = cutoff > 0 ? search.far(cell, cutoff) : new Int32Array(0);
    cells.set(frame.lattice, f * 9);
    return { wraps, far };
  });
  const result: FrameCandidates[] = [];
  for (let from = 0; from < frames.length; ) {
    let to = from + 1;
    const { far } = folded[from];
    while (to < frames.length && sameAtoms(far, folded[to].far)) to++;
    const listed = far.length === 0 ? kinds : kinds.slice();
    for (const atom of far) {
      listed[atom] = 1 + kinds.length;
      for (let f = from; f < to; f++) positions.fill(0, f * stride + AXES * atom, f * stride + AXES * (atom + 1));
    }
    const found =
      pairs.length === 0
        ? null
        : search.batch!({
            kinds: listed,
            pbc: policy.pbc,
            pairs,
            skin: SKIN,
            positions: positions.subarray(from * stride, to * stride),
            cells: cells.subarray(from * 9, to * 9),
          });
    rebuilt(found?.rebuilds ?? 0);
    for (let f = from; f < to; f++)
      result.push({
        far,
        pairs: pairsOf(found, f - from, { wraps: folded[f].wraps, kinds: listed, limits }),
      });
    from = to;
  }
  return result;
}

function sameAtoms(a: Int32Array, b: Int32Array): boolean {
  return a.length === b.length && a.every((atom, index) => atom === b[index]);
}

function pairsOf(
  found: ReturnType<NonNullable<PairSearch["batch"]>> | null,
  frame: number,
  { wraps, kinds, limits }: { wraps: Int32Array; kinds: Int32Array; limits: readonly Float64Array[] },
): FrameCandidates["pairs"] {
  const from = found?.offsets[frame] ?? 0;
  const size = found === null ? 0 : found.offsets[frame + 1] - from;
  const i = new Int32Array(size);
  const j = new Int32Array(size);
  const shift = new Int32Array(AXES * size);
  const distance = new Float32Array(size);
  let count = 0;
  for (let p = from; p < from + size; p++) {
    const a = found!.i[p];
    const b = found!.j[p];
    const d = Math.fround(found!.d[p]);
    if (d > limits[kinds[a]][kinds[b]]) continue;
    const direct = a <= b;
    i[count] = direct ? a : b;
    j[count] = direct ? b : a;
    const left = AXES * a;
    const right = AXES * b;
    const row = AXES * p;
    const out = AXES * count;
    const sign = direct ? 1 : -1;
    shift[out] = sign * (found!.S[row] + wraps[left] - wraps[right]);
    shift[out + 1] = sign * (found!.S[row + 1] + wraps[left + 1] - wraps[right + 1]);
    shift[out + 2] = sign * (found!.S[row + 2] + wraps[left + 2] - wraps[right + 2]);
    distance[count++] = d;
  }
  return {
    i: i.subarray(0, count),
    j: j.subarray(0, count),
    shift: shift.subarray(0, AXES * count),
    distance: distance.subarray(0, count),
  };
}

function ruleSides(rule: CandidateRule, atom: AtomNames): number {
  if (isExcepted(rule.except, atom)) return 0;
  // Bit 0 denotes the first side of a rule, bit 1 the second.
  return Number(ruleNames(rule.match, rule.a, atom)) | (Number(ruleNames(rule.match, rule.b, atom)) << 1);
}
