// Change 13 (data-model-transition §8): edge flicker is damped by a spatial band and debounce (phase-4 contract §2, "Start and
// hold" and "Debounce of images"). The band is b = max(eps, λ / ℓ) per axis with λ = max(h · d, 0.5 A) (R53): with h = 0.2 and
// the bond rule's d = 0.9 A, λ = 0.5 A, so in a 10 A cell b = 0.05. Excursions are measured against that: 0.05 fraction is
// 0.5 A. An atom placed alone is run through compileRun and sampleRun on hand-built frames in a 10 A cubic cell.
import { describe, expect, it } from "vitest";
import { parseSceneConfig } from "@/build/config/config";
import { type RunOptions } from "@/build/engine/run";
import { type PairSearch } from "@/build/engine/run-candidates";
import { type RunScene } from "@/build/engine/run-types";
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

// One oxygen atom, placed alone; the H-H bond rule (max 0.9 A) gives the band its distance d.
function structureOf(frame: Frame): Structure {
  const { fractions } = frame.positions;
  return {
    comment: "synthetic edge band",
    lattice: [
      [CELL, 0, 0],
      [0, CELL, 0],
      [0, 0, CELL],
    ],
    pbc: PERIODIC,
    madeUpCorner: null,
    origin: [0, 0, 0],
    atoms: [{ element: "O", fractional: [fractions[0], fractions[1], fractions[2]], styleKey: "O" }],
    partial: [],
  };
}

const CONFIG = parseSceneConfig({
  cells: { whole_molecules: false },
  bonds: [{ a: "H", b: "H", match: "elements", min: 0, max: 0.9 }],
});

// The atom's x fraction on each frame (y and z fixed in the middle of the cell).
function sourceOf(xs: number[]): RunSource {
  const frames = xs.map((x, k) => frameOf(k, [[x, 0.5, 0.5]]));
  return {
    config: CONFIG,
    structure: structureOf(frames[0]),
    labels: {},
    vectors: undefined,
    frames,
    search: bruteSearch(),
  };
}

// The image keys (atom@n) drawn on frame k.
function drawnKeys(run: RunScene, source: RunSource, k: number): string[] {
  const scene = sampleRun(run, source.frames, { topologyRevision: 0, styleRevision: 0, k, alphaEff: 0 });
  return scene.atoms.map((record) => record.point);
}

// The frame runs of one atom image (its point key, atom@n), or none when the run never draws it.
function runsOf(run: RunScene, key: string): [number, number][] {
  const record = run.points.find((point) => point.key === key);
  if (!record) return [];
  return record.segments.map((segment) => [segment.run.start, segment.run.end as number]);
}

const JITTER = [0.999, 1.001, 0.999, 1.001, 0.999, 1.001, 0.999, 1.001];
const N = JITTER.length;
const HELD = "0@0,0,0";
const SHIFTED = "0@-1,0,0";

describe("edge flicker is damped by the band (change 13)", () => {
  it("keeps the image on the face on every frame with h > 0 (no flicker)", () => {
    const source = sourceOf(JITTER);
    const run = compileRun(source, { hysteresis: 0.2, debounce: 0, history: true } satisfies RunOptions);
    expect(runsOf(run, HELD)).toEqual([[0, N]]);
    for (let k = 0; k < N; k++) expect(drawnKeys(run, source, k)).toContain(HELD);
  });

  it("flickers with h = 0 and m = 0: the image on the face is drawn on alternate frames only", () => {
    const source = sourceOf(JITTER);
    const run = compileRun(source, { hysteresis: 0, debounce: 0, history: true });
    expect(runsOf(run, HELD)).toEqual([
      [0, 1],
      [2, 3],
      [4, 5],
      [6, 7],
    ]);
    // The shifted image takes the other frames: the atom is drawn once per frame, on alternate images.
    expect(runsOf(run, SHIFTED)).toEqual([
      [1, 2],
      [3, 4],
      [5, 6],
      [7, 8],
    ]);
    for (let k = 0; k < N; k++) expect(drawnKeys(run, source, k)).toHaveLength(1);
  });

  it("removes a one-frame excursion inside the band when another image covers that frame (m = 2)", () => {
    // Frame 3 sits at 1.002, inside the 0.05 band: the shifted image starts there (a one-frame run), and the held image,
    // which holds only inside the band, covers it. Frame 4 at 0.94 is 0.06 beyond the band, so the shifted image's hold
    // ends there and its run is one frame long.
    const source = sourceOf([0.999, 0.999, 0.999, 1.002, 0.94, 0.999]);
    const run = compileRun(source, { hysteresis: 0.2, debounce: 2, history: true });
    expect(runsOf(run, SHIFTED)).toEqual([]);
    expect(runsOf(run, HELD)).toEqual([[0, 6]]);
    expect(drawnKeys(run, source, 3)).toEqual([HELD]);
  });

  it("keeps the same one-frame excursion when m = 0 (nothing covers it to remove it)", () => {
    const source = sourceOf([0.999, 0.999, 0.999, 1.002, 0.94, 0.999]);
    const run = compileRun(source, { hysteresis: 0.2, debounce: 0, history: true });
    expect(runsOf(run, SHIFTED)).toEqual([[3, 4]]);
  });

  it("keeps a one-frame excursion beyond the band when no other image covers the frame (m = 2)", () => {
    // Frame 3 sits at 1.08, beyond the band (0.05, from λ = 0.5 A): the held image is off, so the shifted image's one-frame
    // run is kept. Frame 4 at -0.2 keeps the held image off for two frames, so the R53 gap fill (a gap shorter than m) does
    // not bridge it back over frame 3; frame 4 is also beyond the band for the shifted image's hold.
    const source = sourceOf([0.999, 0.999, 0.999, 1.08, -0.2, 0.999]);
    const run = compileRun(source, { hysteresis: 0.2, debounce: 2, history: true });
    expect(runsOf(run, SHIFTED)).toEqual([[3, 4]]);
    expect(drawnKeys(run, source, 3)).toContain(SHIFTED);
  });
});
