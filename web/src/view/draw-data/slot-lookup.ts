import { type SegmentRun } from "@/build/engine/run-types";
import { type RangeCollection } from "@/build/motion/run-protocol";
import { type Collection, type Owner, type SlotCursor, type SlotLayout } from "./slot-types";

const PRESENT = [""];

export function segmentsOf(layout: SlotLayout, collection: RangeCollection, key: string): { cursor: SlotCursor } {
  return {
    cursor: {
      at(frame) {
        const segment = layout.source!.segment(collection, key, frame);
        if (segment === null) return null;
        const payload = collection === "points" ? PRESENT : layout.looks.get(segment.payload as object)!;
        return { run: segment.run, payload };
      },
    },
  };
}

export function assignLook({ looks }: SlotLayout, payload: object, variants: readonly string[]): void {
  const previous = looks.get(payload);
  if (previous !== undefined && variants.every((variant) => previous.includes(variant))) return;
  looks.set(payload, previous === undefined ? variants : [...new Set([...previous, ...variants])]);
}

// Writes a segment of an owner whose slots read it, and lists the owner at the frames the segment starts and ends at. The owner
// is touched: its slots are looked at again on the next draw, whatever frame the head is at (a new slot has no state yet).
export function writeOwnerSegment(layout: SlotLayout, owner: Owner, run: SegmentRun): void {
  layout.watch.add(run.start, owner);
  if (run.end !== null) layout.watch.add(run.end, owner);
  if (!layout.ranged) layout.touched.add(owner);
}

export function pointOf(layout: SlotLayout, key: string): number {
  const index = layout.pointIndex.get(key);
  if (index === undefined) throw new Error(`the layout has no point "${key}"`);
  return index;
}

export function ownerOf<T extends { key: string }>(owners: Map<string, T>, key: string, make: () => T): T {
  const existing = owners.get(key);
  if (existing !== undefined) return existing;
  const owner = make();
  owners.set(key, owner);
  return owner;
}

export function slotsOf(layout: SlotLayout, { collection, key }: { collection: Collection; key: string }): number[] {
  const owners = collection === "clusters" || collection === "polyhedra" ? layout.solids : layout[collection];
  return owners.get(key)?.slots ?? [];
}
