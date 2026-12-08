// The hidden center that crosses a face (phase-4 contract §2 and §4.1; change 18 and 8): an Fe whose element is hidden still
// centers its polyhedron. The frames are as an unwrapped reader gives them: the Fe moves from x = 5.6 to 6.2 (across the
// x = 6 face of a 6 A cubic cell) and back to 5.6, with its four O's moving with it. The window is box.a = [-0.25, 1.0].
// On every frame the run draws exactly one Fe polyhedron, centered on the Fe image inside the window, with all four ligands.
// (The old bake drew the center at its unwrapped image, outside the window.)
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
import { compileRun, type RunSource } from "../support/oracle/compile-run";
import { skinSearchOf } from "../support/skin-candidates";

const CELL = 6;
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

// One frame from unwrapped positions in Angstrom: the wrapped fractions and the image flags, as a reader gives them.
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

// The config: the Fe hidden (its spheres go, its polyhedron stays), the window a in [-0.25, 1.0], one Fe-O4 polyhedron. The
// center is not kept centered, so each frame is drawn where the reader put it.
function configOf(): SceneConfig {
  return parseSceneConfig({
    cells: { whole_molecules: false, box: { a: [-0.25, 1.0] } },
    motion: { keep_centered: false },
    elements: { Fe: { visible: false } },
    polyhedra: [
      {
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

// The tetrahedron of O's around an Fe at `center`: four O at 2 A from it (the offsets are 1.15 A along each axis).
function tetrahedron(center: Vec3): Vec3[] {
  const a = 1.15;
  const offsets: Vec3[] = [
    [a, a, a],
    [a, -a, -a],
    [-a, a, -a],
    [-a, -a, a],
  ];
  return offsets.map((offset) => offset.map((x, axis) => center[axis] + x) as Vec3);
}

// The run's frames: the Fe at x = 5.6, 6.2 (crossed the x = 6 face), 5.6, with y = z = 3 on every frame.
const FE_X = [5.6, 6.2, 5.6];
const frames: Frame[] = FE_X.map((x, k) => frameAt(k, [[x, 3, 3], ...tetrahedron([x, 3, 3])]));

const ELEMENTS = ["Fe", "O", "O", "O", "O"];
const RUN: RunOptions = { hysteresis: 0.2, debounce: 0, history: true };
const WINDOW_A: [number, number] = [-0.25, 1.0];

const source: RunSource = {
  config: configOf(),
  structure: structureOf(ELEMENTS, frames[0]),
  labels: {},
  vectors: undefined,
  frames,
  search: bruteSearch(),
};

// The run, once.
const run: RunScene = compileRun(source, RUN);

function sampleAt(k: number): Scene {
  return sampleRun(run, frames, { topologyRevision: 0, styleRevision: 0, k, alphaEff: 0 });
}

// The atom a point's ref names: "5" or "5+1_0_0" name atom 5.
function atomOf(ref: string): string {
  return ref.split("+")[0];
}

describe("the hidden center that crosses a face", () => {
  it("on every frame the run draws exactly one Fe polyhedron", () => {
    for (const k of [0, 1, 2]) {
      expect(sampleAt(k).polyhedra).toHaveLength(1);
    }
  });

  it("the polyhedron's center is the Fe image inside the window, on every frame", () => {
    for (const k of [0, 1, 2]) {
      const doc = sampleAt(k);
      const [poly] = doc.polyhedra;
      const center = doc.points.find((point) => point.key === poly.center);
      expect(center).toBeDefined();
      if (center === undefined) continue;
      expect(atomOf(center.ref)).toBe("0");
      const [a] = center.fractional;
      expect(a).toBeGreaterThanOrEqual(WINDOW_A[0]);
      expect(a).toBeLessThanOrEqual(WINDOW_A[1]);
    }
  });

  it("the center on frame 1 is the image shifted back by one cell: fraction 0.2 / 6", () => {
    const doc = sampleAt(1);
    const [poly] = doc.polyhedra;
    const center = doc.points.find((point) => point.key === poly.center);
    expect(center?.fractional[0]).toBeCloseTo(0.2 / CELL, 6);
  });

  it("every polyhedron on every frame has all four O ligands", () => {
    for (const k of [0, 1, 2]) {
      const doc = sampleAt(k);
      const [poly] = doc.polyhedra;
      expect(poly.ligands).toHaveLength(4);
      const refs = poly.ligands.map((key) => doc.points.find((point) => point.key === key)?.ref ?? "");
      expect(refs.map(atomOf).sort()).toEqual(["1", "2", "3", "4"]);
    }
  });

  it("the hidden Fe draws no atom sphere on any frame", () => {
    for (const k of [0, 1, 2]) {
      const doc = sampleAt(k);
      const elementOf = new Map(doc.points.map((point) => [point.key, point.element] as const));
      expect(doc.atoms.filter((atom) => elementOf.get(atom.point) === "Fe")).toHaveLength(0);
    }
  });

  it("each frame validates (§6.4)", () => {
    for (const k of [0, 1, 2]) {
      expect(validateScene(sampleAt(k))).toEqual([]);
    }
  });
});
