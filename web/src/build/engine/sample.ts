import { segmentAt } from "@/build/engine/run-types";
// Sampling a run (phase-4 contract §5.2, §6.4, R11.8 to 9, R12.7, R13.2 and 4): the one frame a committed sample shows, as a
// document. Pure: the run and the frames in, a Scene out.

import { type LatticeRows } from "@/build/rules/lattice";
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
} from "@/core/model/scene";
import { type CellBox } from "@/core/model/scene-shapes";
import { SCENE_SCHEMA_VERSION } from "@/core/model/scene-version";
import { installedCoverage } from "./coverage";
import { type RunScene, type RunSegment, type SampleFrames, translationAt } from "./run-types";
import {
  type FrameCell,
  fractionsOf,
  fromAxes,
  interpolateLattice,
  interpolateVector,
  placedPosition,
} from "./transform";
import { type AtomImage, type CommittedSample } from "./types";
import { displayBox } from "./window";

// The value of a per-frame quantity at the sample: frame k, or the interval from k to k+1 at alpha. A stepping interval has
// alpha 0 (effectiveSample), so it never reads frame k+1.
function atSample<T>(k: number, alpha: number, read: (frame: number) => T, mix: (from: T, to: T, t: number) => T): T {
  return alpha === 0 ? read(k) : mix(read(k), read(k + 1), alpha);
}

// A frame's cell rows: the lattice's three rows, each a cell vector.
export function rowsOf(lattice: Float64Array): LatticeRows {
  return [0, 1, 2].map((row) => [lattice[3 * row], lattice[3 * row + 1], lattice[3 * row + 2]] as Vec3) as LatticeRows;
}

// An atom's fraction on a frame, unwrapped: the wrapped fraction plus its image flags (the basis n is counted in, §2, R11.6).
function unwrappedFraction(frame: Frame, atom: number): Vec3 {
  const { fractions, imageFlags } = frame.positions;
  return fromAxes((axis) => fractions[3 * atom + axis] + imageFlags[3 * atom + axis]);
}

// A computed point (a cluster's centroid) sits at the mean of its members' positions.
export function centroid(points: readonly Vec3[]): Vec3 {
  return fromAxes((axis) => points.reduce((sum, point) => sum + point[axis], 0) / points.length);
}

// The cell a sample shows: the lattice and t(k) at frame k, or interpolated to k+1 at alpha.
export function sampledCell(run: RunScene, sample: CommittedSample, frames: SampleFrames): FrameCell {
  const { k, alphaEff: alpha, recordsK } = sample;
  return {
    lattice: atSample(
      k,
      alpha,
      (frame) =>
        recordsK === undefined ? run.lattice.subarray(9 * frame, 9 * frame + 9) : frames.at(frame)!.cell.lattice,
      interpolateLattice,
    ),
    translation:
      recordsK === undefined
        ? atSample(k, alpha, (frame) => translationAt(run, frame), interpolateVector)
        : translationAt(run, recordsK),
  };
}

// An atom point's position at a sample: (p + n + t) · L, with p interpolated between the frames at alpha.
export function atomPointPosition(
  image: AtomImage,
  frames: SampleFrames,
  sample: CommittedSample,
  cell: FrameCell,
): Vec3 {
  const { k, alphaEff: alpha } = sample;
  const fraction = atSample(k, alpha, (frame) => unwrappedFraction(frames.at(frame)!, image.atom), interpolateVector);
  return placedPosition(fraction, image.n, cell);
}

// The display box of a sample: the window over the cell's rows, following the visible atoms on an uncut open axis (R11.9).
export function sampledBox(run: RunScene, lattice: Float64Array, visible: readonly Vec3[]): CellBox {
  return displayBox(run.window, rowsOf(lattice), visible);
}

// The records of one collection present on frame k, each built from its payload on that frame.
function sampleRecords<R extends { segments: RunSegment<unknown>[] }, T>(
  records: readonly R[],
  k: number,
  build: (record: R, payload: R["segments"][number]["payload"]) => T | null,
): T[] {
  const out: T[] = [];
  for (const record of records) {
    const segment = segmentAt(record.segments, k);
    if (segment === null) continue;
    const value = build(record, segment.payload as R["segments"][number]["payload"]);
    if (value !== null) out.push(value);
  }
  return out;
}

// The materials a document's records use (R13.2): the ids of every atom, bond, polyhedron, cluster and arrow it holds.
function usedMaterials(doc: Pick<Scene, "atoms" | "bonds" | "polyhedra" | "clusters" | "arrows">): Set<string> {
  const used = new Set<string>();
  for (const atom of doc.atoms) used.add(atom.material);
  for (const bond of doc.bonds) for (const id of "material" in bond ? [bond.material] : bond.materials) used.add(id);
  for (const record of [...doc.polyhedra, ...doc.clusters, ...doc.arrows]) used.add(record.material);
  return used;
}

// The document of the run at a committed sample (§6.4): the records whose segments contain k with that segment's payload.
// Positions are (p + n + t) · L at the sample's alpha; a computed point is its members' centroid; the cell and the origin
// are the effective sample's; the display box follows the atoms on an uncut open axis (R11.9).
type SampleVisibility = (
  collection: "points" | "atoms" | "bonds" | "polyhedra" | "clusters" | "arrows",
  key: string,
) => boolean;

export function sampleRun(
  run: RunScene,
  frames: SampleFrames,
  sample: CommittedSample & { hidden?: SampleVisibility },
): Scene {
  const k = sample.recordsK ?? sample.k;
  const cell = sampledCell(run, sample, frames);
  const lattice = cell.lattice;

  // Atom points first: a computed point's centroid reads its members' positions.
  const positions = new Map<string, Vec3>();
  for (const point of run.points) {
    if (!point.image || !segmentAt(point.segments, k)) continue;
    positions.set(point.key, atomPointPosition(point.image, frames, sample, cell));
  }
  for (const point of run.points) {
    if (point.image || !segmentAt(point.segments, k)) continue;
    positions.set(point.key, centroid(point.members.map((member) => positions.get(member) as Vec3)));
  }

  const points: Point[] = sampleRecords(run.points, k, (point, payload) => {
    if (sample.hidden?.("points", point.key)) return null;
    const position = positions.get(point.key) as Vec3;
    return { key: point.key, ...payload, position, fractional: fractionsOf(position, lattice) };
  });
  const { hidden } = sample;
  const coverage = hidden === undefined ? installedCoverage(run.polyhedra, k) : undefined;
  const atoms: Atom[] = sampleRecords(run.atoms, k, (atom, { hidden: installed, bringers: _bringers, ...payload }) =>
    (hidden === undefined ? installed || coverage!.atom(payload.point) : hidden("atoms", atom.key))
      ? null
      : { key: atom.key, ...payload },
  );
  const bonds = sampleRecords(run.bonds, k, (bond, { hidden: installed, ...payload }) =>
    (hidden === undefined ? installed || coverage!.bond(...payload.points) : hidden("bonds", bond.key))
      ? null
      : ({ key: bond.key, entity: bond.entity, rule: bond.rule, ...payload } as Bond),
  );
  const polyhedra: Polyhedron[] = sampleRecords(run.polyhedra, k, (record, { covers: _covers, ...payload }) =>
    hidden?.("polyhedra", record.key)
      ? null
      : { key: record.key, entity: record.entity, rule: record.rule, ...payload },
  );
  const clusters: Cluster[] = sampleRecords(run.clusters, k, (record, payload) =>
    hidden?.("clusters", record.key) ? null : { key: record.key, entity: record.entity, rule: record.rule, ...payload },
  );
  const arrows: Arrow[] = sampleRecords(run.arrows, k, (arrow, payload) =>
    hidden?.("arrows", arrow.key) ? null : { key: arrow.key, entity: arrow.entity, ...payload },
  );
  const usedTopologies = new Set([...polyhedra, ...clusters].map((record) => record.topology));
  const topologies: Topology[] = sampleRecords(run.topologies, k, (topology, payload) =>
    hidden !== undefined && !usedTopologies.has(topology.key) ? null : { key: topology.key, ...payload },
  );

  // The window's visible fractions: the atoms with a sphere on this sample (R11.9); a point with no atom record does not count.
  const visible = atoms.map((atom) => fractionsOf(positions.get(atom.key) as Vec3, lattice));
  const used = usedMaterials({ atoms, bonds, polyhedra, clusters, arrows });
  const materials = Object.fromEntries(Object.entries(run.materials).filter(([id]) => used.has(id)));

  const origin = fromAxes((axis) =>
    sample.recordsK === undefined ? run.origin[3 * k + axis] : frames.at(sample.k)!.cell.origin[axis],
  );
  const rows = rowsOf(lattice);
  return {
    schema_version: SCENE_SCHEMA_VERSION,
    cell: { origin: [0, 0, 0], vectors: rows },
    origin,
    display_box: sampledBox(run, lattice, visible),
    made_up_box: run.made_up_box,
    source_comment: run.source_comment,
    rules: run.rules,
    materials,
    points,
    topologies,
    atoms,
    bonds,
    polyhedra,
    clusters,
    arrows,
  };
}
