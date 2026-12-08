// A layout keeps stable slots across a bounded range of trajectory blocks. The store owns the frame records.
import { drawingFrame } from "@/build/engine/drawing-store";
import { type RunScene, runOf, type SegmentRun } from "@/build/engine/run-types";
import { type AtomImage } from "@/build/engine/types";
import { columnsOfRun } from "@/build/motion/column-delta";
import { type RangePayload, type RangeRecord } from "@/build/motion/run-protocol";
import { Growable } from "@/core/lib/growable";
import { ExactStore, type PublicationStore } from "./exact-store";
import { arrowPieces, atomPieces, bondPieces, type Piece } from "./slot-forms";
import { assignLook, ownerOf, pointOf, segmentsOf, writeOwnerSegment } from "./slot-lookup";
import { instanceRefsOf, LIVE_FLOATS, LIVE_INDEX } from "./slot-refs";
import { writeSolids, writeTopologies } from "./slot-solids";
import {
  type InstanceGroupKey,
  type InstanceSlot,
  type Owner,
  type SlotLayout,
  type SlotTable,
  type SlotTables,
} from "./slot-types";
import { Boundaries } from "./slot-watch";

// Twelve edges, two endpoints each, and three coordinates per endpoint.
const OUTLINE_NUMBERS = 12 * 2 * 3;

export function createSlotLayout(
  header: Parameters<typeof runOf>[0],
  styleRevision: number,
  { ranged = false, singleFrame = false } = {},
): SlotLayout {
  const layout: SlotLayout = {
    styleRevision,
    ranged,
    looks: new WeakMap(),
    nextFace: 0,
    run: runOf(header),
    build: (store, tables) => buildSlots(layout, store, tables),
    points: [],
    pointIndex: new Map(),
    positions: new Growable(Float64Array),
    pointRefs: new Growable(Float32Array),
    centroids: [],
    atomSpheres: [],
    watch: new Boundaries(!singleFrame),
    touched: new Set(),
    shownAt: null,
    atoms: new Map(),
    bonds: new Map(),
    arrows: new Map(),
    solids: new Map(),
    topologies: new Map(),
    slots: [],
    shown: [],
    instanceGroups: [],
    instanceGroupIndex: new Map(),
    solidGroups: [],
    solidGroupIndex: new Map(),
    cellOutline: new Float32Array(OUTLINE_NUMBERS),
    displayOutline: new Float32Array(OUTLINE_NUMBERS),
  };
  return layout;
}

export function layoutOfRun(
  run: RunScene,
  styleRevision: number,
  store = new ExactStore(run, drawingFrame()),
): SlotLayout {
  const layout = createSlotLayout(run, styleRevision);
  const tables = store.adopt({ from: 0, to: run.frameCount, publisher: 0, delta: columnsOfRun(run) });
  store.orderWarnings();
  buildLayoutNow(layout, store, tables);
  return layout;
}

// An opening or provisional frame must have all of its layout before the first draw.
export function buildLayoutNow(layout: SlotLayout, store: PublicationStore, tables: SlotTables): void {
  for (const _ of layout.build(store, tables)) {
  }
}

// Adjacent pieces can keep the same slot when their variants and any dash anchor agree.
export function* joinLayout(layout: SlotLayout, frame: number): Generator<void> {
  const store = layout.source!;
  yield* layout.watch.keep(frame, ({ collection, key }) => {
    const left = store.segment(collection, key, frame - 1);
    const right = store.segment(collection, key, frame);
    if (left?.payload !== right?.payload || left?.run.firstLength !== right?.run.firstLength) return true;
    if (left === null || right === null) return false;
    if (collection === "bonds" && left.run.firstLength === undefined && left.run.start !== right.run.start) return true;
    if (collection !== "polyhedra" && collection !== "clusters") return false;
    const { topology } = layout.solids.get(key)!;
    return (
      store.segment("topologies", topology, frame - 1)?.payload !==
      store.segment("topologies", topology, frame)?.payload
    );
  });
}

const NO_MEMBERS: number[] = [];
function* growPoints(layout: SlotLayout, table: SlotTable<"points">): Generator<void> {
  const pending: { index: number; members: readonly string[] }[] = [];
  for (let i = 0; i < table.length; i++) {
    const record = table.record(i);
    let index = layout.pointIndex.get(record.key);
    if (index === undefined) {
      index = layout.points.length;
      layout.pointIndex.set(record.key, index);
      layout.points.push({
        key: record.key,
        image: record.image,
        members: NO_MEMBERS,
        ...segmentsOf(layout, "points", record.key),
      });
      layout.pointRefs.append(refOfPoint(layout, record.image, index));
    }
    if (record.members.length > 0) pending.push({ index, members: record.members });
    yield;
  }
  for (const { index, members } of pending) {
    const point = layout.points[index];
    point.members = members.map((member) => pointOf(layout, member));
    if (point.image === null) layout.centroids.find((centroid) => centroid.point === index)!.members = point.members;
    yield;
  }
}

// The shader finds centroids after the atoms, counting back from -1.
function refOfPoint(layout: SlotLayout, image: AtomImage | null, index: number): number[] {
  if (image !== null) return [image.atom, image.n[0], image.n[1], image.n[2]];
  layout.centroids.push({ point: index, members: [] });
  return [-layout.centroids.length, 0, 0, 0];
}

function instanceGroupOf(layout: SlotLayout, key: InstanceGroupKey): number {
  const id = `${key.collection}|${key.shape}|${key.material}`;
  const known = layout.instanceGroupIndex.get(id);
  if (known !== undefined) return known;
  layout.instanceGroupIndex.set(id, layout.instanceGroups.length);
  layout.instanceGroups.push({
    ...key,
    count: 0,
    refs: new Growable(Float32Array),
    live: new Growable(Float32Array),
    matrices: new Growable(Float32Array),
    slots: [],
  });
  return layout.instanceGroups.length - 1;
}

function ensureInstanceSlot(layout: SlotLayout, owner: Owner, piece: Piece): void {
  if (owner.slots.some((index) => layout.slots[index].variant === piece.variant)) return;
  const group = instanceGroupOf(layout, { collection: owner.collection, shape: piece.shape, material: piece.material });
  const instances = layout.instanceGroups[group];
  const slot: InstanceSlot = {
    kind: "instance",
    owner: owner.key,
    collection: owner.collection,
    variant: piece.variant,
    group,
    index: instances.count,
    form: piece.form,
    gate: piece.gate,
    cursor: owner.cursor,
  };
  instances.count += 1;
  instances.refs.append(instanceRefsOf(layout, piece.form, owner.collection === "arrows"));
  instances.live.append(liveOf(piece));
  if (owner.slots.length === 0) owner.slots = [layout.slots.length];
  else owner.slots.push(layout.slots.length);
  if (piece.form.kind === "sphere" && owner.collection === "atoms") layout.atomSpheres.push(layout.slots.length);
  instances.slots.push(layout.slots.length);
  layout.slots.push(slot);
  layout.shown.push(false);
}

function liveOf(piece: Piece): Float32Array {
  const live = new Float32Array(LIVE_FLOATS);
  live[LIVE_INDEX] = piece.gate?.index ?? 0;
  return live;
}

type Instance = "atoms" | "bonds" | "arrows";

function* writeInstances<K extends Instance>(
  layout: SlotLayout,
  { collection, table }: { collection: K; table: SlotTable<K> },
  project: (payload: RangePayload<K>, record: RangeRecord<K>, span: SegmentRun) => Piece[],
): Generator<void> {
  for (let index = 0; index < table.length; index++) {
    const record = table.record(index);
    const { key } = record;
    const owner = ownerOf(layout[collection], key, () => ({
      key,
      collection,
      stamp: 0,
      slots: [],
      ...segmentsOf(layout, collection, key),
    }));
    for (const { run, payload } of table.spans(index)) {
      const pieces = project(payload, record, run);
      for (const piece of pieces) ensureInstanceSlot(layout, owner, piece);
      assignLook(
        layout,
        payload,
        pieces.map((piece) => piece.variant),
      );
      writeOwnerSegment(layout, owner, run);
      yield;
    }
  }
}

function* buildSlots(layout: SlotLayout, store: PublicationStore, tables: SlotTables): Generator<void> {
  const materials = Object.assign(layout.run.materials, store.metadata.materials);
  yield* growPoints(layout, tables.points);
  yield* writeTopologies(layout, tables.topologies, layout.source !== store ? layout.shownAt : null);
  yield* writeInstances(layout, { collection: "atoms", table: tables.atoms }, (payload) =>
    atomPieces(payload, pointOf(layout, payload.point)),
  );
  yield* writeInstances(layout, { collection: "bonds", table: tables.bonds }, (payload, { rule }, span) =>
    bondPieces(
      payload,
      [pointOf(layout, payload.points[0]), pointOf(layout, payload.points[1])],
      Math.max(store.metadata.bondReach[rule], span.firstLength ?? 0),
    ),
  );
  yield* writeInstances(layout, { collection: "arrows", table: tables.arrows }, (payload) =>
    arrowPieces(payload, pointOf(layout, payload.point)),
  );
  yield* writeSolids(layout, { collection: "polyhedra", table: tables.polyhedra, store });
  yield* writeSolids(layout, { collection: "clusters", table: tables.clusters, store });
  if (layout.source !== store) layout.shownAt = null;
  layout.source = store;
  layout.run = { ...store.metadata, materials };
}
