// Transition change 20 (phase-4 contract §4 stage 8 and §5 "Per-frame assembly"): clusters, rings, arrows and coverage are
// evaluated on every frame of a run, not taken from frame 1. A ring that forms on a later frame appears from that frame; an
// arrow whose shell ligand joins the shell later appears then; a bond covered by a hull (hide_covered_bonds) stays hidden on
// every frame the hull is drawn. Hand-built frames in a 10 A cubic cell, the brute-force neighbor search injected.
import { describe, expect, it } from "vitest";
import { type VectorMap } from "@/build/compile/displacements";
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
import { compileFrame, compileRun, type RunSource } from "../support/oracle/compile-run";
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

// One frame from unwrapped positions in Angstrom: the wrapped fractions and the image flags.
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

function sourceOf(config: SceneConfig, elements: string[], frames: Frame[], vectors?: VectorMap): RunSource {
  return {
    config,
    structure: structureOf(elements, frames[0]),
    labels: {},
    vectors,
    frames,
    search: bruteSearch(),
  };
}

// Hysteresis and debounce as the run is read: no debounce, so every frame's own geometry decides.
const RUN: RunOptions = { hysteresis: 0.2, debounce: 0, history: true };

// The sample of frame k of a run.
function sampleAt(run: RunScene, source: RunSource, k: number): Scene {
  return sampleRun(run, source.frames, { topologyRevision: 0, styleRevision: 0, k, alphaEff: 0 });
}

// The ref of each point of a document, by point key.
function refsOf(doc: Scene, keys: readonly string[]): string[] {
  const ref = new Map(doc.points.map((point) => [point.key, point.ref] as const));
  return keys.map((key) => ref.get(key) ?? "");
}

// The refs of the atoms a document draws, sorted.
function atomRefs(doc: Scene): string[] {
  return refsOf(
    doc,
    doc.atoms.map((atom) => atom.point),
  ).sort();
}

// The refs of the arrows' points of a document, sorted.
function arrowRefs(doc: Scene): string[] {
  return refsOf(
    doc,
    doc.arrows.map((arrow) => arrow.point),
  ).sort();
}

// ---- Change 20a: a ring that forms on frame 2 appears from frame 2 ----

// Three carbons: C1 and C2 are 1.5 A apart throughout; C3 is 3.1 A from C1 on frames 0 and 1 (outside the ring rule's window)
// and reaches the equilateral triangle on frame 2.
describe("change 20: a ring that forms later appears from its frame", () => {
  const ringConfig = (): SceneConfig =>
    parseSceneConfig({
      cells: { whole_molecules: false },
      motion: { keep_centered: false },
      clusters: [{ kind: "ring", atoms: ["C"], match: "elements", min: 1.0, max: 1.6, min_size: 3, max_size: 3 }],
    });
  const ringFrames = (): Frame[] =>
    [0, 1, 2, 3, 4, 5].map((k) =>
      frameAt(k, [
        [4, 4, 4],
        [5.5, 4, 4],
        [4.75, k < 2 ? 7 : 5.299, 4],
      ]),
    );

  it("the sampled run has no ring on frames 0 and 1, and one ring from frame 2 on", () => {
    const frames = ringFrames();
    const source = sourceOf(ringConfig(), ["C", "C", "C"], frames);
    const run = compileRun(source, RUN);
    const counts = frames.map((_, k) => sampleAt(run, source, k).clusters.length);
    expect(counts).toEqual([0, 0, 1, 1, 1, 1]);
  });

  it("the ring is the three carbons, on every frame it is drawn", () => {
    const frames = ringFrames();
    const source = sourceOf(ringConfig(), ["C", "C", "C"], frames);
    const run = compileRun(source, RUN);
    for (let k = 2; k < frames.length; k++) {
      const doc = sampleAt(run, source, k);
      const [ring] = doc.clusters;
      expect(refsOf(doc, ring.members).sort()).toEqual(["0", "1", "2"]);
    }
  });

  it("matches frame k alone without history on every frame, and each frame validates (§7)", () => {
    const frames = ringFrames();
    const source = sourceOf(ringConfig(), ["C", "C", "C"], frames);
    const run = compileRun(source, RUN);
    frames.forEach((_, k) => {
      const sampled = sampleAt(run, source, k);
      expect(validateScene(sampled)).toEqual([]);
      expect(sampled.clusters.length).toBe(compileFrame(k, source).clusters.length);
    });
  });
});

// ---- Change 20b: an arrow whose shell ligand joins the shell later appears then ----

// Fe at (5, 5, 5) with three O's at 2 A on every frame. The fourth O sits 4 A away on frames 0 and 1 (not a ligand) and joins
// the coordination shell at 2 A on frame 2, so the Fe hull (min_coordination 4) appears then. The displacements' shell is the
// Fe, so each ligand of the hull gets its arrow; none exists before the hull.
describe("change 20: an arrow whose shell ligand becomes eligible later appears then", () => {
  const feFrames = (fourth: (k: number) => Vec3): Frame[] =>
    [0, 1, 2, 3, 4].map((k) => frameAt(k, [[5, 5, 5], [7, 5, 5], [3, 5, 5], [5, 7, 5], fourth(k)]));
  const ELEMENTS = ["Fe", "O", "O", "O", "O"];
  const config = parseSceneConfig({
    cells: { whole_molecules: false },
    motion: { keep_centered: false },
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
    displacements: { enabled: true, shell_of: "0" },
  });
  const VECTORS: VectorMap = { 1: [1, 0, 0], 2: [-1, 0, 0], 3: [0, 1, 0], 4: [0, 0, 1] };
  const fourth = (k: number): Vec3 => (k < 2 ? [5, 5, 9] : [5, 5, 7]);

  it("no arrow is drawn before the fourth ligand joins, and its arrow is drawn from frame 2 on", () => {
    const frames = feFrames(fourth);
    const source = sourceOf(config, ELEMENTS, frames, VECTORS);
    const run = compileRun(source, RUN);
    const arrows = frames.map((_, k) => arrowRefs(sampleAt(run, source, k)));
    expect(arrows[0]).toEqual([]);
    expect(arrows[1]).toEqual([]);
    for (const k of [2, 3, 4]) expect(arrows[k]).toContain("4");
  });

  it("on frame 2 the hull's ligands all get arrows, and the fourth one's arrow is drawn only from there", () => {
    const frames = feFrames(fourth);
    const source = sourceOf(config, ELEMENTS, frames, VECTORS);
    const run = compileRun(source, RUN);
    const doc = sampleAt(run, source, 2);
    expect(arrowRefs(doc)).toEqual(["1", "2", "3", "4"]);
  });

  it("validates on every sampled frame and matches frame k alone (§7)", () => {
    const frames = feFrames(fourth);
    const source = sourceOf(config, ELEMENTS, frames, VECTORS);
    const run = compileRun(source, RUN);
    frames.forEach((_, k) => {
      const sampled = sampleAt(run, source, k);
      expect(validateScene(sampled)).toEqual([]);
      expect(atomRefs(sampled)).toEqual(atomRefs(compileFrame(k, source)));
    });
  });
});

// ---- Change 20c: a bond covered by a hull stays hidden on every frame the hull is drawn ----

// The same Fe and three O's, the fourth O joining on frame 2 (see 20b). The Fe-O bonds are drawn on frames 0 and 1 (no hull
// yet, nothing covers them); from frame 2 the hull covers the center's bonds to its four ligands, so they stay hidden.
describe("change 20: a covered bond stays hidden on every frame the hull is drawn", () => {
  const ELEMENTS = ["Fe", "O", "O", "O", "O"];
  const config = parseSceneConfig({
    cells: { whole_molecules: false },
    motion: { keep_centered: false },
    bonds: [{ a: "Fe", b: "O", match: "elements", min: 0, max: 2.4 }],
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
        hide_covered_bonds: true,
      },
    ],
  });
  const frames = [0, 1, 2, 3, 4].map((k) =>
    frameAt(k, [[5, 5, 5], [7, 5, 5], [3, 5, 5], [5, 7, 5], k < 2 ? [5, 5, 9] : [5, 5, 7]]),
  );

  // A bond joins the center to one of its ligands: its two points are the center's point and a ligand's point.
  function coveredBonds(doc: Scene): number {
    const [center] = doc.polyhedra.map((poly) => poly.center);
    const ligands = new Set(doc.polyhedra.flatMap((poly) => poly.ligands));
    return doc.bonds.filter(
      (bond) =>
        center !== undefined &&
        bond.points.includes(center) &&
        bond.points.some((point) => point !== center && ligands.has(point)),
    ).length;
  }

  it("on frames 0 and 1 the center's bonds to its three ligands are drawn", () => {
    const source = sourceOf(config, ELEMENTS, frames);
    const run = compileRun(source, RUN);
    for (const k of [0, 1]) {
      const doc = sampleAt(run, source, k);
      expect(doc.polyhedra).toHaveLength(0);
      expect(doc.bonds.length).toBeGreaterThan(0);
    }
    expect(sampleAt(run, source, 0).bonds).toHaveLength(3);
  });

  it("from frame 2 on, the hull is drawn and none of the center's bonds to its ligands is", () => {
    const source = sourceOf(config, ELEMENTS, frames);
    const run = compileRun(source, RUN);
    for (const k of [2, 3, 4]) {
      const doc = sampleAt(run, source, k);
      expect(doc.polyhedra).toHaveLength(1);
      expect(coveredBonds(doc)).toBe(0);
    }
  });
});
