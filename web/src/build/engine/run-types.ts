// The run scene (phase-4 contract §5.2, R11.4, R12.2): one document for a whole run. Each record is a record's static
// fields (its key, entity, rule, and an atom point's atom and n or a computed point's members) with its segments: the
// frame runs on which the rest of the record is the same. Pure types; sample.ts turns a frame into a Scene.

import { type StructureKind } from "@/build/schemes/structure-kind";
import { type Frame } from "@/core/model/frames";
import { type Vec3 } from "@/core/model/ids";
import {
  type Arrow,
  type Atom,
  type Bond,
  type Cluster,
  type Point,
  type Polyhedron,
  type Rules,
  type Topology,
} from "@/core/model/scene";
import { type CellBox, type Material } from "@/core/model/scene-shapes";
import { type AtomImage } from "./types";
import { type Window } from "./window";

// Omit over each member of a union, so a bond's one-material and two-material forms both keep their fields.
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

// One frame run of a record and the record's payload on those frames (R11.4): the fields that vary by frame.
export interface RunSegment<Payload> {
  run: SegmentRun;
  payload: Payload;
}

// The frames a segment covers: [start, end), or from `start` to the run's frame count, whatever later pushes make it, when `end` is
// null (R51.1: an open segment). A segment that closed exactly at the frame count has that number, never null.
export interface SegmentRun {
  start: number;
  end: number | null;
  // The initial length of a streamed bond segment, used by dash and dot placement.
  firstLength?: number;
}

// A point's payload leaves out its position and fraction, which the sampler computes from the frame.
export type PointPayload = Omit<Point, "key" | "position" | "fractional">;

// An atom point has its atom and shift n (`image`); a computed point (a cluster's centroid) has its members' point keys.
export interface RunPoint {
  key: string;
  image: AtomImage | null;
  members: string[];
  segments: RunSegment<PointPayload>[];
}

type DrawingStyle = { hidden?: true };

export interface SiteBringers {
  bonds: number[];
  polyhedra: number[];
  shell: boolean;
}

export interface RunAtom {
  key: string;
  segments: RunSegment<Omit<Atom, "key"> & DrawingStyle & { bringers?: SiteBringers }>[];
}

export interface RunBond {
  key: string;
  entity: string;
  rule: number;
  segments: RunSegment<DistributiveOmit<Bond, "key" | "entity" | "rule"> & DrawingStyle>[];
}

export type HullPayload = Omit<Polyhedron, "key" | "entity" | "rule"> & { covers?: true };

export interface RunPolyhedron {
  key: string;
  entity: string;
  rule: number;
  segments: RunSegment<HullPayload>[];
}

export interface RunCluster {
  key: string;
  entity: string;
  rule: number;
  segments: RunSegment<Omit<Cluster, "key" | "entity" | "rule">>[];
}

export interface RunArrow {
  key: string;
  entity: string;
  segments: RunSegment<Omit<Arrow, "key" | "entity">>[];
}

export interface RunTopology {
  key: string;
  segments: RunSegment<Omit<Topology, "key">>[];
}

// The run's header: what every frame shares. The window and the open-axis kinds in it recompute the display box (§2).
export interface RunHeader {
  rules: Rules;
  materials: Record<string, Material>;
  // Null when the file has a cell; else the reader's made-up box for the whole run (§2, R8).
  made_up_box: CellBox | null;
  source_comment: string;
  window: Window;
  // Each bond rule's reach, one per rules.bonds entry: its max_distance grown by the hysteresis, the longest a bond of the rule
  // is drawn at (R35.2). A slot layout reserves its dash and dot counts from it.
  bondReach: number[];
  // The messages the stages raised over the run, each once, in the order they were first raised.
  warnings: string[];
}

// The whole run. Per-frame arrays are flat over the frames: `lattice` 9 numbers a frame (row-major, rows are the cell
// vectors), `origin` 3, `translation` (t(k), the keep-centered translation in fractions) 3.
export interface RunScene extends RunHeader {
  frameCount: number;
  lattice: Float64Array;
  origin: Float64Array;
  translation: Float64Array;
  points: RunPoint[];
  topologies: RunTopology[];
  atoms: RunAtom[];
  bonds: RunBond[];
  polyhedra: RunPolyhedron[];
  clusters: RunCluster[];
  arrows: RunArrow[];
}

// The frames a sample reads: each atom's fraction on each frame comes from the normalized frame's positions (R11.8).
export type RunFrames = readonly Frame[];
export type SampleFrames = Pick<RunFrames, "at">;

// The segment of a record that covers frame k, or null when the record is absent on k.
export function segmentAt<Payload>(segments: readonly RunSegment<Payload>[], k: number): RunSegment<Payload> | null {
  return (
    segments.find((segment) => segment.run.start <= k && (segment.run.end === null || k < segment.run.end)) ?? null
  );
}

// The translation t(k) of frame k from the run's flat array.
export function translationAt(run: RunScene, k: number): Vec3 {
  return [run.translation[3 * k], run.translation[3 * k + 1], run.translation[3 * k + 2]];
}

// The file-head context shared by every fragment.
export type RunStreamHeader = Pick<RunHeader, "rules" | "bondReach" | "made_up_box" | "source_comment" | "window"> & {
  kind: StructureKind;
};

// The frame columns added by a new piece, and the run's frame count after it.
export type RangeFrames = Pick<
  RunScene,
  "frameCount" | "lattice" | "origin" | "translation" | "warnings" | "materials"
>;

// The run before its first frame: the header's fields and nothing else.
export function runOf({
  rules,
  bondReach,
  made_up_box,
  source_comment,
  window,
}: Omit<RunStreamHeader, "kind">): RunScene {
  return {
    rules,
    bondReach,
    made_up_box,
    source_comment,
    window,
    materials: {},
    warnings: [],
    frameCount: 0,
    lattice: new Float64Array(0),
    origin: new Float64Array(0),
    translation: new Float64Array(0),
    points: [],
    topologies: [],
    atoms: [],
    bonds: [],
    polyhedra: [],
    clusters: [],
    arrows: [],
  };
}
