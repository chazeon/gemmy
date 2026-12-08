// The run scene's sampling (phase-4 contract §5.2, §6.4, R11.8 to 9, R13.2 and 4) on hand-built runs: a bond on one frame, an
// arrow whose anchor and material change, interpolation at alpha 0.5, a stepping interval, a computed centroid, the display
// box on an uncut open axis, the order and every sample's validity.
import { describe, expect, it } from "vitest";
import { type RunFrames, type RunScene } from "@/build/engine/run-types";
import { atomPointPosition, centroid, sampledBox, sampledCell, sampleRun } from "@/build/engine/sample";
import { effectiveSample, intervalSteps } from "@/build/engine/transform";
import { type CommittedSample, type Run } from "@/build/engine/types";
import { type Window } from "@/build/engine/window";
import { flatLattice } from "@/core/geom/lattice";
import { type Frame } from "@/core/model/frames";
import { type Scene, validateScene } from "@/core/model/scene";

const CUBE = flatLattice([
  [10, 0, 0],
  [0, 10, 0],
  [0, 0, 10],
]);
const STEP = flatLattice([
  [-2, 0, 0],
  [0, -1, 0],
  [0, 0, 1],
]);
const IDENTITY = flatLattice([
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]);
const MATERIAL = {
  type: "plain",
  base_color: [1, 1, 1, 1] as [number, number, number, number],
  roughness: 0.5,
  metallic: 0,
  alpha: 1,
};
const WHOLE: Run = { start: 0, end: 2 };
const CLUSTER = "0|1@0,0,0|2@0,0,0";
const SAMPLE_FRACTIONS = [
  [0, 0, 0, 0.2, 0.2, 0.2, 0.6, 0.6, 0.6],
  [0, 0, 0, 0.4, 0.4, 0.4, 0.6, 0.6, 0.6],
];

function concat(lattices: Float64Array[]): Float64Array {
  return Float64Array.from(lattices.flatMap((lattice) => [...lattice]));
}

function frames(lattices: Float64Array[], fractions: number[][] = SAMPLE_FRACTIONS): Frame[] {
  return lattices.map((lattice, index) => ({
    index,
    cell: { lattice, origin: new Float64Array(3) },
    rawPbc: [true, true, true],
    timestep: null,
    positions: {
      fractions: Float32Array.from(fractions[index]),
      imageFlags: new Int32Array(fractions[index].length),
    },
  }));
}

// Two frames of three atoms (file indices 0, 1, 2) in a cubic cell: a bond on frame 0 only, an arrow whose anchor and
// material change on frame 1, and a cluster of atoms 1 and 2 with its centroid and hull.
function base(lattices: Float64Array[] = [CUBE, CUBE]): RunScene {
  const atomPoint = (atom: number) => `${atom}@0,0,0`;
  return {
    frameCount: 2,
    lattice: concat(lattices),
    origin: new Float64Array(6),
    translation: new Float64Array(6),
    rules: { bonds: ["a-b"], polyhedra: [], clusters: [null] },
    bondReach: [10],
    materials: { m1: MATERIAL, m2: MATERIAL, m3: MATERIAL, unused: MATERIAL },
    made_up_box: null,
    source_comment: "",
    warnings: [],
    window: { low: [0, 0, 0], high: [1, 1, 1], kinds: ["periodic", "periodic", "periodic"] },
    points: [
      ...[0, 1, 2].map((atom) => ({
        key: atomPoint(atom),
        image: { atom, n: [0, 0, 0] as [number, number, number] },
        members: [],
        segments: [{ run: WHOLE, payload: { element: "C", ref: `${atom}` } }],
      })),
      {
        key: `c:${CLUSTER}`,
        image: null,
        members: [atomPoint(1), atomPoint(2)],
        segments: [{ run: WHOLE, payload: { element: "", ref: "" } }],
      },
    ],
    topologies: [
      {
        key: `t:${CLUSTER}`,
        segments: [{ run: WHOLE, payload: { kind: "hull", points: [atomPoint(1), atomPoint(2)], faces: [] } }],
      },
    ],
    atoms: [0, 1, 2].map((atom) => ({
      key: atomPoint(atom),
      segments: [{ run: WHOLE, payload: { point: atomPoint(atom), radius: 0.5, material: "m1" } }],
    })),
    bonds: [
      {
        key: `${atomPoint(0)}|${atomPoint(1)}|0`,
        entity: "0|1|0,0,0|0",
        rule: 0,
        segments: [
          {
            run: { start: 0, end: 1 },
            payload: { points: [atomPoint(0), atomPoint(1)], radius: 0.1, line_style: "solid", material: "m1" },
          },
        ],
      },
    ],
    polyhedra: [],
    clusters: [
      {
        key: CLUSTER,
        entity: CLUSTER,
        rule: 0,
        segments: [
          {
            run: WHOLE,
            payload: {
              members: [atomPoint(1), atomPoint(2)],
              centroid: `c:${CLUSTER}`,
              topology: `t:${CLUSTER}`,
              material: "m2",
            },
          },
        ],
      },
    ],
    arrows: [
      {
        key: `${atomPoint(1)}|0`,
        entity: "1|0",
        segments: [
          {
            run: { start: 0, end: 1 },
            payload: {
              point: atomPoint(1),
              vector: [0, 0, 1],
              mode: "arrow",
              anchor: "tail",
              radius: 0.1,
              material: "m1",
            },
          },
          {
            run: { start: 1, end: 2 },
            payload: {
              point: atomPoint(1),
              vector: [0, 0, 1],
              mode: "arrow",
              anchor: "tip",
              radius: 0.1,
              material: "m3",
            },
          },
        ],
      },
    ],
  };
}

function sample(k: number, alphaEff: number): CommittedSample {
  return { topologyRevision: 0, styleRevision: 0, k, alphaEff };
}

// Rounds every number to five places, so Float32 fractions compare as the hand-worked values.
function rounded(value: unknown): unknown {
  if (typeof value === "number") return Number(value.toFixed(5));
  if (Array.isArray(value)) return value.map(rounded);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rounded(item)]));
  }
  return value;
}

function checked(run: RunScene, fractions: RunFrames, at: CommittedSample): Scene {
  const doc = sampleRun(run, fractions, at);
  expect(validateScene(doc)).toEqual([]);
  return doc;
}

const position = (doc: Scene, key: string): number[] => {
  const point = doc.points.find((p) => p.key === key);
  if (!point) throw new Error(`no point ${key}`);
  return rounded(point.position) as number[];
};

describe("sampleRun", () => {
  it("draws a bond only on the frames its segment covers", () => {
    const run = base();
    const on0 = checked(run, frames([CUBE, CUBE]), sample(0, 0.5));
    const on1 = checked(run, frames([CUBE, CUBE]), sample(1, 0));
    expect(on0.bonds.map((bond) => bond.key)).toEqual(["0@0,0,0|1@0,0,0|0"]);
    expect(on1.bonds).toEqual([]);
  });

  it("takes an arrow's anchor and material from the segment on the sampled frame", () => {
    const run = base();
    const first = checked(run, frames([CUBE, CUBE]), sample(0, 0));
    const second = checked(run, frames([CUBE, CUBE]), sample(1, 0));
    expect(first.arrows[0].anchor).toBe("tail");
    expect(second.arrows[0].anchor).toBe("tip");
    expect(second.arrows[0].material).toBe("m3");
  });

  it("lists only the materials its records use (R13.2)", () => {
    const run = base();
    const first = checked(run, frames([CUBE, CUBE]), sample(0, 0));
    const second = checked(run, frames([CUBE, CUBE]), sample(1, 0));
    expect(Object.keys(first.materials).sort()).toEqual(["m1", "m2"]);
    expect(Object.keys(second.materials).sort()).toEqual(["m1", "m2", "m3"]);
  });

  it("interpolates positions at alpha 0.5", () => {
    const doc = checked(base(), frames([CUBE, CUBE]), sample(0, 0.5));
    // Atom 1 moves from 0.2 to 0.4 of a 10 Å cell: 0.3, i.e. 3 Å on each axis.
    expect(position(doc, "1@0,0,0")).toEqual([3, 3, 3]);
    expect(rounded(doc.points.find((p) => p.key === "1@0,0,0")?.fractional)).toEqual([0.3, 0.3, 0.3]);
    expect(rounded(doc.cell.vectors)).toEqual([
      [10, 0, 0],
      [0, 10, 0],
      [0, 0, 10],
    ]);
  });

  it("samples a stepping interval at alpha 0 whatever alpha was asked", () => {
    const lattices = [IDENTITY, STEP];
    const run = base(lattices);
    const fractions = frames(lattices);
    expect(intervalSteps(IDENTITY, STEP)).toBe(true);
    const at = effectiveSample(0, 0.5, IDENTITY, STEP);
    expect(at.alphaEff).toBe(0);
    const stepped = checked(run, fractions, sample(0, at.alphaEff));
    expect(position(stepped, "1@0,0,0")).toEqual([0.2, 0.2, 0.2]);
    expect(rounded(stepped.cell.vectors)).toEqual([
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ]);
  });

  it("exports the per-frame math the sample is made of: the cell, a point at (k, alpha), the centroid and the box", () => {
    const run = base();
    const fractions = frames([CUBE, CUBE]);
    const at = sample(0, 0.5);
    const doc = checked(run, fractions, at);
    const cell = sampledCell(run, at, fractions);
    expect(rounded(cell.lattice)).toEqual(rounded(CUBE));
    const atom = run.points.find((point) => point.key === "1@0,0,0")?.image;
    if (!atom) throw new Error("no atom point");
    const placed = atomPointPosition(atom, fractions, at, cell);
    expect(rounded(placed)).toEqual(position(doc, "1@0,0,0"));
    expect(rounded(centroid([placed, [6, 6, 6]]))).toEqual([4.5, 4.5, 4.5]);
    expect(sampledBox(run, cell.lattice, [[0.5, 0.5, 0.5]])).toEqual(doc.display_box);
  });

  it("places a computed point at its members' centroid", () => {
    const doc = checked(base(), frames([CUBE, CUBE]), sample(0, 0.5));
    // Atom 1 at 3 Å and atom 2 at 6 Å on each axis.
    expect(position(doc, `c:${CLUSTER}`)).toEqual([4.5, 4.5, 4.5]);
  });

  it("follows the sampled atoms on an uncut open axis and ignores a point with no atom record", () => {
    const window: Window = { low: [0, 0, 0], high: [1, 1, 1], kinds: ["uncut", "periodic", "periodic"] };
    const fractions = [
      [0.2, 0.5, 0.5, 0.8, 0.5, 0.5, 0.95, 0.5, 0.5],
      [0.2, 0.5, 0.5, 0.8, 0.5, 0.5, 0.95, 0.5, 0.5],
    ];
    const run: RunScene = {
      ...base(),
      window,
      atoms: base().atoms.slice(0, 2),
      bonds: [],
      arrows: [],
      clusters: [],
      topologies: [],
      points: base().points.filter((point) => point.key !== `c:${CLUSTER}`),
    };
    const doc = checked(run, frames([CUBE, CUBE], fractions), sample(0, 0));
    // Atoms 0 and 1 span 0.2 to 0.8 on axis a; atom 2's point at 0.95 has no atom record and does not count.
    expect(rounded(doc.display_box)).toEqual({
      origin: [2, 0, 0],
      vectors: [
        [6, 0, 0],
        [0, 10, 0],
        [0, 0, 10],
      ],
    });
  });
});
