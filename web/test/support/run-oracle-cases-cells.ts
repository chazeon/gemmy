// Test-only (the interval engine's oracle cases): the review's "Unit cell / display box" row, the edits (paint, tuning, assembly) and
// the ordering of warnings and materials. The cell cases change the header's per-frame arrays and what the sampler computes, and
// write no record: the engine's sample inputs carry them.
import { expect } from "vitest";
import { sampleRun } from "@/build/engine/sample";
import { type Vec3 } from "@/core/model/ids";
import { driftConfig, driftSource, farSource } from "./run-drift";
import { type OracleCase } from "./run-oracle";
import {
  atFractions,
  frameList,
  framesOfCount,
  liveFrames,
  NONE_PERIODIC,
  type Rows,
  sourceOf,
} from "./run-oracle-fixtures";

const STILL = { motion: { keep_centered: false } };
const WHOLE = { cell: { whole_molecules: false } };

// The cell with its b vector tilted by `shear` along x.
function sheared(shear: number): Rows {
  return [
    [10, 0, 0],
    [shear, 10, 0],
    [0, 0, 10],
  ];
}

const PAIR_FRACTIONS: Vec3[] = [
  [0.3, 0.4, 0.5],
  [0.3, 0.5, 0.5],
  [0.7, 0.8, 0.2],
];

// Row "Unit cell / display box": a cell can shear with every record key unchanged. The atoms keep their fractions, the b vector tilts
// by 0 to 3 A, and the bond stays inside its cutoff on every frame (its length goes from 1.0 to 1.04 A): only the header's
// lattice and the sampled positions change.
function cellShearsWithKeysUnchanged(): OracleCase {
  const shears = [0, 0.75, 1.5, 2.25, 3];
  return {
    name: "a cell shears with every record key unchanged",
    rows: ["Unit cell: a cell can shear with every record key unchanged; sample inputs carry it"],
    source: sourceOf({
      config: { ...STILL, ...WHOLE, bonds: [{ a: "H", b: "H", match: "elements", min: 0, max: 1.2 }] },
      elements: ["H", "H", "H"],
      frames: shears.map((shear) => atFractions(PAIR_FRACTIONS, sheared(shear))),
      cell: (k) => sheared(shears[k]),
    }),
    triggers({ plain, source }) {
      expect(plain.bonds.map((bond) => bond.segments.length)).toEqual([1]);
      expect(plain.lattice[9 * 4 + 3]).toBeGreaterThan(plain.lattice[3]);
      const scenes = shears.map((_, k) =>
        sampleRun(plain, source.frames, { topologyRevision: 0, styleRevision: 0, k, alphaEff: 0 }),
      );
      expect(new Set(scenes.map((scene) => JSON.stringify(scene.cell))).size).toBe(shears.length);
    },
  };
}

// The same shear, large enough that the bond's Cartesian length crosses its cutoff: the bond ends on frame 5 (index 4) though no
// fraction changed.
function cellShearBreaksABond(): OracleCase {
  const shears = [0, 2, 4, 6, 8, 10];
  return {
    name: "a cell shearing stretches a bond past its cutoff with the fractions unchanged",
    rows: ["Unit cell: a cell can shear; the machines read Cartesian distances from the frame's cell"],
    source: sourceOf({
      config: { ...STILL, ...WHOLE, bonds: [{ a: "H", b: "H", match: "elements", min: 0, max: 1.2 }] },
      elements: ["H", "H", "H"],
      frames: shears.map((shear) => atFractions(PAIR_FRACTIONS, sheared(shear))),
      cell: (k) => sheared(shears[k]),
    }),
    triggers({ plain }) {
      expect(liveFrames(plain.bonds, "")).toEqual([0, 1, 2, 3]);
    },
  };
}

// Row "Unit cell / display box": an extreme sphere can move with every record key unchanged. An open cell with no box leaves each
// axis uncut, so the display box follows the visible spheres: the pair drifts along x and the box follows, with no record written.
function extremeSphereMoves(): OracleCase {
  const n = 5;
  return {
    name: "an extreme sphere moves the display box with every record key unchanged",
    rows: ["Display box: an extreme sphere can move with every record key unchanged; sample inputs carry it"],
    source: sourceOf({
      config: {
        ...STILL,
        cell: { periodic: [false, false, false], whole_molecules: false },
        bonds: [{ a: "H", b: "H", match: "elements", min: 0, max: 1.2 }],
      },
      elements: ["H", "H", "H"],
      frames: framesOfCount(n, (k) => [
        [2 + 0.8 * k, 4, 5],
        [2.8 + 0.8 * k, 4, 5],
        [7, 7, 5 + 0.3 * k],
      ]),
      periodic: NONE_PERIODIC,
    }),
    triggers({ plain, source }) {
      expect(plain.window.kinds).toEqual(["uncut", "uncut", "uncut"]);
      expect(plain.atoms.map((atom) => atom.segments.length)).toEqual([1, 1, 1]);
      const boxes = frameList(n).map(
        (k) => sampleRun(plain, source.frames, { topologyRevision: 0, styleRevision: 0, k, alphaEff: 0 }).display_box,
      );
      expect(new Set(boxes.map((box) => JSON.stringify(box))).size).toBe(n);
    },
  };
}

// The paint and tuning edits. The drifting case (Fe octahedron whose O leaves for two frames, an H2 across the x = 1 face with its
// bond broken once, keep centered on) is the base. A paint edit restyles with no search, a mid-stream paint edit also, a tuning edit
// within the candidates' reach (h at or below 0.2) searches nothing, one beyond it may search again, and an assembly edit keeps both.
function editsOfTheDriftingCase(): OracleCase {
  const painted = driftConfig({ elements: { Fe: { color: [0.9, 0.1, 0.1] } } });
  const unwrapped = driftConfig({ motion: { keep_centered: false } });
  const longer = driftConfig({ bonds: [{ a: "H", b: "H", match: "elements", min: 0, max: 0.95 }] });
  return {
    name: "the drifting case under a paint edit and tuning edits",
    rows: [
      "Extra: a paint edit (zero searches)",
      "Extra: a tuning edit inside and beyond reach",
      "Extra: an assembly edit and a candidate edit equal a fresh compile",
    ],
    source: driftSource([0, 1, 2, 3, 4, 5, 6, 7]),
    paint: { at: 4, config: painted },
    edits: [
      { name: "paint", editClass: "paint", config: painted, searches: "none" },
      {
        name: "tuning within reach",
        editClass: "tuning",
        options: { hysteresis: 0.1, debounce: 3, history: true },
        searches: "none",
      },
      {
        name: "tuning beyond reach",
        editClass: "tuning",
        options: { hysteresis: 0.3, debounce: 2, history: true },
        searches: "any",
      },
      { name: "assembly", editClass: "assembly", config: unwrapped, searches: "none" },
      { name: "candidate", editClass: "candidate", config: longer, searches: "any" },
    ],
    triggers({ plain, settled, source }) {
      expect(
        plain.bonds.some((bond) => bond.segments.length === 2),
        "the H-H bond breaks and returns",
      ).toBe(true);
      expect(Object.keys(settled.materials).length).toBeGreaterThan(1);
      expect(source.frames).toHaveLength(8);
    },
  };
}

// The extra case for warnings and materials: a pair that comes apart makes every atom far for a frame, so the far warnings come
// in frame order, bonds of two rules use two materials, and the carried t(k) keeps the arrays straight.
function farWarningsAndMaterialsInOrder(): OracleCase {
  return {
    name: "far-atom warnings and the material union come in the order they were first raised",
    rows: ["Extra: ordering, materials and warnings; a push boundary on an all-far frame"],
    source: farSource(5),
    batches: [[1, 1, 1, 1], [4], [1, 2, 1], [2, 2]],
    triggers({ plain }) {
      expect(plain.warnings).toEqual([
        "Atom 0 is far outside the cell from frame 3.",
        "Atom 1 is far outside the cell from frame 3.",
      ]);
      expect(Object.keys(plain.materials).length).toBeGreaterThan(1);
      expect(plain.bonds.some((bond) => bond.segments.length === 2)).toBe(true);
    },
  };
}

export function cellCases(): OracleCase[] {
  return [
    cellShearsWithKeysUnchanged(),
    cellShearBreaksABond(),
    extremeSphereMoves(),
    editsOfTheDriftingCase(),
    farWarningsAndMaterialsInOrder(),
  ];
}
