// Test-only: a run whose O ligands are drawn only as ligands of a polyhedron around a hidden Fe (the parked case of the 4c map, §3.3). The cell
// is 6 A and not periodic, the window is a in [0, 1], and the Fe is not drawn. The Fe walks from x = 5.4 to x = 7.2 and back to 5.4: the four O
// sit 1.5 A beyond it along x and 1 A off it along y and z, so at x = 5.4 they all sit at 6.9, outside the window. On the frame the Fe
// is outside the window (x = 7.2) its polyhedron is not drawn, and the O's that only that polyhedron held go with it.
import { parseSceneConfig } from "@/build/config/config";
import { type PairSearch } from "@/build/engine/run-candidates";
import { type RunScene } from "@/build/engine/run-types";
import { sampleRun } from "@/build/engine/sample";
import { flatLattice } from "@/core/geom/lattice";
import { type Frame } from "@/core/model/frames";
import { type Vec3 } from "@/core/model/ids";
import { type Scene } from "@/core/model/scene";
import { type NeighborPairs, type Structure } from "@/read/structure/structure";
import { compileRun, type RunSource } from "./oracle/compile-run";
import { skinSearchOf } from "./skin-candidates";

const CELL = 6;
// This fixture uses one absent frame for the settled oracle. The browser fixture keeps a seven-frame gap through its retune.
const FE_X = [5.4, 7.2, 5.4];
const ELEMENTS = ["Fe", "O", "O", "O", "O"];

// Every pair within the cutoff (no periodic images: the cell is not periodic).
function bruteSearch(): PairSearch {
  return {
    skin: skinSearchOf,
    pairs({ points }, cutoff): NeighborPairs {
      const n = points.length / 3;
      const i: number[] = [];
      const j: number[] = [];
      const d: number[] = [];
      for (let a = 0; a < n; a++) {
        for (let b = 0; b < n; b++) {
          if (a === b) continue;
          const dist = Math.hypot(...[0, 1, 2].map((axis) => points[3 * b + axis] - points[3 * a + axis]));
          if (dist >= cutoff) continue;
          i.push(a);
          j.push(b);
          d.push(dist);
        }
      }
      return {
        i: Int32Array.from(i),
        j: Int32Array.from(j),
        S: new Int32Array(3 * i.length),
        d: Float64Array.from(d),
      };
    },
    far: () => new Int32Array(0),
  };
}

function frameAt(index: number, positions: Vec3[]): Frame {
  const fractions = Float32Array.from(positions.flatMap((position) => position.map((x) => x / CELL)));
  return {
    index,
    cell: {
      lattice: flatLattice([
        [CELL, 0, 0],
        [0, CELL, 0],
        [0, 0, CELL],
      ]),
      origin: new Float64Array(3),
    },
    rawPbc: [false, false, false],
    timestep: null,
    positions: { fractions, imageFlags: new Int32Array(fractions.length) },
  };
}

// Four O at (1.5, +-1, +-1) from the center: 2.06 A away, all on the high-x side of it.
function pyramid([x, y, z]: Vec3): Vec3[] {
  return [
    [x + 1.5, y + 1, z + 1],
    [x + 1.5, y + 1, z - 1],
    [x + 1.5, y - 1, z + 1],
    [x + 1.5, y - 1, z - 1],
  ];
}

const frames = FE_X.map((x, k) => frameAt(k, [[x, 3, 3], ...pyramid([x, 3, 3])]));

function structureOf(first: Frame): Structure {
  const { fractions } = first.positions;
  return {
    comment: "synthetic run",
    lattice: [
      [CELL, 0, 0],
      [0, CELL, 0],
      [0, 0, CELL],
    ],
    pbc: [false, false, false],
    madeUpCorner: null,
    origin: [0, 0, 0],
    atoms: ELEMENTS.map((element, atom) => ({
      element,
      fractional: [fractions[3 * atom], fractions[3 * atom + 1], fractions[3 * atom + 2]],
      styleKey: element,
    })),
    partial: [],
  };
}

const source: RunSource = {
  config: parseSceneConfig({
    cell: { periodic: [false, false, false], box: { a: [0, 1] } },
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
  }),
  structure: structureOf(frames[0]),
  labels: {},
  vectors: undefined,
  frames,
  search: bruteSearch(),
};

const run: RunScene = compileRun(source, { hysteresis: 0.2, debounce: 0, history: true });

// The document of frame k.
export function hiddenCenterAt(k: number): Scene {
  return sampleRun(run, frames, { topologyRevision: 0, styleRevision: 0, k, alphaEff: 0 });
}

export const HIDDEN_CENTER_FRAMES = FE_X.length;
