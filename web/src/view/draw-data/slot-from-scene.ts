// A Scene as a one-frame run (phase-4 contract decision 5, R24): the static page draws a document through the same layout and
// update as a run, with one segment [0, 1) per record. The frame's fractions are each atom's fraction less its image shift, so the
// sampler's point positions are the document's; the window's cut bounds are the display box's, so the sampler's display box is
// the document's. Pure: the document in, a run and its frame out.
import { type RunScene, type RunSegment } from "@/build/engine/run-types";
import { fractionsOf } from "@/build/engine/transform";
import { type AtomImage, type Run } from "@/build/engine/types";
import { flatLattice } from "@/core/geom/lattice";
import { type Frame } from "@/core/model/frames";
import { type Vec3 } from "@/core/model/ids";
import { type Bond, type Point, type Scene } from "@/core/model/scene";
import { type CellBox } from "@/core/model/scene-shapes";

const ONE_FRAME: Run = { start: 0, end: 1 };
const CLUSTER_POINT = "c:";

function wholeFrame<T>(payload: T): RunSegment<T>[] {
  return [{ run: ONE_FRAME, payload }];
}

// An atom point's key is "<atom>@<n0>,<n1>,<n2>" (the grammar of view-free keys: Scene validates it).
function imageOf(key: string): AtomImage {
  const [atom, shift] = key.split("@");
  const [n0, n1, n2] = shift.split(",").map(Number);
  return { atom: Number(atom), n: [n0, n1, n2] as Vec3 };
}

// A computed point is a cluster's centroid: its members are the cluster's.
function membersOf(doc: Scene, key: string): string[] {
  return doc.clusters.find((cluster) => cluster.centroid === key)?.members ?? [];
}

function pointPayloadOf(point: Point) {
  return {
    element: point.element,
    ref: point.ref,
    ...(point.label === undefined ? {} : { label: point.label }),
  };
}

// A bond's payload keeps its one material or its two, as the document has them.
function bondPayloadOf(bond: Bond) {
  const { points, radius, line_style: lineStyle } = bond;
  return "material" in bond
    ? { points, radius, line_style: lineStyle, material: bond.material }
    : { points, radius, line_style: lineStyle, materials: bond.materials };
}

// The window whose cut bounds are the display box: the box's origin in the cell's fractions is the low bound, and each axis's
// vector is the extent along its cell row (cellBox's rule), so the sampler's display box with no uncut axis is the document's.
function windowOf(displayBox: CellBox, rows: Vec3[]): RunScene["window"] {
  const lattice = flatLattice(rows as [Vec3, Vec3, Vec3]);
  const low = fractionsOf(displayBox.origin, lattice);
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const extent = (axis: number) => dot(displayBox.vectors[axis], rows[axis]) / dot(rows[axis], rows[axis]);
  const high: Vec3 = [low[0] + extent(0), low[1] + extent(1), low[2] + extent(2)];
  return { low, high, kinds: ["cut", "cut", "cut"] };
}

function runPointsOf(doc: Scene): RunScene["points"] {
  return doc.points.map((point) => {
    const computed = point.key.startsWith(CLUSTER_POINT);
    return {
      key: point.key,
      image: computed ? null : imageOf(point.key),
      members: computed ? membersOf(doc, point.key) : [],
      segments: wholeFrame(pointPayloadOf(point)),
    };
  });
}

// The frame: each atom's fraction is its point's fractional position less the image shift n, with no unwrapping.
function frameOf(doc: Scene): Frame {
  const atoms = doc.points.filter((point) => !point.key.startsWith(CLUSTER_POINT)).map((point) => imageOf(point.key));
  const atomCount = Math.max(0, ...atoms.map((image) => image.atom + 1));
  const fractions = new Float32Array(3 * atomCount);
  for (const point of doc.points) {
    if (point.key.startsWith(CLUSTER_POINT)) continue;
    const { atom, n } = imageOf(point.key);
    for (let axis = 0; axis < 3; axis++) fractions[3 * atom + axis] = point.fractional[axis] - n[axis];
  }
  return {
    index: 0,
    cell: { lattice: flatLattice(doc.cell.vectors as [Vec3, Vec3, Vec3]), origin: new Float64Array(3) },
    rawPbc: [true, true, true],
    timestep: null,
    positions: { fractions, imageFlags: new Int32Array(3 * atomCount) },
  };
}

// The length of a fractional difference, in the cell's vectors (rows).
function lengthOfDelta(delta: number[], vectors: readonly (readonly number[])[]): number {
  const cartesian = [0, 1, 2].map((axis) => delta.reduce((sum, f, row) => sum + f * vectors[row][axis], 0));
  return Math.hypot(...cartesian);
}

// A document has no config to read a reach from, so each rule's reach is the longest of its bonds in the document: a one-frame
// run has no motion, so each bond is drawn at its own length.
function bondReachOfDoc(doc: Scene): number[] {
  const fractional = new Map(doc.points.map((point) => [point.key, point.fractional]));
  return doc.rules.bonds.map((_, rule) =>
    Math.max(
      0,
      ...doc.bonds
        .filter((bond) => bond.rule === rule)
        .map((bond) => {
          const [a, b] = bond.points.map((key) => fractional.get(key) as Vec3);
          return lengthOfDelta(
            a.map((value, axis) => value - b[axis]),
            doc.cell.vectors,
          );
        }),
    ),
  );
}

// The document as a run of one frame, and the frame it is drawn on.
export function oneFrameRunOf(doc: Scene): { run: RunScene; frames: Frame[] } {
  const run: RunScene = {
    frameCount: 1,
    lattice: flatLattice(doc.cell.vectors as [Vec3, Vec3, Vec3]),
    origin: Float64Array.from(doc.origin),
    translation: new Float64Array(3),
    rules: doc.rules,
    bondReach: bondReachOfDoc(doc),
    materials: doc.materials,
    made_up_box: doc.made_up_box,
    source_comment: doc.source_comment,
    warnings: [],
    window: windowOf(doc.display_box, doc.cell.vectors),
    points: runPointsOf(doc),
    topologies: doc.topologies.map(({ key, ...payload }) => ({ key, segments: wholeFrame(payload) })),
    atoms: doc.atoms.map(({ key, point, radius, material }) => ({
      key,
      segments: wholeFrame({ point, radius, material }),
    })),
    bonds: doc.bonds.map((bond) => ({
      key: bond.key,
      entity: bond.entity,
      rule: bond.rule,
      segments: wholeFrame(bondPayloadOf(bond)),
    })),
    polyhedra: doc.polyhedra.map(({ key, entity, rule, ...payload }) => ({
      key,
      entity,
      rule,
      segments: wholeFrame(payload),
    })),
    clusters: doc.clusters.map(({ key, entity, rule, ...payload }) => ({
      key,
      entity,
      rule,
      segments: wholeFrame(payload),
    })),
    arrows: doc.arrows.map(({ key, entity, ...payload }) => ({ key, entity, segments: wholeFrame(payload) })),
  };
  return { run, frames: [frameOf(doc)] };
}
