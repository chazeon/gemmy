// The merge of per-frame documents into the run scene (phase-4 contract §5.2, R11.4, R13.1 and 2) on hand-built frames: a
// bond on two frames, an arrow whose anchor flips, a polyhedron whose occurrence changes, the materials, the static and key
// checks, and the round trip through sampleRun.
import { describe, expect, it } from "vitest";
import { type RunFrames } from "@/build/engine/run-types";
import { sampleRun } from "@/build/engine/sample";
import { type End, type FrameDraft } from "@/build/engine/style-facts";
import { type FrameCell, fractionsOf, fromAxes, placedPosition } from "@/build/engine/transform";
import { displayBox, type Window } from "@/build/engine/window";
import { type LatticeRows } from "@/build/rules/lattice";
import { flatLattice } from "@/core/geom/lattice";
import { type Frame } from "@/core/model/frames";
import { type Vec3 } from "@/core/model/ids";
import {
  type Arrow,
  type Atom,
  type Bond,
  type Cluster,
  type Point,
  type Polyhedron,
  type Scene,
  type Topology,
  validateScene,
} from "@/core/model/scene";
import { type Material } from "@/core/model/scene-shapes";
import { SCENE_SCHEMA_VERSION } from "@/core/model/scene-version";
import { mergeFrames, type RunInputs } from "../support/oracle/run-assemble";
import { joinRun } from "../support/whole-run-style";

const CUBE = flatLattice([
  [10, 0, 0],
  [0, 10, 0],
  [0, 0, 10],
]);
const ROWS: LatticeRows = [
  [10, 0, 0],
  [0, 10, 0],
  [0, 0, 10],
];
const WINDOW: Window = { low: [0, 0, 0], high: [1, 1, 1], kinds: ["periodic", "periodic", "periodic"] };
const RULES = { bonds: ["a-b"], polyhedra: ["X"], clusters: [null] };
const TRANSLATIONS: Vec3[] = [
  [0, 0, 0],
  [0.05, 0, 0],
  [0, 0.1, 0],
];
const MATERIAL: Material = {
  type: "plain",
  base_color: [1, 1, 1, 1],
  roughness: 0.5,
  metallic: 0,
  alpha: 1,
};
const MATERIALS: Record<string, Material> = {
  atom: MATERIAL,
  bond: { ...MATERIAL, base_color: [0.5, 0.5, 0.5, 1] },
  arrow: { ...MATERIAL, base_color: [1, 0, 0, 1] },
  poly: { ...MATERIAL, base_color: [0, 0, 1, 1] },
  cluster: { ...MATERIAL, base_color: [0, 1, 0, 1] },
};
const A0 = "0@0,0,0";
const A1 = "1@0,0,0";
const A2 = "2@0,0,0";
const BOND = `${A0}|${A1}|0`;
const ARROW = `${A1}|0`;
const CLUSTER = `0|${A1}|${A2}`;
const CENTROID = `c:${CLUSTER}`;

// Frame k of three atoms in a cubic cell; atom 1 moves with k so positions differ between frames.
function frame(k: number): Frame {
  const fractions = Float32Array.from([0, 0, 0, 0.2 + 0.1 * k, 0.2, 0.2, 0.6, 0.6, 0.6]);
  return {
    index: k,
    cell: { lattice: CUBE, origin: new Float64Array(3) },
    rawPbc: [true, true, true],
    timestep: null,
    positions: { fractions, imageFlags: new Int32Array(9) },
  };
}

const FRAMES: Frame[] = [0, 1, 2].map(frame);

// A frame's position of an atom: (p + n + t) · L with the frame's own fraction.
function atomPosition(f: Frame, atom: number, translation: Vec3): Vec3 {
  const { fractions, imageFlags } = f.positions;
  const fraction = fromAxes((axis) => fractions[3 * atom + axis] + imageFlags[3 * atom + axis]);
  const cell: FrameCell = { lattice: f.cell.lattice, translation };
  return placedPosition(fraction, [0, 0, 0], cell);
}

interface Extras {
  bonds?: Bond[];
  arrows?: Arrow[];
  polyhedra?: Polyhedron[];
  clusters?: Cluster[];
  topologies?: Topology[];
}

// The document of frame k: the three atoms always, the centroid of each cluster, and the given records. Built from the
// frame's own positions, so the sampler's recomputed positions match.
function documentOf(k: number, extras: Extras): Scene {
  const f = FRAMES[k];
  const translation = TRANSLATIONS[k];
  const lattice = f.cell.lattice;
  const positions = new Map<string, Vec3>();
  const points: Point[] = [0, 1, 2].map((atom) => {
    const key = `${atom}@0,0,0`;
    const position = atomPosition(f, atom, translation);
    positions.set(key, position);
    return { key, element: "C", position, fractional: fractionsOf(position, lattice), ref: `${atom}` };
  });
  for (const cluster of extras.clusters ?? []) {
    const members = cluster.members.map((member) => positions.get(member) as Vec3);
    const position = fromAxes((axis) => members.reduce((sum, p) => sum + p[axis], 0) / members.length);
    points.push({ key: cluster.centroid, element: "", position, fractional: fractionsOf(position, lattice), ref: "" });
  }
  const atoms: Atom[] = [0, 1, 2].map((atom) => ({
    key: `${atom}@0,0,0`,
    point: `${atom}@0,0,0`,
    radius: 0.5,
    material: "atom",
  }));
  const bonds = extras.bonds ?? [];
  const arrows = extras.arrows ?? [];
  const polyhedra = extras.polyhedra ?? [];
  const clusters = extras.clusters ?? [];
  const used = new Set<string>([
    ...atoms.map((atom) => atom.material),
    ...bonds.flatMap((bond) => ("material" in bond ? [bond.material] : bond.materials)),
    ...[...arrows, ...polyhedra, ...clusters].map((record) => record.material),
  ]);
  const visible = atoms.map((atom) => fractionsOf(positions.get(atom.key) as Vec3, lattice));
  const materials = Object.fromEntries([...used].map((id) => [id, MATERIALS[id]]));
  return {
    schema_version: SCENE_SCHEMA_VERSION,
    cell: { origin: [0, 0, 0], vectors: ROWS },
    origin: [0, 0, 0],
    display_box: displayBox(WINDOW, ROWS, visible),
    made_up_box: null,
    source_comment: "",
    rules: RULES,
    materials,
    points,
    topologies: extras.topologies ?? [],
    atoms,
    bonds,
    polyhedra,
    clusters,
    arrows,
  };
}

const bond: Bond = {
  key: BOND,
  entity: "0|1|0,0,0|0",
  points: [A0, A1],
  rule: 0,
  radius: 0.1,
  line_style: "solid",
  material: "bond",
};

function arrow(anchor: "tail" | "tip"): Arrow {
  return {
    key: ARROW,
    entity: "1|0",
    point: A1,
    vector: [0, 0, 1],
    mode: "arrow",
    anchor,
    radius: 0.1,
    material: "arrow",
  };
}

// The polyhedron's occurrence: its key's epoch and hull part name it, and its own topology follows the key.
function polyhedron(epoch: number): { record: Polyhedron; topology: Topology } {
  const key = `${A0}|0|${epoch}|0`;
  return {
    record: {
      key,
      entity: "0|0",
      name: "X",
      center: A0,
      ligands: [A1, A2],
      rule: 0,
      topology: `t:${key}`,
      mode: "topology_adaptive",
      material: "poly",
    },
    topology: { key: `t:${key}`, kind: "hull", points: [A1, A2], faces: [] },
  };
}

const CLUSTER_RECORD: Cluster = {
  key: CLUSTER,
  entity: CLUSTER,
  members: [A1, A2],
  centroid: CENTROID,
  rule: 0,
  topology: `t:${CLUSTER}`,
  material: "cluster",
};
const CLUSTER_TOPOLOGY: Topology = { key: `t:${CLUSTER}`, kind: "hull", points: [A1, A2], faces: [] };

// Frame 0 and 2 carry the bond, frame 0 and 1 the polyhedron's first occurrence, frame 2 its second (the epoch changes), and
// the arrow's anchor is the tail on frames 0 and 1 and the tip on frame 2.
function runDocuments(): Scene[] {
  const poly0 = polyhedron(0);
  const poly1 = polyhedron(1);
  const cluster = { clusters: [CLUSTER_RECORD], topologies: [CLUSTER_TOPOLOGY] };
  return [
    documentOf(0, {
      ...cluster,
      bonds: [bond],
      arrows: [arrow("tail")],
      polyhedra: [poly0.record],
      topologies: [CLUSTER_TOPOLOGY, poly0.topology],
    }),
    documentOf(1, {
      ...cluster,
      arrows: [arrow("tail")],
      polyhedra: [poly0.record],
      topologies: [CLUSTER_TOPOLOGY, poly0.topology],
    }),
    documentOf(2, {
      ...cluster,
      bonds: [bond],
      arrows: [arrow("tip")],
      polyhedra: [poly1.record],
      topologies: [CLUSTER_TOPOLOGY, poly1.topology],
    }),
  ];
}

const INPUTS: RunInputs = {
  rules: RULES,
  bondReach: [10],
  made_up_box: null,
  source_comment: "",
  window: WINDOW,
  translation: Float64Array.from(TRANSLATIONS.flat()),
  warnings: [],
  kind: "crystal",
};

// A document with one fact for each of its records: every end is a carbon, the same on every frame, unless a test changes it.
function draftOf(doc: Scene, element = "C"): FrameDraft {
  const end = { element, label: element };
  return {
    doc,
    facts: {
      atoms: new Map(doc.atoms.map((record) => [record.key, { end }])),
      bonds: new Map(doc.bonds.map((record) => [record.key, { rule: record.rule, ends: [end, end] as [End, End] }])),
      polyhedra: new Map(
        doc.polyhedra.map((record) => [
          record.key,
          { rule: record.rule, center: end, ligands: [end], fallback: element, ghost: false },
        ]),
      ),
      clusters: new Map(
        doc.clusters.map((record) => [
          record.key,
          { rule: record.rule, members: [end], fallback: element, ghost: false },
        ]),
      ),
      arrows: new Map(doc.arrows.map((record) => [record.key, { end }])),
    },
  };
}

const merge = (docs: Scene[]) =>
  mergeFrames(
    docs.map((doc) => draftOf(doc)),
    FRAMES,
    INPUTS,
  );

const at = (start: number, end: number) => ({ start, end });

describe("mergeFrames", () => {
  it("gives a bond present on frames 0 and 2 two segments", () => {
    const run = merge(runDocuments());
    const merged = run.bonds.find((record) => record.key === BOND);
    expect(run.bonds).toHaveLength(1);
    expect(merged?.segments.map((segment) => segment.run)).toEqual([
      { ...at(0, 1), firstLength: expect.closeTo(Math.sqrt(12), 6) },
      { ...at(2, 3), firstLength: expect.closeTo(Math.sqrt(24), 6) },
    ]);
    expect(merged?.entity).toBe("0|1|0,0,0|0");
  });

  it("keeps an arrow under one key with a segment for each anchor", () => {
    const run = merge(runDocuments());
    const merged = run.arrows.find((record) => record.key === ARROW);
    expect(run.arrows).toHaveLength(1);
    expect(merged?.segments.map((segment) => [segment.run, segment.payload.anchor])).toEqual([
      [at(0, 2), "tail"],
      [at(2, 3), "tip"],
    ]);
  });

  it("gives a polyhedron whose occurrence changes two keys", () => {
    const run = merge(runDocuments());
    expect(run.polyhedra.map((record) => record.key)).toEqual([`${A0}|0|0|0`, `${A0}|0|1|0`]);
    expect(run.polyhedra.map((record) => record.segments.map((segment) => segment.run))).toEqual([
      [at(0, 2)],
      [at(2, 3)],
    ]);
    expect(run.polyhedra.map((record) => record.entity)).toEqual(["0|0", "0|0"]);
  });

  it("unites the materials, each id once", () => {
    const run = merge(runDocuments());
    expect(Object.keys(run.materials).sort()).toEqual(["arrow", "atom", "bond", "cluster", "poly"]);
  });

  it("throws, naming the key, when a static field differs between frames", () => {
    const docs = runDocuments();
    docs[2] = { ...docs[2], bonds: [{ ...bond, entity: "0|1|1,0,0|0" }] };
    expect(() => merge(docs)).toThrow(BOND);
  });

  it("throws, naming the key, when a frame repeats an instance key", () => {
    const docs = runDocuments();
    docs[0] = { ...docs[0], atoms: [...docs[0].atoms, docs[0].atoms[0]] };
    expect(() => merge(docs)).toThrow(`atom "${A0}" appears twice on frame 0`);
  });

  it("throws when one material id names two definitions", () => {
    const docs = runDocuments();
    docs[1] = { ...docs[1], materials: { ...docs[1].materials, atom: { ...MATERIAL, alpha: 0.5 } } };
    expect(() => merge(docs)).toThrow('material "atom" names two definitions');
  });

  it("splits a segment where the style facts change, though the payload is the same, and the join puts it back (R27.3)", () => {
    const docs = runDocuments();
    // Every record's element changes on frame 2: the facts differ there, the payload does not.
    const drafts = docs.map((doc, k) => draftOf(doc, k === 2 ? "N" : "C"));
    const run = mergeFrames(drafts, FRAMES, INPUTS);
    const atom = run.atoms.find((record) => record.key === A0);
    expect(atom?.segments.map((segment) => segment.run)).toEqual([at(0, 2), at(2, 3)]);
    expect(atom?.segments.map((segment) => segment.facts.end.element)).toEqual(["C", "N"]);
    expect(
      joinRun(run)
        .atoms.find((record) => record.key === A0)
        ?.segments.map((segment) => segment.run),
    ).toEqual([at(0, 3)]);
  });

  it("round-trips: sampling each frame gives that frame's document", () => {
    const docs = runDocuments();
    const run = joinRun(merge(docs));
    const frames: RunFrames = FRAMES;
    docs.forEach((doc, k) => {
      expect(validateScene(doc)).toEqual([]);
      const sampled = sampleRun(run, frames, { topologyRevision: 0, styleRevision: 0, k, alphaEff: 0 });
      expect(withoutPositions(sampled)).toEqual(withoutPositions(doc));
      sampled.points.forEach((point, i) => {
        const expected = doc.points[i];
        expect(point.key).toBe(expected.key);
        for (const axis of [0, 1, 2]) {
          expect(point.position[axis]).toBeCloseTo(expected.position[axis], 9);
          expect(point.fractional[axis]).toBeCloseTo(expected.fractional[axis], 9);
        }
      });
    });
  });
});

// A document without its points' positions and fractions, which the sampler recomputes and the test checks apart.
function withoutPositions(doc: Scene): Scene {
  return {
    ...doc,
    points: doc.points.map(({ position: _position, fractional: _fractional, ...point }) => point as Point),
  };
}
