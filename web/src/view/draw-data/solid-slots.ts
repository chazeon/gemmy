// Buffer regions for the currently visible solids, recycled by triangle and edge count.

import { CORNER_REF_FLOATS, EDGE_REF_FLOATS, edgeRefsOf, META_FLOATS, META_SHOWN, solidRefsOf } from "./slot-refs";
import { type SlotLayout, type SolidGroup, type SolidSlot } from "./slot-types";

export function solidShown(slot: SolidSlot, frame: number): boolean {
  return (
    (slot.cursor.at(frame)?.payload.includes(slot.variant) ?? false) &&
    (slot.faceCursor.at(frame)?.payload.includes(slot.faceKey) ?? false)
  );
}

function shapeOf(slot: SolidSlot): string {
  return `${slot.vertexCount}|${slot.edgeCount}`;
}

export function releaseSolid(layout: SlotLayout, slot: SolidSlot): void {
  const group = layout.solidGroups[slot.group];
  const shape = shapeOf(slot);
  let free = group.free.get(shape);
  if (free === undefined) {
    free = [];
    group.free.set(shape, free);
  }
  free.push({ cell: slot.cell, edgeFirst: slot.edgeFirst });
  group.slots[slot.cell] = -1;
  maskSolid(group, slot, false);
  slot.cell = -1;
  slot.first = -slot.vertexCount;
  slot.edgeFirst = -slot.edgeCount;
}

export function acquireSolid(layout: SlotLayout, slot: SolidSlot, index: number): void {
  const group = layout.solidGroups[slot.group];
  const { vertices, edges } = packs.get(slot) ?? pack(layout, slot);
  if (packs.delete(slot)) layout.packedBytes! -= bytesOf(slot);
  const free = group.free.get(shapeOf(slot))?.pop();
  if (free === undefined) {
    slot.cell = group.slots.length;
    slot.first = group.vertexCount;
    slot.edgeFirst = group.edgeCount;
    group.slotStarts.push(slot.first);
    group.vertexCount += slot.vertexCount;
    group.edgeCount += slot.edgeCount;
    group.cornerRefs.append(vertices.cornerRefs);
    group.meta.append(vertices.meta);
    group.edgeRefs.append(edges.edgeRefs);
    group.edgeMeta.append(edges.meta);
  } else {
    slot.cell = free.cell;
    slot.first = group.slotStarts[free.cell];
    slot.edgeFirst = free.edgeFirst;
    overwrite(group.cornerRefs, slot.first * CORNER_REF_FLOATS, vertices.cornerRefs);
    overwrite(group.meta, slot.first * META_FLOATS, vertices.meta);
    overwrite(group.edgeRefs, 2 * slot.edgeFirst * EDGE_REF_FLOATS, edges.edgeRefs);
    overwrite(group.edgeMeta, 2 * slot.edgeFirst * META_FLOATS, edges.meta);
  }
  group.slots[slot.cell] = index;
}

export function* acquireVisibleSolids(layout: SlotLayout, frame: number): Generator<void> {
  for (const owner of layout.solids.values()) {
    for (const index of owner.slots) {
      const slot = layout.slots[index] as SolidSlot;
      if (slot.cell === -1 && solidShown(slot, frame)) acquireSolid(layout, slot, index);
      yield;
    }
  }
}

const packs = new WeakMap<SolidSlot, ReturnType<typeof pack>>();
const PACK_BUDGET = 16 * 1024 ** 2;
const bytesOf = ({ vertexCount, edgeCount }: SolidSlot) =>
  4 * (vertexCount * (CORNER_REF_FLOATS + META_FLOATS) + 2 * edgeCount * (EDGE_REF_FLOATS + META_FLOATS));

export function primeSolid(layout: SlotLayout, slot: SolidSlot): void {
  const bytes = (layout.packedBytes ?? 0) + bytesOf(slot);
  if (!layout.ranged || slot.cell !== -1 || packs.has(slot) || bytes > PACK_BUDGET) return;
  packs.set(slot, pack(layout, slot));
  layout.packedBytes = bytes;
}

function pack(layout: SlotLayout, slot: SolidSlot) {
  return {
    vertices: solidRefsOf(layout, slot.corners),
    edges: edgeRefsOf(layout, { corners: slot.points, faces: slot.faces }, slot.edgeCorners),
  };
}

type Buffer = SlotLayout["solidGroups"][number]["meta"];

function overwrite(buffer: Buffer, at: number, values: Float32Array): void {
  buffer.storage().set(values, at);
  buffer.touch(at, at + values.length);
}

export function maskSolid(group: SolidGroup, slot: SolidSlot, shown: boolean): void {
  flags(group.meta, slot.first, { count: slot.vertexCount, shown });
  flags(group.edgeMeta, 2 * slot.edgeFirst, { count: 2 * slot.edgeCount, shown });
}

function flags(buffer: Buffer, first: number, { count, shown }: { count: number; shown: boolean }): void {
  const from = META_FLOATS * first;
  const to = META_FLOATS * (first + count);
  const storage = buffer.storage();
  const flag = Number(shown);
  if (storage[from + META_SHOWN] === flag) return;
  for (let at = from + META_SHOWN; at < to; at += META_FLOATS) storage[at] = flag;
  buffer.touch(from, to);
}
