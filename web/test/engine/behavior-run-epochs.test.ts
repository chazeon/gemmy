// Transition change 21 (phase-4 contract §5 "Epochs and hulls", R15, R16.1): an epoch is a span of frames with one ligand set.
// A ligand set that recurs after a gap reuses the same epoch key. Under topology_adaptive a new hull
// occurrence (a new key) starts when the faces of the convex hull change; topology_locked uses a block anchor.
// Hand-built frames in a 10 A cubic cell with the brute-force neighbor search injected. A polyhedron key is
// "<center image>|<rule>|<relative ligand images>|<oriented faces>".
import { describe, expect, it } from "vitest";
import { parseSceneConfig, type SceneConfig } from "@/build/config/config";
import { type RunOptions } from "@/build/engine/run";
import { type PairSearch } from "@/build/engine/run-candidates";
import { type RunScene } from "@/build/engine/run-types";
import { sampleRun } from "@/build/engine/sample";
import { flatLattice } from "@/core/geom/lattice";
import { type Frame } from "@/core/model/frames";
import { type Vec3 } from "@/core/model/ids";
import { type Scene, validateScene } from "@/core/model/scene";
import { type NeighborPairs, type Structure } from "@/read/structure/structure";
import { openIntervalStream } from "../support/interval-diagnostics";
import { compileRun, type RunSource } from "../support/oracle/compile-run";
import { RunStore } from "../support/run-store";
import { skinSearchOf } from "../support/skin-candidates";

const CELL = 10;
const PERIODIC: [boolean, boolean, boolean] = [true, true, true];
const LATTICE_ROWS = [
  [CELL, 0, 0],
  [0, CELL, 0],
  [0, 0, CELL],
] as const;

// Every pair within the cutoff, both orders, self pairs in both signs (the engine keeps each once).
function bruteSearch(): PairSearch {
  return {
    skin: skinSearchOf,
    pairs({ points, lattice }, cutoff): NeighborPairs {
      const n = points.length / 3;
      const i: number[] = [];
      const j: number[] = [];
      const S: number[] = [];
      const d: number[] = [];
      for (let a = 0; a < n; a++) {
        for (let b = 0; b < n; b++) {
          for (const sx of [-1, 0, 1]) {
            for (const sy of [-1, 0, 1]) {
              for (const sz of [-1, 0, 1]) {
                if (a === b && sx === 0 && sy === 0 && sz === 0) continue;
                const shift = [sx, sy, sz];
                const v = [0, 1, 2].map(
                  (axis) =>
                    points[3 * b + axis] -
                    points[3 * a + axis] +
                    shift.reduce((sum, step, row) => sum + step * lattice[3 * row + axis], 0),
                );
                const dist = Math.hypot(v[0], v[1], v[2]);
                if (dist >= cutoff) continue;
                i.push(a);
                j.push(b);
                S.push(sx, sy, sz);
                d.push(dist);
              }
            }
          }
        }
      }
      return { i: Int32Array.from(i), j: Int32Array.from(j), S: Int32Array.from(S), d: Float64Array.from(d) };
    },
    far: () => new Int32Array(0),
  };
}

// One frame from unwrapped positions in Angstrom: the wrapped fractions and the image flags.
function frameAt(index: number, positions: Vec3[]): Frame {
  const fractions = new Float32Array(3 * positions.length);
  const imageFlags = new Int32Array(3 * positions.length);
  positions.forEach((position, atom) => {
    for (let axis = 0; axis < 3; axis++) {
      const fraction = position[axis] / CELL;
      const flag = Math.floor(fraction);
      fractions[3 * atom + axis] = fraction - flag;
      imageFlags[3 * atom + axis] = flag;
    }
  });
  return {
    index,
    cell: { lattice: flatLattice(LATTICE_ROWS), origin: new Float64Array(3) },
    rawPbc: PERIODIC,
    timestep: null,
    positions: { fractions, imageFlags },
  };
}

// The structure: frame 1 as read (its wrapped fractions and element of each atom).
function structureOf(elements: string[], first: Frame): Structure {
  const { fractions } = first.positions;
  return {
    comment: "synthetic run",
    lattice: [
      [CELL, 0, 0],
      [0, CELL, 0],
      [0, 0, CELL],
    ],
    pbc: PERIODIC,
    madeUpCorner: null,
    origin: [0, 0, 0],
    atoms: elements.map((element, atom) => ({
      element,
      fractional: [fractions[3 * atom], fractions[3 * atom + 1], fractions[3 * atom + 2]],
      styleKey: element,
    })),
    partial: [],
  };
}

function sourceOf(config: SceneConfig, elements: string[], frames: Frame[]): RunSource {
  return {
    config,
    structure: structureOf(elements, frames[0]),
    labels: {},
    vectors: undefined,
    frames,
    search: bruteSearch(),
  };
}

// Hysteresis and debounce as the run is read: no debounce, so every frame's own geometry decides.
const RUN: RunOptions = { hysteresis: 0.2, debounce: 0, history: true };

// The sample of frame k of a run.
function sampleAt(run: RunScene, source: RunSource, k: number): Scene {
  return sampleRun(run, source.frames, { topologyRevision: 0, styleRevision: 0, k, alphaEff: 0 });
}

// The polyhedron key of a document's only polyhedron, split into its parts: center image, rule, epoch and hull.
function keyParts(doc: Scene): { center: string; rule: string; epoch: string; hull: string; entity: string } {
  expect(doc.polyhedra).toHaveLength(1);
  const [poly] = doc.polyhedra;
  const [center, rule, epoch, hull] = poly.key.split("|");
  return { center, rule, epoch, hull, entity: poly.entity };
}

// The polyhedron rule: Fe with O ligands at 1.8 to 2.4 A, four to six of them. The ligand set is what changes the epoch.
function polyhedronConfig(mode: "topology_locked" | "topology_adaptive"): SceneConfig {
  return parseSceneConfig({
    cells: { whole_molecules: false },
    motion: { keep_centered: false },
    polyhedra: [
      {
        center: "Fe",
        ligands: ["O"],
        min: 1.8,
        max: 2.4,
        min_coordination: 4,
        max_coordination: 6,
        topology_mode: mode,
        material: "polyhedron",
      },
    ],
  });
}

// ---- Change 21a: a ligand set that recurs after a gap reuses the same record ----

// Fe at (5, 5, 5) with a tetrahedron of four O at 2 A on frames 0, 1, 4 and 5. On frames 2 and 3 every O is pushed to 4 A:
// no ligands, a gap, and the same tetrahedron returns on frame 4 in a second segment of its record.
describe("change 21: a ligand set that recurs after a gap reuses the same record", () => {
  const TETRA: Vec3[] = [
    [1.15, 1.15, 1.15],
    [1.15, -1.15, -1.15],
    [-1.15, 1.15, -1.15],
    [-1.15, -1.15, 1.15],
  ];
  const FE: Vec3 = [5, 5, 5];
  const gapFrames = (): Frame[] =>
    [0, 1, 2, 3, 4, 5].map((k) => {
      const scale = k === 2 || k === 3 ? 2 : 1;
      return frameAt(k, [FE, ...TETRA.map((offset) => offset.map((x, axis) => FE[axis] + scale * x) as Vec3)]);
    });
  const ELEMENTS = ["Fe", "O", "O", "O", "O"];

  it("frames 0-1 and 4-5 draw one polyhedron each, none on the gap frames 2-3", () => {
    const frames = gapFrames();
    const source = sourceOf(polyhedronConfig("topology_locked"), ELEMENTS, frames);
    const run = compileRun(source, RUN);
    for (const k of [2, 3]) expect(sampleAt(run, source, k).polyhedra).toHaveLength(0);
    for (const k of [0, 1, 4, 5]) expect(sampleAt(run, source, k).polyhedra).toHaveLength(1);
  });

  it("the recurrence has the same epoch and hull key, with a second segment", () => {
    const frames = gapFrames();
    const source = sourceOf(polyhedronConfig("topology_locked"), ELEMENTS, frames);
    const run = compileRun(source, RUN);
    const first = keyParts(sampleAt(run, source, 0));
    const again = keyParts(sampleAt(run, source, 4));
    expect(first.epoch).toBe("1@0,0,0;2@0,0,0;3@0,0,0;4@0,0,0");
    expect(again).toEqual(first);
    expect(run.polyhedra).toHaveLength(1);
    expect(run.polyhedra[0].segments.map(({ run }) => run)).toEqual([
      { start: 0, end: 2 },
      { start: 4, end: 6 },
    ]);
    const { stream, header, delta } = openIntervalStream(source, frames[0], RUN);
    const store = new RunStore(header);
    store.apply(delta);
    store.apply(stream.push(frames.slice(1)));
    store.apply(stream.finish());
    const [record] = store.view().polyhedra;
    expect({
      ...record,
      segments: record.segments.map(({ run: span, payload }) => ({
        run: { ...span, end: span.end ?? frames.length },
        payload,
      })),
    }).toEqual(run.polyhedra[0]);
  });

  it("each frame validates", () => {
    const frames = gapFrames();
    const source = sourceOf(polyhedronConfig("topology_locked"), ELEMENTS, frames);
    const run = compileRun(source, RUN);
    frames.forEach((_, k) => {
      expect(validateScene(sampleAt(run, source, k))).toEqual([]);
    });
  });
});

// ---- Change 21b: both modes start a new occurrence when their winning faces change ----

// Five ligands at 2 A from Fe on every frame, so one epoch throughout. The ligands form a trigonal bipyramid (B) or a square
// pyramid (S): the same five atoms, different positions, so the convex hull's faces differ. Pattern B, B, S, S, B.
describe("change 21 and R55: adaptive hulls follow the frame, locked hulls use block anchors", () => {
  const ELEMENTS = ["Fe", "O", "O", "O", "O", "O"];
  const FE: Vec3 = [5, 5, 5];
  const BIPYRAMID: Vec3[] = [
    [0, 0, 2],
    [0, 0, -2],
    [2, 0, 0],
    [-1, 1.732, 0],
    [-1, -1.732, 0],
  ];
  const SQUARE_PYRAMID: Vec3[] = [
    [0, 0, 2],
    [2, 0, 0],
    [0, 2, 0],
    [-2, 0, 0],
    [0, -2, 0],
  ];
  const PATTERN = ["B", "B", "S", "S", "B"] as const;
  const frames = (): Frame[] =>
    PATTERN.map((shape, k) => {
      const ligands = shape === "B" ? BIPYRAMID : SQUARE_PYRAMID;
      return frameAt(k, [FE, ...ligands.map((offset) => offset.map((x, axis) => FE[axis] + x) as Vec3)]);
    });

  const lockedSource = (): RunSource => {
    const config = polyhedronConfig("topology_locked");
    return sourceOf({ ...config, motion: { ...config.motion, window: 2 } }, ELEMENTS, frames());
  };

  it("locked: changes faces on the next block's anchor", () => {
    const source = lockedSource();
    const run = compileRun(source, RUN);
    const docs = PATTERN.map((_, k) => sampleAt(run, source, k));
    const hulls = docs.map((doc) => keyParts(doc).hull);
    expect(hulls[0]).not.toBe(hulls[2]);
    expect(hulls).toEqual([hulls[0], hulls[0], hulls[2], hulls[2], hulls[0]]);
    const faces = docs.map((doc) => JSON.stringify(doc.topologies.map((topology) => topology.faces)));
    expect(faces).toEqual([faces[0], faces[0], faces[2], faces[2], faces[0]]);
    expect(faces[3]).not.toEqual(faces[0]);
  });

  it("the published stream gives the same block-anchored keys and faces across batches", () => {
    const source = lockedSource();
    const oracle = compileRun(source, RUN);
    const { stream, header, delta } = openIntervalStream(source, source.frames[0], RUN);
    const store = new RunStore(header);
    store.apply(delta);
    for (const frame of source.frames.slice(1)) store.apply(stream.push([frame]));
    store.apply(stream.finish());
    for (const k of source.frames.keys()) {
      const found = sampleAt(store.view(), source, k);
      const expected = sampleAt(oracle, source, k);
      expect(found.polyhedra).toEqual(expected.polyhedra);
      expect(found.topologies).toEqual(expected.topologies);
    }
  });

  it("adaptive: a new hull occurrence (a new key) starts when the faces change, and recurs as its own", () => {
    const source = sourceOf(polyhedronConfig("topology_adaptive"), ELEMENTS, frames());
    const run = compileRun(source, RUN);
    const hulls = PATTERN.map((_, k) => keyParts(sampleAt(run, source, k)).hull);
    expect(hulls[0]).not.toBe(hulls[2]);
    expect(hulls).toEqual([hulls[0], hulls[0], hulls[2], hulls[2], hulls[0]]);
  });

  it("adaptive: the epoch stays the same while the hull occurrence changes", () => {
    const source = sourceOf(polyhedronConfig("topology_adaptive"), ELEMENTS, frames());
    const run = compileRun(source, RUN);
    const epochs = PATTERN.map((_, k) => keyParts(sampleAt(run, source, k)).epoch);
    expect(new Set(epochs)).toEqual(new Set(["1@0,0,0;2@0,0,0;3@0,0,0;4@0,0,0;5@0,0,0"]));
  });

  it("adaptive: each frame validates", () => {
    const source = sourceOf(polyhedronConfig("topology_adaptive"), ELEMENTS, frames());
    const run = compileRun(source, RUN);
    PATTERN.forEach((_, k) => {
      expect(validateScene(sampleAt(run, source, k))).toEqual([]);
    });
  });
});
