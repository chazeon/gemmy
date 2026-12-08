// Change 14 (data-model-transition §8): every shift is measured on unwrapped positions (phase-4 contract §5, "Candidates": shifts
// are S + floor_i - floor_j on the unwrapped basis). A bond whose end wraps across a periodic face keeps its identity: the
// instance key is the same on every frame. The run is compiled with compileRun and each frame read with sampleRun, on
// hand-built frames in a 10 A cubic cell.
import { describe, expect, it } from "vitest";
import { parseSceneConfig } from "@/build/config/config";
import { type RunOptions } from "@/build/engine/run";
import { type PairSearch } from "@/build/engine/run-candidates";
import { sampleRun } from "@/build/engine/sample";
import { flatLattice } from "@/core/geom/lattice";
import { type Frame } from "@/core/model/frames";
import { type NeighborPairs, type Structure } from "@/read/structure/structure";
import { compileRun, type RunSource } from "../support/oracle/compile-run";
import { skinSearchOf } from "../support/skin-candidates";

const CELL = 10;
const PERIODIC: [boolean, boolean, boolean] = [true, true, true];
const LATTICE_ROWS = [
  [CELL, 0, 0],
  [0, CELL, 0],
  [0, 0, CELL],
] as const;
const RUN: RunOptions = { hysteresis: 0.2, debounce: 2, history: true };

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

// One frame from unwrapped fractions: the wrapped fraction and the image flag of each coordinate.
function frameOf(index: number, positions: [number, number, number][]): Frame {
  const fractions = new Float32Array(3 * positions.length);
  const imageFlags = new Int32Array(3 * positions.length);
  positions.forEach((position, atom) => {
    for (let axis = 0; axis < 3; axis++) {
      const flag = Math.floor(position[axis]);
      fractions[3 * atom + axis] = position[axis] - flag;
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

function structureOf(frame: Frame): Structure {
  const { fractions } = frame.positions;
  return {
    comment: "synthetic wrapped bond",
    lattice: [
      [CELL, 0, 0],
      [0, CELL, 0],
      [0, 0, CELL],
    ],
    pbc: PERIODIC,
    madeUpCorner: null,
    origin: [0, 0, 0],
    atoms: [0, 1].map((atom) => ({
      element: "H",
      fractional: [fractions[3 * atom], fractions[3 * atom + 1], fractions[3 * atom + 2]],
      styleKey: "H",
    })),
    partial: [],
  };
}

// H1 sits still at 0.96; H2 moves from 0.99 to 1.01 across the x = 1 face, so the bond (0.3 A to 0.5 A) wraps at its H2 end.
// Both atoms stay inside the band of the face, so the only thing that could change the bond's key is the wrap itself.
const H2_TRACK = [0.99, 0.995, 1.001, 1.005, 1.01];
const N = H2_TRACK.length;
const BOND_KEY = "0@0,0,0|1@0,0,0|0";

function sourceOf(): RunSource {
  const config = parseSceneConfig({
    cells: { whole_molecules: false },
    bonds: [{ a: "H", b: "H", match: "elements", min: 0, max: 0.9 }],
  });
  const frames = H2_TRACK.map((x2, k) =>
    frameOf(k, [
      [0.96, 0.5, 0.5],
      [x2, 0.5, 0.5],
    ]),
  );
  return {
    config,
    structure: structureOf(frames[0]),
    labels: {},
    vectors: undefined,
    frames,
    search: bruteSearch(),
  };
}

describe("a bond keeps its identity across a periodic wrap (change 14)", () => {
  it("wraps the H2 end between the first and the last frame (the precondition)", () => {
    const { frames } = sourceOf();
    expect(frames.map((frame) => frame.positions.imageFlags[3])).toEqual([0, 0, 1, 1, 1]);
  });

  it("has one record under the unwrapped key whose one segment covers every frame", () => {
    const source = sourceOf();
    const run = compileRun(source, RUN);
    const record = run.bonds.find((bond) => bond.key === BOND_KEY);
    expect(record?.segments.map((segment) => segment.run)).toEqual([
      { start: 0, end: N, firstLength: expect.closeTo(0.3, 5) },
    ]);
  });

  it("draws the bond under the same key on every frame, across the wrap", () => {
    // Once H2 is inside the window near the face, its image shifted by -1 starts too, and that gives a separate copy of the
    // bond; the bond under BOND_KEY is drawn on every frame, copy or not.
    const source = sourceOf();
    const run = compileRun(source, RUN);
    for (let k = 0; k < N; k++) {
      const scene = sampleRun(run, source.frames, { topologyRevision: 0, styleRevision: 0, k, alphaEff: 0 });
      expect(
        scene.bonds.map((bond) => bond.key),
        `bond keys on frame ${k}`,
      ).toContain(BOND_KEY);
    }
  });

  it("draws H2 on its unwrapped position after the wrap (1.005, not 0.005)", () => {
    const source = sourceOf();
    const run = compileRun(source, RUN);
    const scene = sampleRun(run, source.frames, { topologyRevision: 0, styleRevision: 0, k: 3, alphaEff: 0 });
    const h2 = scene.points.find((point) => point.key === "1@0,0,0");
    expect(h2?.fractional[0]).toBeCloseTo(1.005, 9);
  });
});
