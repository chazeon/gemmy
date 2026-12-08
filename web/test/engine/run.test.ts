// The run and its frame graph (phase-4 contract §5, §5.2, §7) on hand-built frames in a 10 A cubic cell. The graph's edge
// distances are Float64 from the frame's positions (R11.2); the run's tests compare the run's sampled frames with frame k
// alone (history: false), with history on, and with the validator.
import { describe, expect, it } from "vitest";
import { parseSceneConfig, type SceneConfig } from "@/build/config/config";
import { imageKey } from "@/build/engine/keys";
import { type RunOptions } from "@/build/engine/run";
import { type FrameCandidates, type PairSearch } from "@/build/engine/run-candidates";
import { sampleRun } from "@/build/engine/sample";
import { sameFaces } from "@/build/rules/canonical-faces";
import { flatLattice } from "@/core/geom/lattice";
import { validateScene } from "@/core/model/scene";
import { type Structure } from "@/read/structure/structure";
import { parseImageKey } from "../support/image-key";
import { compileFrame, compileRun, type RunSource } from "../support/oracle/compile-run";
import { graphOn } from "../support/oracle/run-graph";
import { openRunStream } from "../support/oracle/run-stream";
import { bruteSearch, frameOf, runSourceOf, structureOf } from "../support/run-frames";
import { diffScenes } from "../support/run-oracle-diff";
import { skinSearchOf } from "../support/skin-candidates";

describe("the run's frame graph", () => {
  it("gives each candidate edge its Float64 distance from the frame's positions, not the Float32 candidate one (R11.2)", () => {
    // Two atoms at fractions 0.1 and 0.3 along a 10 A cube: 2 A apart. The candidate's Float32 distance is not used.
    const lattice = flatLattice([
      [10, 0, 0],
      [0, 10, 0],
      [0, 0, 10],
    ]);
    const candidate: FrameCandidates = {
      pairs: {
        i: Int32Array.from([0]),
        j: Int32Array.from([1]),
        shift: Int32Array.from([0, 0, 0]),
        distance: Float32Array.from([2.0000001]),
      },
      far: Int32Array.from([]),
    };
    const graph = graphOn(
      {
        frames: [{ lattice, fractions: Float64Array.from([0.1, 0, 0, 0.3, 0, 0]) }],
        candidates: [candidate],
        bonds: [],
        clusters: [],
        links: [],
      },
      0,
    );
    // 2 A in Float64 (the candidate's 2.0000001 is Float32 and is not read).
    for (const [from, to] of [
      [0, 1],
      [1, 0],
    ]) {
      const [edge] = graph.get(from) ?? [];
      expect(edge.index).toBe(to);
      expect(edge.distance).toBeCloseTo(2, 12);
      expect(edge.distance).not.toBe(2.0000001);
    }
  });
});

const ELEMENTS = ["Fe", "O", "O", "O", "O", "O", "O", "H", "H"];

// The atoms at frame k: an octahedral Fe with six O (the O at -x leaves for frames 4 and 5), and an H2 molecule that drifts
// along x across the x = 1 face. Its bond breaks for one frame (frame 3: 0.95 A, beyond the bond's 0.9 A window).
function positionsAt(k: number): [number, number, number][] {
  const x = 0.95 + 0.02 * k;
  const bond = k === 3 ? 0.095 : 0.037;
  const left = k === 4 || k === 5 ? 0.2 : 0.3;
  return [
    [0.5, 0.5, 0.5],
    [0.7, 0.5, 0.5],
    [left, 0.5, 0.5],
    [0.5, 0.7, 0.5],
    [0.5, 0.3, 0.5],
    [0.5, 0.5, 0.7],
    [0.5, 0.5, 0.3],
    [x - 0.037, 0.2, 0.2],
    [x - 0.037 + bond, 0.2, 0.2],
  ];
}

// The run's config: the H-H bond (0.9 A), the Fe-O6 polyhedron (1.8 to 2.4 A, four to six ligands), keep centered on.
function configOf(): SceneConfig {
  return parseSceneConfig({
    cells: { whole_molecules: false },
    motion: { keep_centered: true },
    bonds: [{ a: "H", b: "H", match: "elements", min: 0, max: 0.9 }],
    polyhedra: [
      {
        name: "FeO6",
        center: "Fe",
        ligands: ["O"],
        min: 1.8,
        max: 2.4,
        min_coordination: 4,
        max_coordination: 6,
        topology_mode: "topology_locked",
        material: "polyhedron",
      },
    ],
  });
}

// A run source over the frames at the given indices of the drifting case.
function sourceOf(indices: number[], config: SceneConfig = configOf()): RunSource {
  return runSourceOf(config, ELEMENTS, indices.map(positionsAt));
}

const RUN: RunOptions = { hysteresis: 0.2, debounce: 2, history: true };
const NO_HISTORY: RunOptions = { hysteresis: 0.2, debounce: 2, history: false };
const FRAMES = [0, 1, 2, 3, 4, 5, 6, 7];

describe("a run", () => {
  it("equals frame k alone without history, on every frame (§7)", () => {
    const source = sourceOf(FRAMES);
    const run = compileRun(source, NO_HISTORY);
    expect(run.polyhedra.length).toBeGreaterThan(0);
    expect(run.bonds.length).toBeGreaterThan(0);
    for (const k of FRAMES) {
      const sampled = sampleRun(run, source.frames, { topologyRevision: 0, styleRevision: 0, k, alphaEff: 0 });
      expect(diffScenes(sampled, compileFrame(k, source), k)).toBeNull();
    }
  });

  it("keeps a one-frame bond flicker as one segment under debounce (R11.1)", () => {
    // Two H atoms 0.74 A apart with the bond broken on frame 2 only: debounce m = 2 fills the one-frame gap.
    const pair = (k: number): [number, number, number][] => [
      [0.3, 0.2, 0.2],
      [0.3 + (k === 2 ? 0.095 : 0.074), 0.2, 0.2],
    ];
    const config = parseSceneConfig({
      cells: { whole_molecules: false },
      bonds: [{ a: "H", b: "H", match: "elements", min: 0, max: 0.9 }],
    });
    const frames = [0, 1, 2, 3, 4].map((k) => frameOf(k, pair(k)));
    const source: RunSource = {
      config,
      structure: {
        ...structureOf(frames[0], ["H", "H"]),
        atoms: [
          { element: "H", fractional: [0.3, 0.2, 0.2], styleKey: "H" },
          { element: "H", fractional: [0.374, 0.2, 0.2], styleKey: "H" },
        ],
      },
      labels: {},
      vectors: undefined,
      frames,
      search: bruteSearch(),
    };
    const run = compileRun(source, { hysteresis: 0, debounce: 2, history: true });
    expect(run.bonds).toHaveLength(1);
    expect(run.bonds[0].segments).toEqual([
      { run: { start: 0, end: 5, firstLength: expect.closeTo(0.74, 6) }, payload: expect.any(Object) },
    ]);
  });

  it("keeps the first length of each dash block through a gap and measures the next block", () => {
    const config = parseSceneConfig({
      cells: { whole_molecules: false },
      motion: { window: 4, keep_centered: false },
      bonds: [{ a: "H", b: "H", min: 0.5, max: 1.0, style: "dashed" }],
    });
    const distances = [0.62, 1.4, 0.75, 0.81, 0.91, 0.73];
    const source = runSourceOf(
      config,
      ["H", "H"],
      distances.map((length) => [
        [0.2, 0.2, 0.2],
        [0.2 + length / 10, 0.2, 0.2],
      ]),
    );
    const options = { ...RUN, hysteresis: 0, debounce: 0 };
    const run = compileRun(source, options);
    expect(run.bonds[0].segments.map(({ run: span }) => span)).toEqual([
      { start: 0, end: 1, firstLength: expect.closeTo(0.62, 6) },
      { start: 2, end: 4, firstLength: expect.closeTo(0.62, 6) },
      { start: 4, end: 6, firstLength: expect.closeTo(0.91, 6) },
    ]);
  });

  it("validates on every sampled frame (§6.4)", () => {
    const source = sourceOf(FRAMES);
    const run = compileRun(source, RUN);
    for (const k of FRAMES) {
      const sampled = sampleRun(run, source.frames, { topologyRevision: 0, styleRevision: 0, k, alphaEff: 0 });
      expect(validateScene(sampled)).toEqual([]);
    }
  });

  it("is frame 1 when the run has one frame (N = 1)", () => {
    const one = sourceOf([0]);
    const single = compileRun(one, RUN);
    const sampled = sampleRun(single, one.frames, { topologyRevision: 0, styleRevision: 0, k: 0, alphaEff: 0 });
    const expected = compileFrame(0, one);
    const key =
      "0@0,0,0|0|1@0,0,0;2@0,0,0;3@0,0,0;4@0,0,0;5@0,0,0;6@0,0,0|0,2,4;0,3,5;0,4,3;0,5,2;1,2,5;1,3,4;1,4,2;1,5,3";
    expect(sampled.polyhedra[0].key).toBe(key);
    const [topology] = sampled.topologies;
    expect(sameFaces(topology.faces, expected.topologies[0].faces)).toBe(true);
    expect(sampled).toEqual({
      ...expected,
      polyhedra: expected.polyhedra.map((record) => ({ ...record, key, topology: `t:${key}` })),
      topologies: expected.topologies.map((record) => ({ ...record, key: `t:${key}`, faces: topology.faces })),
    });
  });

  it("gives an epoch change its own polyhedron key, with history (R12.6)", () => {
    // The left oxygen leaves on frames 4 and 5. The original record resumes on frame 6.
    const source = sourceOf(FRAMES);
    const run = compileRun(source, RUN);
    const records = run.polyhedra.filter((record) => record.entity === "0|0");
    expect(records).toHaveLength(3);
    for (const record of records) {
      const [center, , ligands] = record.key.split("|");
      const rel = ligands.split(";").map(parseImageKey);
      const origin = parseImageKey(center);
      expect(
        rel.map(({ atom, n }) =>
          imageKey({
            atom,
            n: [n[0] + origin.n[0], n[1] + origin.n[1], n[2] + origin.n[2]],
          }),
        ),
      ).toEqual(record.segments[0].payload.ligands);
    }
    expect(records.some((record) => record.segments.length === 2)).toBe(true);
  });
});

describe("the refs are checked before the search (R40.1)", () => {
  // A shift along an open axis is a bad ref: `select.shell_of` names it, and the search is never called.
  const frames = [0, 1].map((k) =>
    frameOf(k, [
      [0.3, 0.2, 0.2],
      [0.374, 0.2, 0.2],
    ]),
  );
  // The brute search, counting every call of either kind.
  const countingCalls = (): PairSearch & { calls: () => number } => {
    const inner = bruteSearch();
    let calls = 0;
    return {
      skin: skinSearchOf,
      pairs: (...args) => {
        calls += 1;
        return inner.pairs(...args);
      },
      far: (...args) => {
        calls += 1;
        return inner.far(...args);
      },
      calls: () => calls,
    };
  };
  const badSource = (search: PairSearch): RunSource => {
    const config = parseSceneConfig({
      cells: { whole_molecules: false },
      select: { shell_of: "0+1_0_0" },
      bonds: [{ a: "H", b: "H", match: "elements", min: 0, max: 0.9 }],
    });
    const structure: Structure = { ...structureOf(frames[0], ["H", "H"]), pbc: [false, false, false] };
    return { config, structure, labels: {}, vectors: undefined, frames, search };
  };

  it("fails a run before any search, naming the field", () => {
    const search = countingCalls();
    expect(() => compileRun(badSource(search), { hysteresis: 0, debounce: 0, history: true })).toThrow(
      /select\.shell_of/,
    );
    expect(search.calls()).toBe(0);
  });

  it("fails the streaming opening before any search, naming the field", () => {
    const search = countingCalls();
    const source = badSource(search);
    expect(() => openRunStream(source, frames[0])).toThrow(/select\.shell_of/);
    expect(search.calls()).toBe(0);
  });
});
