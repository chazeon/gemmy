// Test-only (the interval engine's oracle cases): the review's "Atom image" and "Bond" rows, and the cases about records that open
// and close inside a batch. Each fixture is built to trigger the counterexample its row names, and `triggers` checks on the
// oracle's own run that it does (docs/plans/phase-4-engine-review.md, section 1).
import { expect } from "vitest";
import { type Vec3 } from "@/core/model/ids";
import { type OracleCase, splitsOf } from "./run-oracle";
import {
  ALL_PERIODIC,
  cubic,
  frameList,
  framesOfCount,
  liveFrames,
  NONE_PERIODIC,
  sourceOf,
} from "./run-oracle-fixtures";

const STILL = { motion: { keep_centered: false } };

// Row "Atom image": a selected A pulls B in although B has no placement run. N sits in the window, O (its bond partner) beyond
// the window's high x face. O is drawn on the frames N pulls it (0 to 2 and 5, 6) and on no others.
function pullWithoutPlacement(): OracleCase {
  const n = 7;
  const nitrogen = (k: number): Vec3 => (k >= 3 && k <= 4 ? [3, 5, 5] : [5, 5, 5]);
  return {
    name: "a selected atom pulls in a partner that has no placement run",
    rows: ["Atom image: a selected A can pull B in even when B has no placement run"],
    source: sourceOf({
      config: {
        ...STILL,
        cell: { periodic: [false, false, false], box: { a: [0, 0.55] }, whole_molecules: false },
        bonds: [{ a: "N", b: "O", match: "elements", min: 0, max: 1.5 }],
      },
      elements: ["N", "O", "C"],
      frames: framesOfCount(n, (k) => [nitrogen(k), [6.2, 5, 5], [2, 5, 5]]),
      periodic: NONE_PERIODIC,
    }),
    triggers({ plain }) {
      expect(liveFrames(plain.atoms, "1@")).toEqual(frameList(n, [3, 4]));
      expect(liveFrames(plain.bonds, "0@")).toEqual(frameList(n, [3, 4]));
      expect(liveFrames(plain.atoms, "0@")).toEqual(frameList(n));
    },
  };
}

// Row "Atom image": a hidden or covered site keeps its point and loses its sphere. The Fe is hidden and drawn only as the center
// of its polyhedron: it has a point on the frames the hull is drawn, and never an atom. The Fe walks out of the window and back.
function hiddenCenterKeepsItsPoint(): OracleCase {
  const feX = [5.4, 5.8, 7.2, 6.9, 5.4, 5.4];
  const pyramid = ([x, y, z]: Vec3): Vec3[] => [
    [x + 1.5, y + 1, z + 1],
    [x + 1.5, y + 1, z - 1],
    [x + 1.5, y - 1, z + 1],
    [x + 1.5, y - 1, z - 1],
  ];
  return {
    name: "a hidden hull center keeps its point and has no sphere",
    rows: ["Atom image: keep points for hidden or covered sites, suppress their spheres"],
    source: sourceOf({
      config: {
        ...STILL,
        cell: { periodic: [false, false, false], box: { a: [0, 1] }, whole_molecules: false },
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
      },
      elements: ["Fe", "O", "O", "O", "O"],
      frames: feX.map((x) => [[x, 3, 3], ...pyramid([x, 3, 3])]),
      cell: [
        [6, 0, 0],
        [0, 6, 0],
        [0, 0, 6],
      ],
      periodic: NONE_PERIODIC,
    }),
    triggers({ plain }) {
      expect(plain.atoms.filter((atom) => atom.key.startsWith("0@"))).toEqual([]);
      expect(liveFrames(plain.points, "0@")).toEqual([0, 1, 4, 5]);
      expect(liveFrames(plain.polyhedra, "0@")).toEqual([0, 1, 4, 5]);
      // The ligands the hull holds are drawn only with it.
      expect(liveFrames(plain.atoms, "1@")).toEqual([0, 1, 4, 5]);
    },
  };
}

// Row "Atom image": a point is live while its last contributor is. X (an O outside the window) is pulled in by the N-O bond on
// frames 0 to 3 and is a ligand of the Fe hull on frames 2 to 6: its point and atom are one segment from 0 to 7.
function lastContributorLeaves(): OracleCase {
  const n = 7;
  const tetra: Vec3[] = [
    [1.15, 1.15, 1.15],
    [1.15, -1.15, -1.15],
    [-1.15, 1.15, -1.15],
    [-1.15, -1.15, 1.15],
  ];
  const fe: Vec3 = [4, 5, 5];
  const at = (offset: Vec3): Vec3 => [fe[0] + offset[0], fe[1] + offset[1], fe[2] + offset[2]];
  return {
    name: "a point lives until its last contributor leaves",
    rows: [
      "Atom image: union sites contributed by initial bonds and drawn hulls",
      "Atom image: keep a point live until its last contributor leaves",
    ],
    source: sourceOf({
      config: {
        ...STILL,
        cell: { periodic: [false, false, false], box: { a: [0, 0.45] }, whole_molecules: false },
        bonds: [{ a: "N", b: "O", match: "elements", min: 0, max: 1.2 }],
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
      },
      // The first O (index 2) is X; the fourth O joins the shell on frame 2. The N leaves on frame 4.
      elements: ["Fe", "N", "O", "O", "O", "O"],
      frames: framesOfCount(n, (k) => [
        fe,
        k >= 4 ? [1, 5, 8] : [at(tetra[0])[0] - 0.7, at(tetra[0])[1], at(tetra[0])[2]],
        at(tetra[0]),
        at(tetra[1]),
        at(tetra[2]),
        k >= 2 ? at(tetra[3]) : [4, 9, 9],
      ]),
      periodic: NONE_PERIODIC,
    }),
    triggers({ plain }) {
      expect(liveFrames(plain.bonds, "")).toContain(0);
      expect(liveFrames(plain.atoms, "2@")).toEqual(frameList(n));
      expect(liveFrames(plain.polyhedra, "0@")).toEqual([2, 3, 4, 5, 6]);
      const x = plain.atoms.find((atom) => atom.key.startsWith("2@"));
      expect(x?.segments).toHaveLength(1);
    },
  };
}

// Row "Atom image": a centering shift can move a stationary atom across a cut. A water molecule drifts toward -x, and keep centered
// moves every frame by t(k) to hold it at the middle: the Ar that stays at x = 9.7 A crosses the x = 1 face and changes image.
function centeringShiftMovesAStillAtom(): OracleCase {
  const n = 6;
  return {
    name: "a centering shift moves a still atom across a cut",
    rows: ["Atom image: a centering shift can move a stationary atom across a cut"],
    source: sourceOf({
      config: {
        cell: { whole_molecules: false },
        motion: { keep_centered: true },
        bonds: [{ a: "O", b: "H", match: "elements", min: 0, max: 1.2 }],
      },
      elements: ["O", "H", "Ar"],
      frames: framesOfCount(n, (k) => [
        [5 - 0.7 * k, 5, 5],
        [5.9 - 0.7 * k, 5, 5],
        [9.7, 5, 8],
      ]),
      periodic: ALL_PERIODIC,
    }),
    triggers({ plain }) {
      const images = plain.atoms.filter((atom) => atom.key.startsWith("2@"));
      expect(images.length, "the Ar is drawn as more than one image").toBeGreaterThan(1);
      expect(Math.max(...Array.from(plain.translation)) - Math.min(...Array.from(plain.translation))).toBeGreaterThan(
        0.1,
      );
    },
  };
}

// Row "Bond": a closing bond ends when an end loses its last contributor, though its machine stays on. N pulls O (outside the
// window) in on frames 0 to 2 and 5, 6; the O-C bond (complete none) is stable all along and is drawn only while O is.
function closingBondEndsWithItsPulledEnd(): OracleCase {
  const n = 7;
  const nitrogen = (k: number): Vec3 => (k === 3 || k === 4 ? [7, 5, 5] : [9, 5, 5]);
  return {
    name: "a closing bond ends when its pulled end loses its last contributor",
    rows: [
      "Bond: a pulling rule needs either initially shown end and contributes the other, one hop",
      "Bond: if A-B stops pulling B and B loses its last contributor, a stable B-C closing bond ends",
    ],
    source: sourceOf({
      config: {
        ...STILL,
        cell: { periodic: [false, false, false], box: { a: [0, 1] }, whole_molecules: false },
        bonds: [
          { a: "N", b: "O", match: "elements", min: 0, max: 2.5 },
          { a: "O", b: "C", match: "elements", min: 0, max: 2.0, complete: "none" },
        ],
      },
      elements: ["N", "O", "C"],
      frames: framesOfCount(n, (k) => [nitrogen(k), [11, 5, 5], [9.6, 6, 5]]),
      periodic: NONE_PERIODIC,
    }),
    triggers({ plain }) {
      const live = frameList(n, [3, 4]);
      expect(liveFrames(plain.atoms, "1@")).toEqual(live);
      expect(liveFrames(plain.bonds, "|0")).toEqual(live);
      // The C stays drawn throughout, and with it no bond to the O on the frames the O is gone.
      expect(liveFrames(plain.atoms, "2@")).toEqual(frameList(n));
      expect(liveFrames(plain.bonds, "|1")).toEqual(live);
    },
  };
}

// Row "Polyhedron" (completion): the nearest completion partner of a ligand is the winner, and two partners can swap rank while
// both stay inside the rule's cutoff. The O1 ligand has H1 and H2, both beyond the window; H1 is nearer on frames 0 and 1, H2 on 2 and 3.
function completionPartnersSwapRank(): OracleCase {
  const o1: Vec3 = [5.15, 6.15, 6.15];
  const tetra: Vec3[] = [o1, [5.15, 3.85, 3.85], [2.85, 6.15, 3.85], [2.85, 3.85, 6.15]];
  const partners = (k: number): Vec3[] => {
    const near = 0.95;
    const far = 1.05;
    const [d1, d2] = k < 2 ? [near, far] : [far, near];
    return [
      [o1[0] + d1, o1[1], o1[2]],
      [o1[0], o1[1] + d2, o1[2]],
    ];
  };
  return {
    name: "two completion partners swap rank inside unchanged cutoffs",
    rows: ["Polyhedron: two partners can swap rank inside unchanged cutoffs; emit winner changes"],
    source: sourceOf({
      config: {
        ...STILL,
        cell: { periodic: [false, false, false], box: { a: [0, 0.45] }, whole_molecules: false },
        bonds: [{ a: "O", b: "H", match: "elements", min: 0, max: 1.3, complete: "polyhedra" }],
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
      },
      elements: ["Fe", "O", "O", "O", "O", "H", "H"],
      frames: framesOfCount(4, (k) => [[4, 5, 5], ...tetra, ...partners(k)]),
      periodic: NONE_PERIODIC,
    }),
    triggers({ plain }) {
      // The bond to H1 (index 5) is the winner on frames 0 and 1, the one to H2 (index 6) on 2 and 3.
      expect(liveFrames(plain.bonds, "|5@")).toEqual([0, 1]);
      expect(liveFrames(plain.bonds, "|6@")).toEqual([2, 3]);
      expect(liveFrames(plain.polyhedra, "0@")).toEqual([0, 1, 2, 3]);
    },
  };
}

// The extra case: a record that opens and closes inside one batch. A bond exists on frame 4 only (index 3), another from frame
// 3 (index 2) to 7; the batches cut the run so that a push holds the first bond's whole life, and ones that cut it in half.
function recordsOpenAndCloseInOneBatch(): OracleCase {
  const n = 8;
  const pair = (k: number, from: number, to: number): [Vec3, Vec3] => [
    [2, 2, 2],
    [from <= k && k < to ? 2.8 : 5.5, 2, 2],
  ];
  return {
    name: "a record that opens and closes inside one batch",
    rows: ["Extra: a record that opens and closes inside one batch; batch sizes 1, 7 and the whole run"],
    source: sourceOf({
      config: { ...STILL, bonds: [{ a: "H", b: "H", match: "elements", min: 0, max: 1.2, style: "dashed" }] },
      elements: ["H", "H", "H", "H"],
      frames: framesOfCount(n, (k) => {
        const [a, b] = pair(k, 3, 4);
        const [c, d] = pair(k, 2, 7);
        return [a, b, [c[0], c[1] + 4, c[2]], [d[0], d[1] + 4, d[2]]];
      }),
    }),
    batches: [[1, 1, 1, 1, 1, 1, 1], [7], [3, 4], [2, 3, 2]],
    triggers({ plain }) {
      const lives = plain.bonds.map((bond) => liveFrames([bond], ""));
      expect(lives).toContainEqual([3]);
      expect(lives).toContainEqual([2, 3, 4, 5, 6]);
    },
  };
}

// Row "Atom image" (R53): one O alternates by ±0.05 of a 3.9 A cell across the x = 1 face, with h 0.05 and d 2.4, so the edge band's
// floor (0.5 A) is its band: the image at shift +1 starts on frame 1 and holds on every later frame, and the image at shift 0 holds
// on every frame. Both runs are whole to the end of the read (the gap fill of R53 is the window test's case).
function imageOnTheFaceHolds(): OracleCase {
  const n = 10;
  const x = (k: number): number => (k % 2 === 0 ? 0.05 : -0.05) * 3.9;
  return {
    name: "an atom alternating by 0.05 across a face holds its images under the edge band's floor (R53)",
    rows: ["Atom image: the edge band has a floor of 0.5 A (R53)"],
    source: sourceOf({
      config: { ...STILL, bonds: [{ a: "O", b: "O", match: "elements", min: 0, max: 2.4 }] },
      cell: cubic(3.9),
      elements: ["O"],
      frames: framesOfCount(n, (k) => [[x(k), 1.95, 1.95]]),
    }),
    options: [{ hysteresis: 0.05, debounce: 3, history: true }],
    batches: [splitsOf(n - 1, 1), splitsOf(n - 1, 3)],
    triggers({ settled }) {
      expect(liveFrames(settled.atoms, "0@0,0,0")).toEqual(frameList(n));
      expect(liveFrames(settled.atoms, "0@1,0,0")).toEqual(frameList(n, [0]));
    },
  };
}

export function atomCases(): OracleCase[] {
  return [
    pullWithoutPlacement(),
    hiddenCenterKeepsItsPoint(),
    lastContributorLeaves(),
    centeringShiftMovesAStillAtom(),
    closingBondEndsWithItsPulledEnd(),
    completionPartnersSwapRank(),
    recordsOpenAndCloseInOneBatch(),
    imageOnTheFaceHolds(),
  ];
}
