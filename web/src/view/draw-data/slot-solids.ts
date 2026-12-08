import { type RunTopology, type SegmentRun } from "@/build/engine/run-types";
import { Growable } from "@/core/lib/growable";
import { sameValue } from "@/core/lib/same-value";
import { type PublicationStore } from "./exact-store";
import { assignLook, ownerOf, pointOf, segmentsOf, writeOwnerSegment } from "./slot-lookup";
import { type FaceSet } from "./slot-refs";
import {
  type Collection,
  type SlotLayout,
  type SlotTable,
  type SolidOwner,
  type SolidSlot,
  type TopologyOwner,
} from "./slot-types";
import { primeSolid } from "./solid-slots";

// A topology's face sets: each payload's faces, keyed by their text, so a solid reads the faces of any frame it covers.
export function* writeTopologies(layout: SlotLayout, table: SlotTable<"topologies">, shown: number | null) {
  for (let index = 0; index < table.length; index++) {
    const record = table.record(index);
    const owner = ownerOf(layout.topologies, record.key, () => ({
      key: record.key,
      ...segmentsOf(layout, "topologies", record.key),
      faceSets: new Map(),
    }));
    for (const { payload } of table.spans(index)) {
      const old = shown === null ? undefined : layout.source!.segment("topologies", record.key, shown)?.payload;
      const faceKey = topologyKey(layout, payload, old);
      if (!owner.faceSets.has(faceKey)) {
        const corners = Int32Array.from(payload.points, (point) => pointOf(layout, point));
        owner.faceSets.set(faceKey, { corners, faces: payload.faces });
      }
      assignLook(layout, payload, [faceKey]);
      yield;
    }
  }
}

type Topology = RunTopology["segments"][number]["payload"];
function topologyKey(layout: SlotLayout, payload: Topology, old?: Topology): string {
  if (!layout.ranged) return JSON.stringify([payload.points, payload.faces]);
  const known = layout.looks.get(payload);
  if (known !== undefined) return known[0];
  return (old && sameValue(old, payload) && layout.looks.get(old)?.[0]) || String(layout.nextFace++);
}

// Visit faces in batches. An edge is told apart by its points, so two triangles list a shared edge once.
function* solidCorners({ corners: points, faces }: FaceSet, pointCount: number) {
  const corners = new Int32Array(faces.length * 3);
  const edgeCorners: number[] = [];
  const edgeEnds: number[] = [];
  const seen = new Set<number>();
  let offset = 0;
  for (const face of faces) {
    for (let vertex = 0; vertex < 3; vertex++) {
      const i = face[vertex];
      const j = face[(vertex + 1) % 3];
      const p = points[i];
      const q = points[j];
      corners[offset++] = p;
      // Pack the sorted point indices in base pointCount. The Float32 point refs bound both indices to 24 bits.
      const pair = p < q ? p * pointCount + q : q * pointCount + p;
      if (seen.has(pair)) continue;
      seen.add(pair);
      edgeCorners.push(i, j);
      edgeEnds.push(p, q);
    }
    if (offset % 96 === 0) yield;
  }
  return { corners, edgeCorners: Int32Array.from(edgeCorners), edgeEnds: Int32Array.from(edgeEnds) };
}

function solidGroupOf(layout: SlotLayout, collection: Collection, material: string): number {
  const id = `${collection}|${material}`;
  const known = layout.solidGroupIndex.get(id);
  if (known !== undefined) return known;
  layout.solidGroupIndex.set(id, layout.solidGroups.length);
  layout.solidGroups.push({
    collection,
    material,
    vertexCount: 0,
    edgeCount: 0,
    cornerRefs: new Growable(Float32Array),
    meta: new Growable(Float32Array),
    edgeRefs: new Growable(Float32Array),
    edgeMeta: new Growable(Float32Array),
    positions: new Growable(Float32Array),
    normals: new Growable(Float32Array),
    edges: new Growable(Float32Array),
    slots: [],
    slotStarts: [],
    free: new Map(),
  });
  return layout.solidGroups.length - 1;
}

interface SolidPart {
  collection: "polyhedra" | "clusters";
  owner: SolidOwner;
  topology: TopologyOwner;
  material: string;
  faceKey: string;
}

function* ensureSolidSlot(layout: SlotLayout, part: SolidPart): Generator<void> {
  const existing = part.owner.slots.find((index) => {
    const slot = layout.slots[index] as SolidSlot;
    return slot.variant === part.material && slot.faceKey === part.faceKey;
  });
  if (existing !== undefined) {
    primeSolid(layout, layout.slots[existing] as SolidSlot);
    return;
  }
  const faceSet = part.topology.faceSets.get(part.faceKey)!;
  const group = solidGroupOf(layout, part.collection, part.material);
  const shape = yield* solidCorners(faceSet, layout.points.length);
  const edgeCount = shape.edgeCorners.length / 2;
  const slot: SolidSlot = {
    kind: "solid",
    owner: part.owner.key,
    collection: part.collection,
    variant: part.material,
    faceKey: part.faceKey,
    group,
    cell: -1,
    first: -shape.corners.length,
    vertexCount: shape.corners.length,
    edgeFirst: -edgeCount,
    edgeCount,
    ...shape,
    points: faceSet.corners,
    faces: faceSet.faces,
    cursor: part.owner.cursor,
    faceCursor: part.topology.cursor,
  };
  if (part.owner.slots.length === 0) part.owner.slots = [layout.slots.length];
  else part.owner.slots.push(layout.slots.length);
  primeSolid(layout, slot);
  layout.slots.push(slot);
  layout.shown.push(false);
}

export function* writeSolids<K extends "polyhedra" | "clusters">(
  layout: SlotLayout,
  { collection, table, store }: { collection: K; table: SlotTable<K>; store: PublicationStore },
): Generator<void> {
  for (let index = 0; index < table.length; index++) {
    const record = table.record(index);
    const owner = ownerOf(
      layout.solids,
      record.key,
      (): SolidOwner => ({
        key: record.key,
        collection,
        stamp: 0,
        slots: [],
        ...segmentsOf(layout, collection, record.key),
        topology: "",
      }),
    );
    for (const {
      run: { start, end },
      payload,
    } of table.spans(index)) {
      const topology = layout.topologies.get(payload.topology);
      if (topology === undefined) throw new Error(`the layout has no topology "${payload.topology}"`);
      owner.topology = payload.topology;
      for (const { faceKey, run } of overlappingFaces(layout, store, { key: topology.key, start, end })) {
        yield* ensureSolidSlot(layout, { collection, owner, topology, material: payload.material, faceKey });
        layout.watch.add(Math.max(start, run.start), owner);
        if (run.end !== null) layout.watch.add(Math.min(end ?? run.end, run.end), owner);
      }
      const variants = [payload.material];
      assignLook(layout, payload, variants);
      writeOwnerSegment(layout, owner, { start, end });
      yield;
    }
  }
}

function* overlappingFaces(
  layout: SlotLayout,
  store: PublicationStore,
  { key, start, end }: SegmentRun & { key: string },
) {
  const to = end ?? store.metadata.frameCount;
  for (const { run, payload } of store.spans("topologies", key, { from: start, to })) {
    if (run.start < to && (run.end === null || run.end > start)) {
      yield { faceKey: layout.looks.get(payload)![0], run };
    }
  }
}
