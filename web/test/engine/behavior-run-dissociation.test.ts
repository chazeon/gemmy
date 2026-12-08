// Change 11 (data-model-transition §8): dissociation follows connectivity. A molecule whose bond breaks for longer than the
// debounce splits into fragments, and each fragment is placed by its own center (phase-4 contract §3, "Dissociation"). The
// run is compiled with compileRun and each frame is read with sampleRun, on hand-built frames in a 10 A cubic cell.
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

function structureOf(frame: Frame, elements: string[]): Structure {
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

// The drawn atoms of a sampled frame: each atom record's atom index, its point's x fraction and Cartesian position.
function drawnAtoms(scene: Scene): { atom: number; x: number; position: number[] }[] {
  return scene.atoms.map((record) => {
    const point = scene.points.find((candidate) => candidate.key === record.point);
    if (!point) throw new Error(`no point for ${record.key}`);
    return { atom: Number(record.key.split("@")[0]), x: point.fractional[0], position: point.position };
  });
}

// The H2 molecule: its two atoms are bonded (0.4 A) on every frame but 2 to 6, where they are 1.2 A apart (beyond the 1.08 A
// hold bound). The molecule's center drifts along x from 0.93 across the x = 1 face.
const BROKEN = [2, 3, 4, 5, 6];
const FRAMES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
function positionsAt(k: number): [number, number, number][] {
  const center = 0.93 + 0.02 * k;
  const half = BROKEN.includes(k) ? 0.06 : 0.02;
  return [
    [center - half, 0.5, 0.5],
    [center + half, 0.5, 0.5],
  ];
}

function sourceOf(): RunSource {
  const config = parseSceneConfig({
    cells: { whole_molecules: true },
    bonds: [{ a: "H", b: "H", match: "elements", min: 0, max: 0.9 }],
  });
  const frames = FRAMES.map((k) => frameOf(k, positionsAt(k)));
  return {
    config,
    structure: structureOf(frames[0], ["H", "H"]),
    labels: {},
    vectors: undefined,
    frames,
    search: bruteSearch(),
  };
}

function sampleAt(run: RunScene, source: RunSource, k: number): Scene {
  return sampleRun(run, source.frames, { topologyRevision: 0, styleRevision: 0, k, alphaEff: 0 });
}

describe("dissociation follows connectivity (change 11)", () => {
  it("draws the bond on the bonded frames only, the break lasting longer than the debounce", () => {
    const source = sourceOf();
    const run = compileRun(source, RUN);
    // The bond is one record per image of the molecule: it is keyed again when the whole molecule folds (frames 7 to 9).
    for (const k of FRAMES) {
      const scene = sampleAt(run, source, k);
      expect(scene.bonds.length, `bonds on frame ${k}`).toBe(BROKEN.includes(k) ? 0 : 1);
    }
  });

  it("places each fragment by its own center on the broken frames: each atom in the window", () => {
    const source = sourceOf();
    const run = compileRun(source, RUN);
    for (const k of BROKEN) {
      const atoms = drawnAtoms(sampleAt(run, source, k));
      expect(atoms.map((atom) => atom.atom).sort(), `atoms on frame ${k}`).toEqual([0, 1]);
      for (const atom of atoms) {
        expect(atom.x, `atom ${atom.atom} x on frame ${k}`).toBeGreaterThanOrEqual(-1e-9);
        expect(atom.x, `atom ${atom.atom} x on frame ${k}`).toBeLessThanOrEqual(1 + 1e-9);
      }
    }
  });

  it("keeps the molecule whole, 0.4 A apart, on the bonded frames", () => {
    const source = sourceOf();
    const run = compileRun(source, RUN);
    for (const k of FRAMES.filter((frame) => !BROKEN.includes(frame))) {
      const [a, b] = drawnAtoms(sampleAt(run, source, k));
      const separation = Math.hypot(...[0, 1, 2].map((axis) => a.position[axis] - b.position[axis]));
      expect(separation, `H-H on frame ${k}`).toBeCloseTo(0.4, 6);
    }
  });

  it("draws the fragment that drifts across the face on its own image on frame 5", () => {
    // Frame 5: the center is at 1.03; A sits at 0.97 (in the window) and B at 1.09 folds to 0.09 on its own center.
    const source = sourceOf();
    const run = compileRun(source, RUN);
    const [a, b] = drawnAtoms(sampleAt(run, source, 5));
    expect(a.x).toBeCloseTo(0.97, 6);
    expect(b.x).toBeCloseTo(0.09, 6);
  });
});
