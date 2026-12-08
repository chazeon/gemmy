// Test-only (the interval engine's oracle cases): the review's "Polyhedron", "Cluster/ring" and "Arrow" rows. Each fixture is built to
// trigger the counterexample its row names, and `triggers` checks on the oracle's own run that it does.
import { expect } from "vitest";
import { type VectorMap } from "@/build/compile/displacements";
import { type Vec3 } from "@/core/model/ids";
import { type OracleCase } from "./run-oracle";
import { frameList, framesOfCount, liveFrames, sourceOf } from "./run-oracle-fixtures";

const STILL = { motion: { keep_centered: false } };
const WHOLE = { cell: { whole_molecules: false } };

const TETRA: Vec3[] = [
  [1.15, 1.15, 1.15],
  [1.15, -1.15, -1.15],
  [-1.15, 1.15, -1.15],
  [-1.15, -1.15, 1.15],
];

const FE_O6 = (mode: "topology_locked" | "topology_adaptive", extra: Record<string, unknown> = {}) => ({
  center: "Fe",
  ligands: ["O"],
  min: 1.8,
  max: 2.4,
  min_coordination: 4,
  max_coordination: 6,
  topology_mode: mode,
  material: "polyhedron",
  ...extra,
});

function around(center: Vec3, offsets: readonly Vec3[]): Vec3[] {
  return offsets.map((offset) => [center[0] + offset[0], center[1] + offset[1], center[2] + offset[2]]);
}

// Row "Polyhedron": stable ligands go from collinear to drawable, and a locked epoch locks the first drawable faces. The four O sit
// on a line 1.9 A from the Fe on frames 0 and 1 (their own hull has no faces) and spread into a tetrahedron from frame 2; the ligand set,
// and so the epoch, is the same throughout.
function collinearBecomesDrawable(): OracleCase {
  const n = 6;
  const fe: Vec3 = [5, 5, 5];
  const line: Vec3[] = [-0.6, -0.2, 0.2, 0.6].map((x) => [x, 1.9, 0]);
  return {
    name: "a locked epoch that starts collinear and becomes drawable",
    rows: [
      "Polyhedron: stable ligands can go from collinear to drawable",
      "Polyhedron: lock the first drawable faces in a settled locked epoch",
    ],
    finalAtZeroDebounce: (read) => (read < 3 ? 0 : read),
    source: sourceOf({
      config: { ...STILL, ...WHOLE, polyhedra: [FE_O6("topology_locked")] },
      elements: ["Fe", "O", "O", "O", "O"],
      frames: framesOfCount(n, (k) => [fe, ...around(fe, k < 2 ? line : TETRA)]),
    }),
    triggers({ plain, settled }) {
      expect(liveFrames(plain.polyhedra, "")).toEqual([2, 3, 4, 5]);
      expect(liveFrames(settled.polyhedra, "")).toEqual(frameList(n));
      // With history the first drawable frame supplies the faces for its entire block.
      expect(liveFrames(plain.atoms, "1@")).toEqual(frameList(n));
    },
  };
}

// Row "Polyhedron": an adaptive hull changes its faces with its ligand set unchanged. Five ligands at 2 A switch between a trigonal
// bipyramid and a square pyramid (B, B, S, S, B): the hull occurrence number advances where the faces change.
function adaptiveFacesChange(): OracleCase {
  const fe: Vec3 = [5, 5, 5];
  const bipyramid: Vec3[] = [
    [0, 0, 2],
    [0, 0, -2],
    [2, 0, 0],
    [-1, 1.732, 0],
    [-1, -1.732, 0],
  ];
  const pyramid: Vec3[] = [
    [0, 0, 2],
    [2, 0, 0],
    [0, 2, 0],
    [-2, 0, 0],
    [0, -2, 0],
  ];
  const moved = bipyramid.map(([x, y, z], i): Vec3 => [x + (i === 0 ? 0.000001 : 0), y, z]);
  const pattern = [bipyramid, moved, pyramid, pyramid, bipyramid];
  return {
    name: "an adaptive hull changes its faces while its ligands stay",
    rows: ["Polyhedron: stable ligands can change adaptive faces; detect geometry changes"],
    source: sourceOf({
      config: { ...STILL, ...WHOLE, polyhedra: [FE_O6("topology_adaptive")] },
      elements: ["Fe", "O", "O", "O", "O", "O"],
      frames: pattern.map((offsets) => [fe, ...around(fe, offsets)]),
    }),
    triggers({ plain, settled }) {
      // The run without history draws a hull per frame on one key. The settled run reuses the returning face set.
      expect(plain.polyhedra).toHaveLength(1);
      expect(settled.polyhedra).toHaveLength(2);
      expect(new Set(settled.polyhedra.map((record) => record.key.split("|")[2])).size).toBe(1);
      expect(new Set(settled.polyhedra.map((record) => record.key.split("|")[3])).size).toBe(2);
      expect(settled.polyhedra.map((record) => record.segments.map(({ run }) => [run.start, run.end]))).toEqual([
        [
          [0, 2],
          [4, 5],
        ],
        [[2, 4]],
      ]);
    },
  };
}

// Row "Cluster/ring": a new chord removes a square ring while all four of its sides stay. A rhombus of four C (sides 1.5 A) closes
// its short diagonal as it flattens (frames 3 to 5): that chord makes two triangles the shortest cycles, so the ring of four
// (min and max size 4) is gone though every side is still within the window.
function chordRemovesASquareRing(): OracleCase {
  const n = 8;
  const angles = [90, 75, 70, 62, 60, 62, 70, 90];
  const rhombus = (degrees: number): Vec3[] => {
    const phi = (degrees * Math.PI) / 180;
    const a: Vec3 = [1.5, 0, 0];
    const d: Vec3 = [1.5 * Math.cos(phi), 1.5 * Math.sin(phi), 0];
    return [
      [4, 4, 5],
      [4 + a[0], 4, 5],
      [4 + a[0] + d[0], 4 + d[1], 5],
      [4 + d[0], 4 + d[1], 5],
    ];
  };
  return {
    name: "a chord removes a square ring with all four sides alive",
    rows: ["Cluster/ring: a new chord can remove a square from the shortest cycles while all four sides survive"],
    source: sourceOf({
      config: {
        ...STILL,
        ...WHOLE,
        clusters: [{ kind: "ring", atoms: ["C"], match: "elements", min: 1.0, max: 1.6, min_size: 4, max_size: 4 }],
        bonds: [{ a: "C", b: "C", match: "elements", min: 1.0, max: 1.6 }],
      },
      elements: ["C", "C", "C", "C"],
      frames: angles.map(rhombus),
    }),
    triggers({ plain }) {
      expect(liveFrames(plain.clusters, "")).toEqual(frameList(n, [3, 4, 5]));
      // All four sides are bonds on every frame.
      expect(liveFrames(plain.bonds, "")).toEqual(frameList(n));
      expect(plain.bonds.filter((bond) => bond.segments[0].run.start === 0).length).toBeGreaterThanOrEqual(4);
    },
  };
}

// Row "Cluster/ring": a ring can pucker with its graph unchanged. A square of four C (sides about 1.4 A) with a flat-only ring
// rule alternates up and down by 0, 0.05, 0.2, 0.2, 0.05 and 0 A: the ring is kept while it is flat (within 0.1 A of its plane)
// and dropped when it puckers, while the bonds, and so the graph, are the same on every frame.
function ringPuckers(): OracleCase {
  const puckers = [0, 0.05, 0.2, 0.2, 0.05, 0];
  const square = (z: number): Vec3[] => [
    [4, 4, 5 + z],
    [5.4, 4, 5 - z],
    [5.4, 5.4, 5 + z],
    [4, 5.4, 5 - z],
  ];
  return {
    name: "a ring puckers with its graph unchanged",
    rows: ["Cluster/ring: a ring can pucker with its graph unchanged; emit flatness changes"],
    source: sourceOf({
      config: {
        ...STILL,
        ...WHOLE,
        clusters: [
          { kind: "ring", atoms: ["C"], match: "elements", min: 1.0, max: 1.6, min_size: 4, max_size: 4, flat: true },
        ],
        bonds: [{ a: "C", b: "C", match: "elements", min: 1.0, max: 1.6 }],
      },
      elements: ["C", "C", "C", "C"],
      frames: puckers.map(square),
    }),
    triggers({ plain }) {
      expect(liveFrames(plain.clusters, "")).toEqual([0, 1, 4, 5]);
      expect(liveFrames(plain.bonds, "")).toEqual(frameList(puckers.length));
    },
  };
}

// Row "Arrow": a shell corner can cross the plane where its vector becomes inward, which changes the arrow's anchor from tail
// to tip. An O orbits the Fe in the xz plane (angle 0, 45, 90, 135 and 180 degrees) with a vector along +x: it points outward
// of the hull at 0 and 45, tangent at 90 (the tail) and inward from 135.
function arrowAnchorFlips(): OracleCase {
  const fe: Vec3 = [5, 5, 5];
  const angles = [0, 45, 90, 135, 180];
  const vectors: VectorMap = { 1: [1, 0, 0], 2: [-1, 0, 0], 3: [0, 1, 0], 4: [0, 0, 1] };
  return {
    name: "an arrow anchor flips sign",
    rows: ["Arrow: a shell corner can cross the plane where its vector becomes inward; emit anchor-sign changes"],
    source: sourceOf({
      config: {
        ...STILL,
        ...WHOLE,
        polyhedra: [FE_O6("topology_locked")],
        displacements: { enabled: true, shell_of: "0", inward: "outside" },
      },
      elements: ["Fe", "O", "O", "O", "O"],
      frames: angles.map((degrees) => {
        const theta = (degrees * Math.PI) / 180;
        return [fe, [fe[0] + 2 * Math.cos(theta), fe[1], fe[2] + 2 * Math.sin(theta)], [5, 7, 5], [5, 3, 5], [5, 5, 3]];
      }),
      vectors,
    }),
    triggers({ plain }) {
      const orbiting = plain.arrows.filter((arrow) => arrow.key.includes("1@"));
      const anchors = orbiting.flatMap((arrow) =>
        arrow.segments.flatMap(({ run, payload }) =>
          Array.from({ length: (run.end as number) - run.start }, (_, i) => [
            run.start + i,
            (payload as { anchor: string }).anchor,
          ]),
        ),
      );
      expect(anchors.sort((a, b) => (a[0] as number) - (b[0] as number))).toEqual([
        [0, "tail"],
        [1, "tail"],
        [2, "tail"],
        [3, "tip"],
        [4, "tip"],
      ]);
    },
  };
}

// The review's arrow row: a hull covering a center whose arrow has `include_hidden: false`. The Fe hides under its polyhedron
// (hide_covered_bonds) on the frames the hull is drawn (the fourth O arrives on frame 2): its arrow is drawn on frames 0 and 1
// and not after, while the O's arrows stay.
function hullCoversAnArrowCenter(): OracleCase {
  const n = 5;
  const fe: Vec3 = [5, 5, 5];
  const vectors: VectorMap = { 0: [0, 0, 1], 1: [1, 0, 0], 2: [-1, 0, 0], 3: [0, 1, 0], 4: [0, 0, 1] };
  return {
    name: "a hull covers a center whose arrow has include_hidden off",
    rows: ["Arrow: apply visibility and center coverage when include_hidden is false"],
    source: sourceOf({
      config: {
        ...STILL,
        ...WHOLE,
        polyhedra: [FE_O6("topology_locked", { hide_covered_bonds: true })],
        displacements: { enabled: true, include_hidden: false },
      },
      elements: ["Fe", "O", "O", "O", "O"],
      frames: framesOfCount(n, (k) => [fe, [7, 5, 5], [3, 5, 5], [5, 7, 5], k < 2 ? [5, 5, 9] : [5, 5, 7]]),
      vectors,
    }),
    triggers({ plain }) {
      expect(liveFrames(plain.arrows, "0@")).toEqual([0, 1]);
      expect(liveFrames(plain.arrows, "1@")).toEqual(frameList(n));
      expect(liveFrames(plain.polyhedra, "0@")).toEqual([2, 3, 4]);
    },
  };
}

export function solidCases(): OracleCase[] {
  return [
    collinearBecomesDrawable(),
    adaptiveFacesChange(),
    chordRemovesASquareRing(),
    ringPuckers(),
    arrowAnchorFlips(),
    hullCoversAnArrowCenter(),
  ];
}
