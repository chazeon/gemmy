import { type CompiledRange } from "@/build/engine/compile-range";
import { type RunScene } from "@/build/engine/run-types";
import {
  type DefinitionBatch,
  RANGE_COLLECTIONS,
  type RangeCollection,
  type RangeDelta,
  type RangeRecord,
  type RangeTable,
  type RunRange,
  type RunTags,
} from "./run-protocol";

export function tagRange({ to, ...range }: CompiledRange, tags: RunTags): RunRange {
  return { ...range, kind: "run-range", to, tags: { ...tags, frames: to } };
}

type RecordIn = RunScene[RangeCollection][number];
type Payload = RecordIn["segments"][number]["payload"];

// A static run has one block, so its definition IDs are its record and span indices.
export function columnsOfRun(run: RunScene): RangeDelta {
  const delta = { ...run } as unknown as RangeDelta;
  for (const name of RANGE_COLLECTIONS) {
    Object.assign(delta, { [name]: columnsOfRecords(run[name], name === "bonds") });
  }
  return delta;
}

function columnsOfRecords(input: readonly RecordIn[], bonds: boolean): RangeTable<RangeCollection> {
  const offsets = new Int32Array(input.length + 1);
  for (const [index, { segments }] of input.entries()) offsets[index + 1] = offsets[index] + segments.length;
  const count = offsets[input.length];
  const starts = new Int32Array(count);
  const ends = new Int32Array(count);
  const variants = new Int32Array(count);
  const lengths = bonds ? new Float64Array(count) : null;
  const definitions: DefinitionBatch<Payload> = { first: 0, hashes: [], values: [] };
  const records: DefinitionBatch<RangeRecord<RangeCollection>> = { first: 0, hashes: [], values: [] };
  const owners = Int32Array.from(input, ({ segments, ...record }, index) => {
    records.hashes.push(index);
    records.values.push(record);
    let row = offsets[index];
    for (const {
      run: { start, end, firstLength },
      payload,
    } of segments) {
      starts[row] = start;
      ends[row] = end ?? 0;
      definitions.hashes.push(row);
      definitions.values.push(payload);
      if (lengths !== null) lengths[row] = firstLength ?? NaN;
      variants[row] = row++;
    }
    return index;
  });
  return { starts, ends, variants, lengths, definitions, used: variants, owners, offsets, records };
}

export function columnBuffers(columns: object, paint: object = {}): ArrayBufferLike[] {
  return [...Object.values(columns), ...Object.values(paint)].filter(ArrayBuffer.isView).map(({ buffer }) => buffer);
}

export function rangeTransfers(delta: RangeDelta): ArrayBuffer[] {
  const tables = RANGE_COLLECTIONS.flatMap((name) => columnBuffers(delta[name], delta[name].paint));
  return [...new Set([...columnBuffers(delta), ...tables])] as ArrayBuffer[];
}
