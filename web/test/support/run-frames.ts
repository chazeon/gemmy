// Test-only (engine runs): hand-built frames in a 10 A cubic cell, the brute-force neighbor search, a structure of the first
// frame, and the run source and sample helpers the run's tests share. Copied from web/test/engine/run.test.ts.
import { type SceneConfig } from "@/build/config/config";
import { type PairSearch } from "@/build/engine/run-candidates";
import { type RunScene } from "@/build/engine/run-types";
import { sampleRun } from "@/build/engine/sample";
import { flatLattice } from "@/core/geom/lattice";
import { type Frame } from "@/core/model/frames";
import { type Scene } from "@/core/model/scene";
import { type NeighborPairs, type Structure } from "@/read/structure/structure";
import { type RunSource } from "./oracle/compile-run";
import { skinSearchOf } from "./skin-candidates";

export const CELL = 10;
export const PERIODIC: [boolean, boolean, boolean] = [true, true, true];
export const LATTICE_ROWS = [
  [CELL, 0, 0],
  [0, CELL, 0],
  [0, 0, CELL],
] as const;

// Every pair within the cutoff, both orders, self pairs in both signs (the engine keeps each once).
export function bruteSearch(): PairSearch {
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
    // No atom is far: each has a neighbor within the cutoff in every frame of these cases.
    far: () => new Int32Array(0),
  };
}

// One frame's wrapped fractions and image flags from unwrapped positions (fractions of the cell, any value).
export function frameOf(index: number, positions: [number, number, number][]): Frame {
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

// The structure of frame 1 as read: its wrapped fractions and the element of each atom.
export function structureOf(frame: Frame, elements: readonly string[]): Structure {
  const { fractions } = frame.positions;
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

// A run source over the frames at the given unwrapped positions, the structure read from frame 1.
export function runSourceOf(
  config: SceneConfig,
  elements: readonly string[],
  positions: [number, number, number][][],
  search: PairSearch = bruteSearch(),
): RunSource {
  const frames = positions.map((atoms, k) => frameOf(k, atoms));
  return {
    config,
    structure: structureOf(frames[0], elements),
    labels: {},
    vectors: undefined,
    frames,
    search,
  };
}

// The run's sample at frame k (the committed sample of a frame, not interpolated).
export function sampleAt(run: RunScene, frames: readonly Frame[], k: number): Scene {
  return sampleRun(run, frames, { topologyRevision: 0, styleRevision: 0, k, alphaEff: 0 });
}
