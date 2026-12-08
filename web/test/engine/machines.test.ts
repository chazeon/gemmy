// The engine's machines (engine/machines/): the hysteresis table, debounce, the link machines and the pair rules, on
// hand-worked series; and, on generated series, the same runs as the bond machine of motion-compile/connectivity.ts.
import { describe, expect, it } from "vitest";
import { type AtomImage, type Run } from "@/build/engine/types";
import { directedKey, type PairKey, pairKey } from "../support/machines/distances";
import { type RuleWindow } from "../support/machines/rules";
import {
  debounceRuns,
  holdRuns,
  type Link,
  linkRuns,
  machineRuns,
  type PairSeries,
  pairRuns,
} from "../support/reference-machines";

const NAN = Number.NaN;

// A series of the given pairs, each a list of per-frame distances (NaN for absent).
function seriesOf(pairs: Record<PairKey, number[]>): PairSeries {
  const entries = Object.entries(pairs);
  return {
    frameCount: entries[0][1].length,
    distances: new Map(entries.map(([key, values]) => [key, Float32Array.from(values)])),
  };
}

function runsOf(found: Run[]): [number, number][] {
  return found.map((run) => [run.start, run.end]);
}

describe("hysteresis: one machine before debounce", () => {
  it("starts inside [min, max], holds inside the widened window and leaves outside it", () => {
    // Window [1, 2], h 0.2: the widened window is [0.833, 2.4]. 2.3 is held, 2.5 leaves, and 1.5 starts a new run.
    const runs = holdRuns(Float32Array.of(0.9, 1.5, 2.3, 2.5, 1.5), { min: 1, max: 2 }, 0.2, Infinity);
    expect(runs).toEqual([
      { start: 1, end: 3 },
      { start: 4, end: 5 },
    ]);
  });

  it("leaves below min over 1 + h", () => {
    // The widened lower bound is 1 / 1.2 = 0.8333: 0.84 is held, 0.83 leaves.
    const runs = holdRuns(Float32Array.of(1.5, 0.84, 0.83, 1.5), { min: 1, max: 2 }, 0.2, Infinity);
    expect(runs).toEqual([
      { start: 0, end: 2 },
      { start: 3, end: 4 },
    ]);
  });

  it("includes both bounds at the start", () => {
    expect(runsOf(holdRuns(Float32Array.of(1, 2, 2.0000002), { min: 1, max: 2 }, 0, Infinity))).toEqual([[0, 2]]);
  });

  it("holds 1.20000002 at window max 1 and h 0.2, the Float32 edge (fround of 1.2 is the hold bound)", () => {
    const distances = Float32Array.of(0.5, 1.20000002, 1.3);
    expect(runsOf(holdRuns(distances, { min: 0.5, max: 1 }, 0.2, Infinity))).toEqual([[0, 2]]);
    expect(runsOf(holdRuns(distances, { min: 0.5, max: 1 }, 0, Infinity))).toEqual([[0, 1]]);
  });

  it("expires a long band hold at the first frame outside the decision window", () => {
    const distances = Float32Array.of(1.5, 2.2, 2.2, 2.2, 2.2, 2.2, 1.6, 2.2);
    expect(holdRuns(distances, { min: 1, max: 2 }, 0.2, 5)).toEqual([run(0, 5), run(6, 8)]);
  });

  it("counts an absent frame as far", () => {
    expect(runsOf(holdRuns(Float32Array.of(1.5, NAN, 1.5), { min: 1, max: 2 }, 0.2, Infinity))).toEqual([
      [0, 1],
      [2, 3],
    ]);
  });
});

describe("debounce", () => {
  it("fills a gap shorter than m", () => {
    expect(debounceRuns([run(0, 3), run(4, 10)], 2, 20)).toEqual([run(0, 10)]);
  });

  it("drops a run shorter than m", () => {
    // The gap of 4 frames is not filled, so the one-frame run in the middle is dropped on its own.
    expect(debounceRuns([run(2, 3), run(7, 15)], 3, 20)).toEqual([run(7, 15)]);
    // A gap of 2 frames is filled first, so the two runs join and nothing is dropped.
    expect(debounceRuns([run(2, 3), run(5, 15)], 3, 20)).toEqual([run(2, 15)]);
  });

  it("keeps a short run that touches the first or last frame", () => {
    expect(debounceRuns([run(0, 1), run(5, 6), run(19, 20)], 3, 20)).toEqual([run(0, 1), run(19, 20)]);
  });

  it("counts absent frames as gaps that debounce fills", () => {
    const distances = Float32Array.of(1.5, NAN, NAN, 1.5, 1.5, 9);
    const window = { min: 1, max: 2 };
    expect(runsOf(machineRuns(distances, window, { hysteresis: 0, debounce: 3, window: Infinity }))).toEqual([[0, 5]]);
    expect(runsOf(machineRuns(distances, window, { hysteresis: 0, debounce: 2, window: Infinity }))).toEqual([
      [0, 1],
      [3, 5],
    ]);
  });

  it("with m = 0 the raw runs are the result", () => {
    const raw = [run(0, 1), run(3, 4)];
    expect(debounceRuns(raw, 0, 10)).toEqual(raw);
    const distances = Float32Array.of(1.5, 9, 1.5, 9);
    expect(machineRuns(distances, { min: 1, max: 2 }, { hysteresis: 0, debounce: 0, window: Infinity })).toEqual(
      holdRuns(distances, { min: 1, max: 2 }, 0, Infinity),
    );
  });
});

describe("links", () => {
  // Atom 0 (center) and atom 1 (ligand) on one pair. The directed rule is the rule of atom 0 that takes atom 1; the
  // reciprocal rule is the rule of atom 1 that takes atom 0. Each direction is its own key, and both share one distance
  // here, but their windows differ.
  const center: AtomImage = { atom: 0, n: [0, 0, 0] };
  const ligand: AtomImage = { atom: 1, n: [0, 0, 0] };
  const directed: RuleWindow = { rule: 3, min: 0, max: 2 };
  const reciprocal: RuleWindow = { rule: 4, min: 0, max: 1.2 };
  const values = [1.0, 1.5, 1.5, 1.0];
  const series = seriesOf({ "0|1|0,0,0": values, "1|0|0,0,0": values });

  it("gives a directed and a reciprocal rule on one pair separate runs", () => {
    const links: Link[] = [
      { center, ligand, rule: directed },
      { center: ligand, ligand: center, rule: reciprocal },
    ];
    const found = linkRuns(series, links, { hysteresis: 0, debounce: 0, window: Infinity });
    expect(found).toEqual([
      { key: "0|1|0,0,0#3", center, ligand, rule: 3, runs: [run(0, 4)] },
      { key: "1|0|0,0,0#4", center: ligand, ligand: center, rule: 4, runs: [run(0, 1), run(3, 4)] },
    ]);
  });

  it("keys a link by its direction, the ligand's shift relative to the center", () => {
    expect(directedKey(center, { atom: 1, n: [1, 0, 0] })).toBe("0|1|1,0,0");
    expect(directedKey({ atom: 1, n: [1, 0, 0] }, center)).toBe("1|0|-1,0,0");
    expect(directedKey(center, ligand)).not.toBe(directedKey(ligand, center));
  });

  it("reads no distance for a direction the series does not hold", () => {
    const onlyForward = seriesOf({ "0|1|0,0,0": values });
    expect(
      linkRuns(onlyForward, [{ center: ligand, ligand: center, rule: reciprocal }], {
        hysteresis: 0,
        debounce: 0,
        window: Infinity,
      }),
    ).toEqual([]);
  });
});

describe("pair keys", () => {
  it("writes a pair in one order: the smaller atom first", () => {
    expect(pairKey(1, 0, [0, 0, -1])).toBe("0|1|0,0,1");
    expect(pairKey(0, 1, [0, 0, 1])).toBe("0|1|0,0,1");
  });

  it("writes a self pair with its shift's first non-zero axis positive", () => {
    expect(pairKey(2, 2, [0, -1, 0])).toBe("2|2|0,1,0");
    expect(pairKey(2, 2, [0, 1, 0])).toBe("2|2|0,1,0");
  });
});

describe("pair rules", () => {
  it("gives each rule that names a pair its own runs, and no entry for a pair no rule names", () => {
    const series = seriesOf({
      [pairKey(0, 1, [0, 0, 0])]: [1.5, 1.5, 0.6],
      [pairKey(1, 2, [0, 0, 0])]: [5, 5, 5],
    });
    const rules: RuleWindow[] = [
      { rule: 0, min: 1, max: 2 },
      { rule: 1, min: 0.5, max: 2 },
    ];
    const rulesOf = (pair: PairKey) => (pair === pairKey(0, 1, [0, 0, 0]) ? rules : []);
    expect(pairRuns(series, rulesOf, { hysteresis: 0, debounce: 0, window: Infinity })).toEqual([
      { pair: pairKey(0, 1, [0, 0, 0]), rule: 0, runs: [run(0, 2)] },
      { pair: pairKey(0, 1, [0, 0, 0]), rule: 1, runs: [run(0, 3)] },
    ]);
  });
});

function run(start: number, end: number): Run {
  return { start, end };
}
