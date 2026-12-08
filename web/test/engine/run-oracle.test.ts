import { writesOf } from "../support/segment-writes";
// The oracle harness itself (test/support/run-oracle.ts): a comparison must see the differences it exists for and name the first
// differing key and frame, so each kind of difference is made on purpose and the message is read. A producer that is wrong in one
// way (a changed payload, a lost write, a wrong translation, a search during a paint edit, a stale settle) must fail a case.

import { describe, expect, it } from "vitest";
import { type RunScene } from "@/build/engine/run-types";
import { compileRun } from "../support/oracle/compile-run";
import { driftConfig, driftSource } from "../support/run-drift";
import {
  batchesOf,
  checkEdit,
  checkSettle,
  checkStream,
  DEFAULT_OPTIONS,
  diffRuns,
  type OracleCase,
  PLAIN,
  PRODUCTION,
  type RunProducer,
  splitsOf,
} from "../support/run-oracle";
import { ORACLE_CASES } from "../support/run-oracle-cases";

const source = driftSource([0, 1, 2, 3, 4, 5, 6, 7]);
const drift: OracleCase = {
  name: "drift",
  rows: [],
  source,
  paint: { at: 3, config: driftConfig({ elements: { Fe: { color: [0.9, 0.1, 0.1] } } }) },
  triggers: () => undefined,
};
const run: RunScene = compileRun(source, PLAIN);
const copy = (): RunScene => structuredClone(run);

describe("diffRuns names the first differing key and frame", () => {
  it("finds nothing between a run and its copy", () => {
    expect(diffRuns(copy(), run)).toBeNull();
  });

  it("names a changed payload, its record and the frame of the segment", () => {
    const changed = copy();
    const bond = changed.bonds[0];
    const last = bond.segments[bond.segments.length - 1];
    (last.payload as { radius: number }).radius += 0.01;
    expect(diffRuns(changed, run)).toMatchObject({ where: `bonds[${bond.key}]`, key: bond.key, frame: last.run.start });
  });

  it("names a segment that ends a frame early at that frame", () => {
    const changed = copy();
    const atom = changed.atoms.find((record) => record.segments[0].run.end === 8) ?? changed.atoms[0];
    atom.segments[0].run = { start: atom.segments[0].run.start, end: 7 };
    expect(diffRuns(changed, run)).toMatchObject({ key: atom.key, frame: 7 });
  });

  it("names a missing or extra record by key", () => {
    const missing = copy();
    const [gone] = missing.atoms.splice(2, 1);
    expect(diffRuns(missing, run)).toMatchObject({ key: gone.key, frame: 0 });
    expect(diffRuns(run, missing)?.key).toBe(run.atoms[2].key);
    expect(gone.key).toBe(run.atoms[2].key);
  });

  it("compares records in canonical order", () => {
    const swapped = copy();
    [swapped.points[0], swapped.points[1]] = [swapped.points[1], swapped.points[0]];
    expect(diffRuns(swapped, run)).toBeNull();
  });

  it("names a translation that differs on one frame, to the number", () => {
    const changed = copy();
    changed.translation[3 * 5 + 1] += 1e-12;
    expect(diffRuns(changed, run)).toMatchObject({ where: "translation[frame 5][1]", frame: 5 });
  });

  it("names a lattice and a frame count", () => {
    const changed = copy();
    changed.lattice[9 * 2 + 4] += 0.5;
    expect(diffRuns(changed, run)).toMatchObject({ where: "lattice[frame 2][4]", frame: 2 });
    expect(diffRuns({ ...run, frameCount: 7 }, run)).toMatchObject({ where: "frameCount", frame: 7 });
  });

  it("compares warnings and materials in canonical order", () => {
    expect(diffRuns({ ...run, warnings: ["b", "a"] }, { ...run, warnings: ["a", "b"] })).toBeNull();
    const ids = Object.keys(run.materials);
    const reordered = Object.fromEntries([...ids].reverse().map((id) => [id, run.materials[id]]));
    expect(diffRuns({ ...run, materials: reordered }, run)).toBeNull();
  });

  it("names a header difference: the bond reach and the window", () => {
    expect(diffRuns({ ...run, bondReach: [run.bondReach[0] + 1] }, run)).toMatchObject({ where: "bondReach" });
    expect(diffRuns({ ...run, window: { ...run.window, high: [2, 1, 1] } }, run)).toMatchObject({ where: "window" });
  });

  it("tells -0 from 0", () => {
    const changed = copy();
    changed.translation[0] = -0;
    const zero = copy();
    zero.translation[0] = 0;
    expect(diffRuns(changed, zero)).toMatchObject({ where: "translation[frame 0][0]", frame: 0 });
  });
});

// A producer that is wrong in one way, made over the production one.
function faulty(name: string, make: (open: RunProducer["open"]) => RunProducer["open"]): RunProducer {
  return { ...PRODUCTION, name, open: make(PRODUCTION.open) };
}

describe("a wrong producer fails a case, naming the key and the frame", () => {
  it("fails on a payload that a push gets wrong", () => {
    const producer = faulty("wrong payload", (open) => (src, first, options) => {
      const handle = open(src, first, options);
      return {
        ...handle,
        push(frames) {
          const delta = handle.push(frames);
          for (const record of delta.atoms) {
            for (const write of writesOf(record.writes)) (write.payload as { material: string }).material += "!";
          }
          return delta;
        },
      };
    });
    expect(() => checkStream(drift, producer, [7])).toThrow(
      /applyDelta: first difference in atoms\[.*\] \(key ".*"\), frame 1 \(index 0\)/,
    );
  });

  it("fails on a push that loses a record's segment", () => {
    const producer = faulty("lost write", (open) => (src, first, options) => {
      const handle = open(src, first, options);
      return {
        ...handle,
        push(frames) {
          const delta = handle.push(frames);
          delta.bonds = delta.bonds.filter((record) => record.isNew || record.writes.length === 0);
          return delta;
        },
      };
    });
    expect(() => checkStream(drift, producer, [1, 1, 1, 1, 1, 1, 1])).toThrow(/first difference in bonds\[/);
  });

  it("fails on a translation that a push gets wrong, at its frame", () => {
    const producer = faulty("wrong translation", (open) => (src, first, options) => {
      const handle = open(src, first, options);
      return {
        ...handle,
        push(frames) {
          const delta = handle.push(frames);
          delta.translation[0] += 1e-9;
          return delta;
        },
      };
    });
    expect(() => checkStream(drift, producer, [2, 5])).toThrow(/translation\[frame 1\]\[0\]/);
  });

  it("fails on fact segments that differ though the run is the same", () => {
    const producer = faulty("wrong facts", (open) => (src, first, options) => {
      const handle = open(src, first, options);
      return {
        ...handle,
        unstyled() {
          const facts = (handle.unstyled as () => ReturnType<NonNullable<typeof handle.unstyled>>)();
          const [segment] = facts.atoms[0].segments;
          segment.facts = { end: { ...segment.facts.end, element: "Xx" } };
          return facts;
        },
      };
    });
    expect(() => checkStream(drift, producer, [7])).toThrow(/fact segments: first difference in atoms\[/);
  });

  it("fails on a paint edit that searches", () => {
    const producer = faulty("searching paint", (open) => (src, first, options) => {
      const handle = open(src, first, options);
      return {
        ...handle,
        restyle(config) {
          src.search.far({ points: new Float64Array(3), lattice: new Float64Array(9), pbc: [true, true, true] }, 1);
          return (handle.restyle as NonNullable<typeof handle.restyle>)(config);
        },
      };
    });
    expect(() => checkStream(drift, producer, [1, 1, 1, 1, 1, 1, 1], drift.paint)).toThrow(/a paint edit searched/);
  });

  it("fails on a settle that is not the history-on compile, and on an edit that searches when it may not", () => {
    const stale: RunProducer = {
      ...PRODUCTION,
      name: "stale settle",
      settle: (src, options) => PRODUCTION.settle(src, { ...options, debounce: options.debounce + 3 }),
    };
    expect(() => checkSettle(drift, stale, DEFAULT_OPTIONS[0])).toThrow(/the settled run: first difference/);
    const searching: RunProducer = {
      ...PRODUCTION,
      name: "searching edit",
      settle(src, options) {
        const settled = PRODUCTION.settle(src, options);
        return { ...settled, edit: (next, nextOptions) => PRODUCTION.settle(next, nextOptions).run };
      },
    };
    const edit = { name: "paint", editClass: "paint", config: drift.paint?.config, searches: "none" } as const;
    expect(() => checkEdit(drift, searching, DEFAULT_OPTIONS[0], edit)).toThrow(/the edit searched \d+ frames/);
  });
});

describe("the batchings", () => {
  it("are one at a time, seven at a time and the whole run by default, without repeats", () => {
    expect(batchesOf(drift)).toEqual([[1, 1, 1, 1, 1, 1, 1], [7]]);
    const long = { ...drift, source: driftSource([0, 1, 2, 3, 4, 5, 6, 7, 0, 1, 2, 3, 4, 5, 6, 7]) };
    expect(batchesOf(long)).toEqual([splitsOf(15, 1), [7, 7, 1], [15]]);
  });

  it("every oracle case runs at the three sizes or names its own", () => {
    for (const oracleCase of ORACLE_CASES) {
      const rest = oracleCase.source.frames.length - 1;
      for (const sizes of batchesOf(oracleCase)) expect(sizes.reduce((a, b) => a + b, 0)).toBe(rest);
    }
  });
});
