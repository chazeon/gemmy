import { type RunScene, type RunSegment } from "@/build/engine/run-types";
import { type AtomImage } from "@/build/engine/types";
import { type RangeCollection, type RangePayload, type RangeRecord } from "@/build/motion/run-protocol";
import { type Growable } from "@/core/lib/growable";
import { type PublicationStore } from "./exact-store";
import { type Form } from "./forms";
import { type InstanceShape, type PieceGate } from "./slot-forms";
import { type FaceSet } from "./slot-refs";
import { type Boundaries } from "./slot-watch";

// The collections a drawn record belongs to: a slot's owner is a record of one of these (its mesh group is keyed by it, R37.3).
export type Collection = "atoms" | "bonds" | "arrows" | "polyhedra" | "clusters";

export interface SlotCursor {
  at(frame: number): RunSegment<readonly string[]> | null;
}

interface Segments {
  cursor: SlotCursor;
}

// A record whose slots read its segments. `stamp` is the visibility pass that last looked at it (slot-visibility.ts).
export interface Owner extends Segments {
  key: string;
  collection: Collection;
  stamp: number;
  slots: number[];
}

export interface SolidOwner extends Owner {
  topology: string;
}

export interface TopologyOwner extends Segments {
  key: string;
  faceSets: Map<string, FaceSet & { corners: Int32Array }>;
}

export interface PointRecord extends Segments {
  key: string;
  image: AtomImage | null;
  members: number[];
}

// A mesh group of instances: one collection, shape and material. Its matrices are the layout's buffer, and `slots` gives the layout
// slot of each matrix, so an instance id names its slot.
export interface InstanceGroupKey {
  collection: Collection;
  shape: InstanceShape;
  material: string;
}

export interface InstanceGroup extends InstanceGroupKey {
  count: number; // the instances so far
  refs: Growable<Float32Array>; // INSTANCE_REF_FLOATS an instance, written once
  live: Growable<Float32Array>; // LIVE_FLOATS an instance, written by the visibility
  matrices: Growable<Float32Array>; // 16 an instance, the CPU path's: made on demand by slot-update.ts
  slots: number[]; // the layout slot of each instance
}

// A solid group's buffers: for each triangle corner, the references of its triangle and its meta, and for each edge end, the edge's
// references and meta. The CPU path's own (positions, normals, edges, three numbers a vertex) are made on demand by slot-update.ts.
export interface SolidGroup {
  collection: Collection;
  material: string;
  vertexCount: number; // the triangle corners so far
  edgeCount: number; // the edges so far (two vertices each)
  cornerRefs: Growable<Float32Array>;
  meta: Growable<Float32Array>;
  edgeRefs: Growable<Float32Array>;
  edgeMeta: Growable<Float32Array>;
  positions: Growable<Float32Array>;
  normals: Growable<Float32Array>;
  edges: Growable<Float32Array>;
  slots: number[]; // the current layout slot of each buffer region, or -1 while free
  slotStarts: number[];
  free: Map<string, { cell: number; edgeFirst: number }[]>;
}

// A computed point: a cluster's centroid, which has a texel after the atoms in the positions texture.
export interface Centroid {
  point: number; // the layout's point index
  members: number[]; // the point indices of the atom points whose positions it averages
}

export interface InstanceSlot {
  readonly kind: "instance";
  readonly owner: string;
  readonly collection: Collection;
  readonly variant: string;
  readonly group: number; // an index into the layout's instance groups
  readonly index: number; // the matrix slot in that group
  readonly form: Form;
  readonly gate?: PieceGate; // a reserved piece of a bond: drawn only where its gate takes the bond's count on the frame
  readonly cursor: SlotCursor;
}

export interface SolidSlot {
  readonly kind: "solid";
  readonly owner: string;
  readonly collection: Collection;
  readonly variant: string; // the material
  readonly faceKey: string;
  readonly group: number; // an index into the layout's solid groups
  cell: number; // the backing region while active, or -1
  first: number; // the first vertex in the group's buffers
  readonly vertexCount: number;
  edgeFirst: number; // the first edge in the group's buffers
  readonly edgeCount: number;
  readonly corners: Int32Array; // the point index of each vertex
  readonly points: Int32Array; // the point index of each local corner of the face set (the faces index these)
  readonly faces: [number, number, number][]; // the face set's triangles, over the local corners
  readonly edgeEnds: Int32Array; // the point indices of each edge's two ends
  readonly edgeCorners: Int32Array; // the two local corners of each edge
  readonly cursor: SlotCursor;
  readonly faceCursor: SlotCursor;
}

export type Slot = InstanceSlot | SolidSlot;

export interface SlotTable<K extends RangeCollection> {
  length: number;
  record(index: number): RangeRecord<K>;
  spans(index: number): Iterable<RunSegment<RangePayload<K>>>;
}

export type SlotTables = { [K in RangeCollection]: SlotTable<K> };

export interface SlotLayout {
  readonly styleRevision: number;
  // The run the layout draws, as its store's view at the last grow (the store's records and per-frame arrays, not copies).
  run: RunScene;
  // Grows the layout by a delta the store has just applied: the new points, records and variants get slots, and the segments are
  // written. Points and topologies go first, since the solids and the instances read their indices and faces.
  build(store: PublicationStore, tables: SlotTables): Generator<void>;
  readonly ranged: boolean;
  source?: PublicationStore;
  readonly looks: WeakMap<object, readonly string[]>;
  nextFace: number;
  packedBytes?: number;
  readonly points: PointRecord[];
  readonly pointIndex: Map<string, number>;
  // Three numbers a point, the CPU path's: made on demand by slot-update.ts.
  readonly positions: Growable<Float64Array>;
  readonly atoms: Map<string, Owner>;
  readonly bonds: Map<string, Owner>;
  readonly arrows: Map<string, Owner>;
  readonly solids: Map<string, SolidOwner>;
  readonly topologies: Map<string, TopologyOwner>;
  readonly pointRefs: Growable<Float32Array>;
  // The computed points, in the order of their texels after the atoms.
  readonly centroids: Centroid[];
  readonly slots: Slot[];
  // The slots of each atom's sphere, for the display box.
  readonly atomSpheres: number[];
  // Where records' segments start and end (slot-watch.ts), and the records a delta touched since the visibility last looked.
  readonly watch: Boundaries<Owner>;
  readonly touched: Set<Owner>;
  // The frame the slots' drawn state was last brought to (slot-visibility.ts), or null before the first.
  shownAt: number | null;
  // Whether each slot is drawn on the frame the last update drew (its geometry is zero where it is not).
  readonly shown: boolean[];
  readonly instanceGroups: InstanceGroup[];
  readonly instanceGroupIndex: Map<string, number>;
  readonly solidGroups: SolidGroup[];
  readonly solidGroupIndex: Map<string, number>;
  readonly cellOutline: Float32Array;
  readonly displayOutline: Float32Array;
}
