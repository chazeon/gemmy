import { skinSearchOf } from "./skin-candidates";
// Test-only (the interval engine's oracle tests): the builders the oracle cases share. A run is written in Cartesian Angstrom
// (unwrapped positions per frame), with a cell that may change from frame to frame, and the periodic flags the cell has.
// The neighbor search is a brute force one that honors the periodic flags, and (with `far`) the static far rule: an atom is
// far when no pair at the far cutoff names it.

import { type VectorMap } from "@/build/compile/displacements";
import { parseSceneConfig } from "@/build/config/config";
import { type PairSearch } from "@/build/engine/run-candidates";
import { fractionsOf } from "@/build/engine/transform";
import { flatLattice } from "@/core/geom/lattice";
import { type Frame } from "@/core/model/frames";
import { type Vec3 } from "@/core/model/ids";
import { type NeighborPairs, type Structure } from "@/read/structure/structure";
import { type RunSource } from "./oracle/compile-run";

export type Rows = readonly [Vec3, Vec3, Vec3];
export type Periodic = [boolean, boolean, boolean];

export const ALL_PERIODIC: Periodic = [true, true, true];
export const NONE_PERIODIC: Periodic = [false, false, false];

export function cubic(edge: number): Rows {
  return [
    [edge, 0, 0],
    [0, edge, 0],
    [0, 0, edge],
  ];
}

// Every pair within the cutoff, both orders, along the periodic axes only (self pairs in both signs: the engine keeps each once).
function bruteSearch(): PairSearch["pairs"] {
  return ({ points, lattice, pbc }, cutoff): NeighborPairs => {
    const n = points.length / 3;
    const i: number[] = [];
    const j: number[] = [];
    const S: number[] = [];
    const d: number[] = [];
    const range = (axis: number) => (pbc[axis] ? [-1, 0, 1] : [0]);
    for (let a = 0; a < n; a++) {
      for (let b = 0; b < n; b++) {
        for (const sx of range(0)) {
          for (const sy of range(1)) {
            for (const sz of range(2)) {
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
  };
}

// The brute-force search. With `far`, an atom no pair at the far cutoff names is far; without it no atom is.
export function oracleSearch(far: boolean): PairSearch {
  const pairs = bruteSearch();
  return {
    skin: skinSearchOf,
    pairs,
    far(cell, cutoff) {
      if (!far) return new Int32Array(0);
      const near = pairs(cell, cutoff);
      const touched = new Set([...near.i, ...near.j]);
      return Int32Array.from({ length: cell.points.length / 3 }, (_, atom) => atom).filter(
        (atom) => !touched.has(atom),
      );
    },
  };
}

// One frame from Cartesian positions: each atom's fraction in the frame's cell, wrapped into [0, 1) with its image flag on a
// periodic axis and left unwrapped (flag 0) on an open one.
export function frameIn(index: number, positions: readonly Vec3[], rows: Rows, periodic: Periodic): Frame {
  const lattice = flatLattice(rows);
  const fractions = new Float32Array(3 * positions.length);
  const imageFlags = new Int32Array(3 * positions.length);
  positions.forEach((position, atom) => {
    const fraction = fractionsOf(position, lattice);
    for (let axis = 0; axis < 3; axis++) {
      const flag = periodic[axis] ? Math.floor(fraction[axis] + 1e-9) : 0;
      fractions[3 * atom + axis] = fraction[axis] - flag;
      imageFlags[3 * atom + axis] = flag;
    }
  });
  return {
    index,
    cell: { lattice, origin: new Float64Array(3) },
    rawPbc: periodic,
    timestep: null,
    positions: { fractions, imageFlags },
  };
}

function structureOf(first: Frame, elements: readonly string[], rows: Rows, periodic: Periodic): Structure {
  const { fractions } = first.positions;
  return {
    comment: "synthetic oracle run",
    lattice: rows.map((row) => [...row]) as unknown as Structure["lattice"],
    pbc: periodic,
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

// What a case writes: the config (as the parsed input), the elements, and each frame's Cartesian positions.
export interface RunSpec {
  config: Record<string, unknown>;
  elements: readonly string[];
  frames: readonly (readonly Vec3[])[];
  // The cell: one for every frame (10 A cubic by default), or one per frame.
  cell?: Rows | ((frame: number) => Rows);
  periodic?: Periodic;
  vectors?: VectorMap;
  // The static far rule is applied (an atom with no neighbor at the far cutoff is far).
  far?: boolean;
}

// The run source of a spec.
export function sourceOf(spec: RunSpec): RunSource {
  const periodic = spec.periodic ?? ALL_PERIODIC;
  const rowsAt = (k: number): Rows => (typeof spec.cell === "function" ? spec.cell(k) : (spec.cell ?? cubic(10)));
  const frames = spec.frames.map((positions, k) => frameIn(k, positions, rowsAt(k), periodic));
  return {
    config: parseSceneConfig(spec.config),
    structure: structureOf(frames[0], spec.elements, rowsAt(0), periodic),
    labels: {},
    vectors: spec.vectors,
    frames,
    search: oracleSearch(spec.far ?? false),
  };
}

// The frames on which some record of the collection whose key contains `part` is present (any segment covers the frame).
export function liveFrames(
  records: readonly { key: string; segments: readonly { run: { start: number; end: number | null } }[] }[],
  part: string,
): number[] {
  const live = new Set<number>();
  for (const record of records) {
    if (!record.key.includes(part)) continue;
    for (const { run } of record.segments)
      for (let k = run.start; k < (run.end ?? Number.POSITIVE_INFINITY); k++) live.add(k);
  }
  return [...live].sort((a, b) => a - b);
}

// The frame numbers 0 to count - 1 without the skipped ones, for a trigger check: `frameList(5, [2])` is [0, 1, 3, 4].
export function frameList(count: number, skip: readonly number[] = []): number[] {
  return Array.from({ length: count }, (_, k) => k).filter((k) => !skip.includes(k));
}

// Positions of atoms at fixed fractions of a cell (a cell that shears carries its atoms with it).
export function atFractions(fractions: readonly Vec3[], rows: Rows): Vec3[] {
  return fractions.map(
    ([a, b, c]) => [0, 1, 2].map((axis) => a * rows[0][axis] + b * rows[1][axis] + c * rows[2][axis]) as Vec3,
  );
}

// One frame of a list written as a function of the frame number.
export function framesOfCount(count: number, at: (k: number) => Vec3[]): Vec3[][] {
  return Array.from({ length: count }, (_, k) => at(k));
}
