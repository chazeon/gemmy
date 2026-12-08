// Change 15 (data-model-transition §8): pulls are images at unwrapped-basis shifts, deduplicated, over the run (phase-4
// contract §5, "Pulls over the run"). A bond rule with complete = "ends" pulls the far end of a bond whose host is drawn: the
// image (B, n_host + S) on every frame the host and the bond exist and B is not far. Placed and pulled requests for one image
// are one image, and a pulled atom that is far on a frame is not drawn that frame (nor the bond). Run through compileRun and
// sampleRun on hand-built frames in a 10 A cubic cell.
import { describe, expect, it } from "vitest";
import { parseSceneConfig } from "@/build/config/config";
import { type RunOptions } from "@/build/engine/run";
import { type PairSearch } from "@/build/engine/run-candidates";
import { type RunScene } from "@/build/engine/run-types";
import { sampleRun } from "@/build/engine/sample";
import { flatLattice } from "@/core/geom/lattice";
import { type Frame } from "@/core/model/frames";
import { type Scene } from "@/core/model/scene";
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
    // Far atoms are the ones with no neighbor within the cutoff, as the engine's static rule masks them.
    far({ points, lattice, pbc }, cutoff): Int32Array {
      const n = points.length / 3;
      const near = new Set(bruteSearch().pairs({ points, lattice, pbc }, cutoff).i);
      return Int32Array.from(Array.from({ length: n }, (_, atom) => atom).filter((atom) => !near.has(atom)));
    },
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

function structureOf(frame: Frame, count: number): Structure {
  const { fractions } = frame.positions;
  return {
    comment: "synthetic pulls",
    lattice: [
      [CELL, 0, 0],
      [0, CELL, 0],
      [0, 0, CELL],
    ],
    pbc: PERIODIC,
    madeUpCorner: null,
    origin: [0, 0, 0],
    atoms: Array.from({ length: count }, (_, atom) => ({
      element: "H",
      fractional: [fractions[3 * atom], fractions[3 * atom + 1], fractions[3 * atom + 2]],
      styleKey: "H",
    })),
    partial: [],
  };
}

// H-H bonds up to 1.2 A, the far end of a bond pulled (complete ends is the default).
const CONFIG = parseSceneConfig({
  cells: { whole_molecules: false },
  bonds: [{ a: "H", b: "H", match: "elements", min: 0, max: 1.2, complete: "ends" }],
});

// Frames of atoms given by their unwrapped x fractions (y and z fixed in the middle of the cell).
function sourceOf(tracks: number[][]): RunSource {
  const frames = tracks[0].map((_, k) =>
    frameOf(
      k,
      tracks.map((track) => [track[k], 0.5, 0.5] as [number, number, number]),
    ),
  );
  return {
    config: CONFIG,
    structure: structureOf(frames[0], tracks.length),
    labels: {},
    vectors: undefined,
    frames,
    search: bruteSearch(),
  };
}

function sampleAt(run: RunScene, source: RunSource, k: number): Scene {
  return sampleRun(run, source.frames, { topologyRevision: 0, styleRevision: 0, k, alphaEff: 0 });
}

// The image keys (atom@n) drawn for one atom on a sampled frame.
function imagesOf(scene: Scene, atom: number): string[] {
  return scene.atoms.map((record) => record.point).filter((key) => key.startsWith(`${atom}@`));
}

// The bond keys (their two image keys) drawn on a sampled frame.
function bondsOf(scene: Scene): string[] {
  return scene.bonds.map((bond) => bond.key);
}

describe("pulls over the run (change 15)", () => {
  // Atom 0 (host) at 0.95 with an H on its left at 0.90, so it never goes far. Atom 1 (the far end) at 1.05: its placed image
  // is 1@-1 (drawn at 0.05), and the pull is 1@0 (drawn at 1.05, the image that bonds to the host). On frame 3 atom 1 moves to
  // 1.35, 3 A from the host, beyond the cutoff: it is far, so no image of it is drawn and the bond is not drawn.
  // Atom 0 is the host, atom 1 the far end, atom 2 the H on the host's left (its bond keeps the host from going far).
  const HOST_BOND = "0@0,0,0|1@0,0,0|0";
  const FAR_FRAME = 3;
  const tracks = [
    [0.95, 0.95, 0.95, 0.95, 0.95, 0.95],
    [1.05, 1.05, 1.05, 1.35, 1.05, 1.05],
    [0.9, 0.9, 0.9, 0.9, 0.9, 0.9],
  ];

  it("pulls the far end on each frame its host and bond exist, under one image key", () => {
    const source = sourceOf(tracks);
    const run = compileRun(source, RUN);
    for (let k = 0; k < tracks[0].length; k++) {
      if (k === FAR_FRAME) continue;
      const scene = sampleAt(run, source, k);
      expect(imagesOf(scene, 1), `atom 1 images on frame ${k}`).toContain("1@0,0,0");
      expect(bondsOf(scene), `bonds on frame ${k}`).toContain(HOST_BOND);
    }
  });

  it("draws the pulled image at its unwrapped place next to the host (1.05, not 0.05)", () => {
    const source = sourceOf(tracks);
    const run = compileRun(source, RUN);
    const scene = sampleAt(run, source, 0);
    const pulled = scene.points.find((point) => point.key === "1@0,0,0");
    expect(pulled?.fractional[0]).toBeCloseTo(1.05, 6);
  });

  it("does not draw the far end, nor the bond, on the frame it is far", () => {
    const source = sourceOf(tracks);
    const run = compileRun(source, RUN);
    const scene = sampleAt(run, source, FAR_FRAME);
    expect(imagesOf(scene, 1)).toEqual([]);
    expect(bondsOf(scene)).not.toContain(HOST_BOND);
    // The host and its other bond (to atom 2) stay drawn on that frame.
    expect(imagesOf(scene, 0)).toEqual(["0@0,0,0"]);
    expect(bondsOf(scene)).toContain("0@0,0,0|2@0,0,0|0");
  });

  it("gives placed and pulled requests for one image one image (no duplicate atom)", () => {
    // Both atoms in the window at 0.5 and 0.55: atom 1's placed image is 1@0, the pull (1, n_host + S) is 1@0 too.
    const source = sourceOf([
      [0.5, 0.5, 0.5, 0.5],
      [0.55, 0.55, 0.55, 0.55],
    ]);
    const run = compileRun(source, RUN);
    expect(run.atoms.filter((atom) => atom.key.startsWith("1@"))).toHaveLength(1);
    for (let k = 0; k < 4; k++) {
      const scene = sampleAt(run, source, k);
      expect(imagesOf(scene, 1), `atom 1 images on frame ${k}`).toEqual(["1@0,0,0"]);
      expect(bondsOf(scene), `bonds on frame ${k}`).toEqual(["0@0,0,0|1@0,0,0|0"]);
    }
  });
});
