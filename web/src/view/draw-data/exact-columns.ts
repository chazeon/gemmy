import { type RunSegment } from "@/build/engine/run-types";
import { type FactSegment } from "@/build/engine/style-run";
import { columnBuffers } from "@/build/motion/column-delta";
import {
  type DefinitionBatch,
  type RangeCollection,
  type RangePayload,
  type RangeRecord,
  type RangeTable,
  type SpanColumns,
} from "@/build/motion/run-protocol";
import { type ExactNames } from "./exact-names";

// Holds producer-local IDs as long as an installed block references them.
class Definitions<T> {
  private readonly values: T[] = [];
  private readonly uses: number[] = [];
  private readonly hashes: number[] = [];

  constructor(private readonly names?: ExactNames) {}

  retain({ first, hashes, values }: DefinitionBatch<T>, used: Int32Array): void {
    for (let index = 0; index < values.length; index++) {
      const id = first + index;
      const value = values[index];
      const hash = hashes[index];
      if (this.names !== undefined) this.hashes[id] = hash;
      this.values[id] = this.names === undefined ? value : this.names.retain(hash, value);
      this.uses[id] = 0;
    }
    for (const id of used) this.uses[id]++;
  }

  value(id: number): T {
    return this.values[id];
  }

  release(used: Int32Array): void {
    for (const id of used) {
      if (--this.uses[id] !== 0) continue;
      this.names?.release(this.hashes[id], this.values[id]);
      this.values[id] = undefined!;
    }
  }
}

// Owns the record, geometry, and paint dictionaries for one producer collection.
export class RangeDefinitions<K extends RangeCollection> {
  readonly records: Definitions<RangeRecord<K>>;
  readonly payloads: Definitions<RangePayload<K>>;
  readonly facts: Definitions<unknown>;

  constructor(names?: ExactNames) {
    this.records = new Definitions(names);
    this.payloads = new Definitions(names);
    this.facts = new Definitions(names);
  }
}

// Owns one collection's columns and lookup index for an installed block.
export class ExactColumns<K extends RangeCollection> {
  private keys?: Map<string, number>;

  private wire: Omit<RangeTable<K>, "definitions" | "records" | "paint"> & {
    paint?: Omit<NonNullable<RangeTable<K>["paint"]>, "definitions">;
  };
  private payloads: Definitions<RangePayload<K>>;

  constructor(
    wire: RangeTable<K> | ExactColumns<K>,
    private readonly dictionary: RangeDefinitions<K>,
  ) {
    if (wire instanceof ExactColumns) {
      this.wire = { ...wire.wire };
      this.payloads = wire.payloads;
      this.keys = wire.keys;
      return;
    }
    const { records, definitions, paint, ...columns } = wire;
    dictionary.records.retain(records, columns.owners);
    dictionary.payloads.retain(definitions, columns.used);
    this.wire = columns;
    if (paint !== undefined) {
      const { definitions, ...facts } = paint;
      dictionary.facts.retain(definitions, facts.used);
      this.wire.paint = facts;
    }
    this.payloads = dictionary.payloads;
  }

  // The live block keeps ownership of its definitions. A retiring layout can still read the old spans.
  forkPaint(): ExactColumns<K> {
    return new ExactColumns(this, this.dictionary);
  }

  release(): void {
    const { wire, dictionary } = this;
    dictionary.records.release(wire.owners);
    dictionary.payloads.release(wire.used);
    if (wire.paint !== undefined) dictionary.facts.release(wire.paint.used);
    // The exact block owns these column buffers. Release their backing stores when the block leaves.
    for (const buffer of new Set(columnBuffers(wire, wire.paint)))
      (buffer as ArrayBuffer & { transfer?(size: number): ArrayBuffer }).transfer?.(0);
  }

  get length(): number {
    return this.wire.owners.length;
  }

  record(index: number): RangeRecord<K> {
    return this.dictionary.records.value(this.wire.owners[index]);
  }

  index(key: string): number | undefined {
    this.keys ??= new Map(this.wire.owners.keys().map((index) => [this.record(index).key, index]));
    return this.keys.get(key);
  }

  at(index: number, frame: number): RunSegment<RangePayload<K>> | null {
    const { starts, ends, offsets } = this.wire;
    const start = offsets[index];
    let low = start;
    let high = offsets[index + 1];
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (starts[middle] <= frame) low = middle + 1;
      else high = middle;
    }
    const row = low - 1;
    return row < start || (ends[row] !== 0 && ends[row] <= frame) ? null : span(this.wire, this.payloads, row);
  }

  *spans(index: number): IterableIterator<RunSegment<RangePayload<K>>> {
    for (let row = this.wire.offsets[index]; row < this.wire.offsets[index + 1]; row++) {
      yield span(this.wire, this.payloads, row);
    }
  }

  repaint(resolve: (part: FactSegment<RangePayload<K>, unknown>) => RangePayload<K>): void {
    const { wire } = this;
    if (wire.paint === undefined) return;
    const size = wire.offsets[this.length] + wire.paint.variants.length;
    const starts = new Int32Array(size);
    const ends = new Int32Array(size);
    const variants = new Int32Array(size);
    const lengths = wire.lengths === null ? null : new Float64Array(size);
    const offsets = new Int32Array(this.length + 1);
    const definitions: DefinitionBatch<RangePayload<K>> = { first: 0, hashes: [], values: [] };
    let row = 0;
    for (let index = 0; index < this.length; index++) {
      for (const { run, payload } of intersect(this.spans(index), this.facts(index), resolve)) {
        starts[row] = run.start;
        ends[row] = run.end!;
        if (lengths !== null) lengths[row] = run.firstLength ?? NaN;
        definitions.hashes.push(row);
        definitions.values.push(payload);
        variants[row] = row++;
      }
      offsets[index + 1] = row;
    }
    // Later pieces can still reference this block's original producer IDs.
    this.payloads = new Definitions();
    const used = variants.subarray(0, row);
    this.payloads.retain(definitions, used);
    Object.assign(wire, { starts, ends, variants, lengths, offsets });
  }

  private *facts(index: number): IterableIterator<RunSegment<unknown>> {
    const { paint } = this.wire;
    if (paint === undefined) return;
    for (let row = paint.offsets[index]; row < paint.offsets[index + 1]; row++)
      yield span(paint, this.dictionary.facts, row);
  }
}

function span<P>(
  columns: Omit<SpanColumns<P>, "definitions">,
  definitions: Definitions<P>,
  row: number,
): RunSegment<P> {
  const length = columns.lengths?.[row];
  const run = { start: columns.starts[row], end: columns.ends[row] || null };
  return {
    run: length === undefined || Number.isNaN(length) ? run : { ...run, firstLength: length },
    payload: definitions.value(columns.variants[row]),
  };
}

function* intersect<P>(
  geometry: Iterable<RunSegment<P>>,
  facts: Iterable<RunSegment<unknown>>,
  resolve: (part: FactSegment<P, unknown>) => P,
): IterableIterator<RunSegment<P>> {
  const inputs = facts[Symbol.iterator]();
  let fact = inputs.next();
  for (const { run, payload } of geometry) {
    while (!fact.done && fact.value.run.end! <= run.start) fact = inputs.next();
    while (!fact.done && fact.value.run.start < run.end!) {
      const start = Math.max(run.start, fact.value.run.start);
      const end = Math.min(run.end!, fact.value.run.end!);
      yield { run: { ...run, start, end }, payload: resolve({ run, payload, facts: fact.value.payload }) };
      if (end === run.end) break;
      fact = inputs.next();
    }
  }
}
