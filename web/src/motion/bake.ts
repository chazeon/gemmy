// The bake (docs/plans/motion.md §4, §5.1, §10.7h): the bonds and the center–ligand links of a trajectory, found as its
// frames stream. Pass 1 (candidates, compile/candidates.ts) runs on each batch of frames as it is pushed and adds the
// batch's candidate pairs to the pair trace (compile/pair-trace.ts), never the frames. finish runs pass 2
// (compile/connectivity.ts) over the trace, once for the bonds and once for the links, and encodes the alive runs for
// transfer (compile/baked.ts). After that the Baker keeps the trace, so retune re-runs pass 2 with another hysteresis or
// debounce, without another read.
import { COORDS } from "../geom/axes";
import type { BakedPairs, BakeRules } from "../compile/baked";
import {
  type BatchCandidates,
  type BatchSearch,
  type BatchSpec,
  batchCandidates,
  type KindCutoff,
} from "../compile/candidates";
import {
  type BondRuns,
  bondRuns,
  type ConnectivityOptions,
  type FloorDistance,
  MAX_TUNED_HYSTERESIS,
} from "../compile/connectivity";
import { PairTrace } from "../compile/pair-trace";
import type { TrajectoryFrame } from "../trajectory/coordinator";
import type { BakeMessage } from "./protocol";

// The kind of an atom that no scene point follows: its pairs are never baked (compile/baked.ts).
const NO_KIND = -1;

// The form distance of a pair of atoms (connectivity.ts), or null when no rule joins them.
export type FormDistance = (i: number, j: number) => number | null;

// fastatoms keeps the pairs strictly inside a cutoff, while pass 2 keeps a bond up to and including its break distance
// (connectivity.ts). The search therefore runs a hair past the band, so a pair at exactly the band is a candidate.
const CUTOFF_REACH = 1 + 1e-9;

// The kind pairs pass 1 searches, each with its own cutoff: every pair of kinds that a bond or a link rule names, out to
// its largest form distance (either direction, as the bond and the link forms read them) pushed out by the hysteresis
// band (the larger of the rules' hysteresis and MAX_TUNED_HYSTERESIS), so every pair pass 2 can join is among the
// candidates. A kind pair no rule names is never searched.
export function kindCutoffs(rules: BakeRules): KindCutoff[] {
  const k = rules.kindCount;
  const breakGrowth = 1 + Math.max(rules.hysteresis, MAX_TUNED_HYSTERESIS);
  const pairs: KindCutoff[] = [];
  for (let a = 0; a < k; a++) {
    for (let b = a; b < k; b++) {
      const form = Math.max(distanceBetween(rules.bondDistance, k, a, b), distanceBetween(rules.linkDistance, k, a, b));
      // The break distance (form * breakGrowth) times the reach, multiplied in this order so the candidate lists stay
      // bit-identical.
      if (form > 0) pairs.push({ a, b, cutoff: form * (breakGrowth * CUTOFF_REACH) });
    }
  }
  return pairs;
}

// The batch pass 1 is given: the rules' kinds (an atom with no kind takes kindCount, which no kind pair names, so it is
// never searched), the periodic axes, the kind pairs and the skin. A parse worker is given the same (pool.ts).
export function batchSpecOf(rules: BakeRules, kept: readonly number[] | null = null): BatchSpec {
  return {
    kept,
    kinds: rules.kindOf.map((kind) => (kind === NO_KIND ? rules.kindCount : kind)),
    pbc: rules.pbc,
    pairs: kindCutoffs(rules),
    skin: rules.skin,
  };
}

// The form distance of a bond: the rule's r_on between the two kinds (symmetric), or null.
export function bondForm(rules: BakeRules): FormDistance {
  return (i, j) => {
    const a = rules.kindOf[i];
    const b = rules.kindOf[j];
    if (a === NO_KIND || b === NO_KIND) return null;
    return positiveOrNull(rules.bondDistance[a * rules.kindCount + b]);
  };
}

// The shortest distance of a bond: the rule's r_min between the two kinds (symmetric), 0 for none.
export function bondFloor(rules: BakeRules): FloorDistance {
  return (i, j) => {
    const a = rules.kindOf[i];
    const b = rules.kindOf[j];
    if (a === NO_KIND || b === NO_KIND) return 0;
    return rules.bondFloor[a * rules.kindCount + b];
  };
}

// The form distance of a center–ligand link. A rule names its center, so the pair counts with either atom as the center:
// the larger of the two directions, or null when neither names it.
export function linkForm(rules: BakeRules): FormDistance {
  return (i, j) => {
    const a = rules.kindOf[i];
    const b = rules.kindOf[j];
    if (a === NO_KIND || b === NO_KIND) return null;
    const k = rules.kindCount;
    return positiveOrNull(distanceBetween(rules.linkDistance, k, a, b));
  };
}

// The shortest distance of a center–ligand link: the smallest r_min of the directions a rule names the pair in, 0 for none.
export function linkFloor(rules: BakeRules): FloorDistance {
  return (i, j) => {
    const a = rules.kindOf[i];
    const b = rules.kindOf[j];
    if (a === NO_KIND || b === NO_KIND) return 0;
    const k = rules.kindCount;
    const named = [a * k + b, b * k + a].filter((at) => rules.linkDistance[at] > 0);
    return named.length === 0 ? 0 : Math.min(...named.map((at) => rules.linkFloor[at]));
  };
}

// The bake of one trajectory, fed batch by batch in file order: push each batch, then finish once. The candidates stay
// after finish, so retune can run pass 2 again. Its hysteresis must not exceed the band the candidates cover (the
// larger of the rules' hysteresis and MAX_TUNED_HYSTERESIS): a retune above it is a caller error, which the page never
// sends, and the pairs it would need were not kept.
export class Baker {
  private readonly rules: BakeRules;
  private readonly spec: BatchSpec;
  private readonly search: BatchSearch;
  // Every pushed frame's candidate pairs, in file order (only atoms of a kind a rule names are searched).
  private readonly trace = new PairTrace();
  // The full searches the batches ran: each batch's first frame, and each rebuild of its skin.
  private fullSearches = 0;
  // The time pass 1 has taken so far, in milliseconds (a parse worker's pass 1 counts here too).
  private passOneMilliseconds = 0;

  constructor(rules: BakeRules, search: BatchSearch) {
    this.rules = rules;
    this.spec = batchSpecOf(rules);
    this.search = search;
  }

  // Pass 1 on the next batch of frames. The frames are read here and not kept, so the caller may drop them once this
  // returns.
  push(frames: readonly TrajectoryFrame[]): void {
    if (frames.length === 0) return;
    this.pushCandidates(batchCandidates(frames, this.spec, this.search));
  }

  // The candidates of the next batch, when pass 1 ran already (in a parse worker, with the same spec and the coordinator's
  // unwrap: see compile/candidates.ts shiftCandidates). The batch is dropped once its pairs are in the trace.
  pushCandidates(batch: BatchCandidates): void {
    for (const pairs of batch.frames) this.trace.addFrame(pairs);
    this.fullSearches += batch.rebuilds;
    this.passOneMilliseconds += batch.milliseconds;
  }

  // Pass 2 with the rules' own hysteresis and debounce, over every pushed frame.
  finish(): BakeMessage {
    return this.retune({ hysteresis: this.rules.hysteresis, debounce: this.rules.debounce });
  }

  // Pass 2 for the bonds and for the links, over every pushed frame, with these options. `milliseconds` is pass 1's time so
  // far plus this pass 2.
  retune(options: ConnectivityOptions): BakeMessage {
    const started = performance.now();
    const bonds = bondRuns(this.trace, bondForm(this.rules), bondFloor(this.rules), options);
    const links = bondRuns(this.trace, linkForm(this.rules), linkFloor(this.rules), options);
    const passTwoMilliseconds = performance.now() - started;
    return {
      kind: "bake",
      bonds: encodePairs(bonds),
      links: encodePairs(links),
      fullSearches: this.fullSearches,
      milliseconds: this.passOneMilliseconds + passTwoMilliseconds,
    };
  }
}

function positiveOrNull(distance: number): number | null {
  return distance > 0 ? distance : null;
}

// The distance a kind pair's table holds, in either order (the tables are symmetric, but a link is written one way):
// the larger of the two entries of the k-by-k table.
function distanceBetween(table: ArrayLike<number>, k: number, a: number, b: number): number {
  return Math.max(table[a * k + b], table[b * k + a]);
}

// The pairs' alive runs in the flat form the page reads (compile/baked.ts): pair p's runs are the entries from first[p]
// up to first[p + 1]. Every array is sized exactly, so each one's buffer can move to the page whole.
function encodePairs(bonds: BondRuns[]): BakedPairs {
  const runCount = bonds.reduce((sum, bond) => sum + bond.runs.length, 0);
  const baked: BakedPairs = {
    i: new Int32Array(bonds.length),
    j: new Int32Array(bonds.length),
    shift: new Int32Array(COORDS * bonds.length),
    first: new Int32Array(bonds.length + 1),
    start: new Int32Array(runCount),
    end: new Int32Array(runCount),
  };
  let run = 0;
  bonds.forEach((bond, p) => {
    baked.i[p] = bond.pair.i;
    baked.j[p] = bond.pair.j;
    baked.shift.set(bond.pair.shift, COORDS * p);
    baked.first[p] = run;
    bond.runs.forEach((span) => {
      baked.start[run] = span.start;
      baked.end[run] = span.end;
      run++;
    });
  });
  baked.first[bonds.length] = run;
  return baked;
}
