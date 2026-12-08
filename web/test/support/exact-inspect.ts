import { type RunScene, type RunSegment } from "@/build/engine/run-types";
import { RANGE_COLLECTIONS, type RangeCollection } from "@/build/motion/run-protocol";
import { type ExactColumns } from "@/view/draw-data/exact-columns";
import { type ExactStore, type ExactTables, type PublicationStore } from "@/view/draw-data/exact-store";
import { type SlotLayout, type SlotTables } from "@/view/draw-data/slot-types";
import { type RunDelta } from "./run-delta";
import { writesOf } from "./segment-writes";
import { joinSegments } from "./whole-run-style";

export function exactView(store: PublicationStore): RunScene {
  const run = { ...store.metadata };
  const blocks = [...(store as ExactStore).blocks.entries()].sort(([a], [b]) => a - b);
  for (const name of RANGE_COLLECTIONS) {
    const byKey = new Map<string, { key: string; segments: RunSegment<unknown>[] }>();
    for (const [, block] of blocks) {
      const table = block[name];
      for (let index = 0; index < table.length; index++) {
        const fields = table.record(index);
        let record = byKey.get(fields.key);
        if (record === undefined) {
          record = { ...fields, segments: [] };
          byKey.set(fields.key, record);
        }
        for (const span of table.spans(index)) record.segments.push(span);
      }
    }
    for (const record of byKey.values()) record.segments = joinSegments(record.segments, true);
    Object.assign(run, { [name]: [...byKey.values()] });
  }
  return run;
}

export function unpackDelta(store: ExactStore, block: ExactTables): RunDelta {
  const delta = { ...store.metadata } as unknown as RunDelta;
  for (const name of RANGE_COLLECTIONS) {
    const table = block[name] as ExactColumns<RangeCollection>;
    Object.assign(delta, {
      [name]: Array.from({ length: table.length }, (_, i) => ({
        record: table.record(i),
        isNew: false,
        writes: Array.from(table.spans(i), ({ run, payload }) => ({ ...run, payload })),
      })),
    });
  }
  return delta;
}

export function growFixtureLayout(layout: SlotLayout, store: PublicationStore, delta: RunDelta): void {
  const tables = Object.fromEntries(
    RANGE_COLLECTIONS.map((name) => {
      const records = delta[name];
      return [
        name,
        {
          length: records.length,
          record: (index: number) => records[index].record,
          spans: function* (index: number) {
            for (const { payload, ...run } of writesOf<unknown>(records[index].writes)) yield { run, payload };
          },
        },
      ];
    }),
  ) as unknown as SlotTables;
  for (const _ of layout.build(store, tables)) {
  }
}
