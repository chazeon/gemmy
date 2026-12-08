// One collection's compact history. A segment holds numeric boundaries and a variant id.

import { type SpanColumns } from "@/build/motion/run-protocol";
import { sameValue } from "@/core/lib/same-value";
import { grown } from "./machines/grow";
import { DefinitionIds } from "./range-definitions";

export interface SegmentValue<Facts> {
  base: object;
  facts: Facts;
  paint: ((facts: never, ctx: never) => object) | null;
}

interface Definition<Statics> {
  key: string;
  statics: Statics;
}

// Index zero is the null link and end zero marks an open segment.
export const SPAN_WIDTH = 4;
export const START = 0;
export const END = 1;
export const VARIANT = 2;
export const NEXT = 3;

// Record fields are indexed by record offset. A raw cursor points into the segment log.
export const RECORD_WIDTH = 4;
export const FIRST = 0;
export const LAST = 1;
const LATEST_VARIANT = 2;
// Cursor into the span log for the next sequential publication.
const RANGE_FIRST = 3;

type PublishRange = { from: number; to: number; origin: number; paint: boolean; standalone?: boolean };

export class SegmentStore<Statics extends object, Payload, Facts> {
  private readonly sourceIds: number[] = [];
  private recordsById = new Int32Array(64);
  private state = new Int32Array(64 * RECORD_WIDTH);
  private log = new Int32Array(64 * SPAN_WIDTH);
  private used = SPAN_WIDTH;
  private firstLengths = new Float64Array(0);
  private readonly variants: SegmentValue<Facts>[] = [];
  private variantByValue = new WeakMap<SegmentValue<Facts>, number>();
  private readonly looks: (Partial<Payload> | null)[] = [];
  private readonly records = new DefinitionIds();
  private readonly payloads = new DefinitionIds();
  private readonly facts = new DefinitionIds();
  transitions = 0;

  constructor(
    private readonly output: {
      describe: (id: number) => Definition<Statics>;
      wire?: (payload: Payload, id: number) => Payload;
      wireFacts?: (facts: Facts) => Facts;
      measure?: (id: number) => number;
      preserveLength?: boolean;
    },
  ) {}

  get segmentCount(): number {
    return this.used / SPAN_WIDTH - 1;
  }

  write(
    k: number,
    change: {
      id: number;
      value: SegmentValue<Facts> | null;
      paint: (value: SegmentValue<Facts>) => Partial<Payload> | null;
    },
  ): void {
    const { id, value } = change;
    // A stored index is one-based so empty slots in the typed array mean no record.
    let index = (this.recordsById[id] || 0) - 1;
    if (index === -1) {
      if (value === null) return;
      index = this.sourceIds.length;
      this.sourceIds.push(id);
      const needed = (index + 1) * RECORD_WIDTH;
      if (needed > this.state.length) this.state = grown(this.state, needed);
      if (id >= this.recordsById.length) this.recordsById = grown(this.recordsById, id + 1);
      this.recordsById[id] = index + 1;
    }
    const at = index * RECORD_WIDTH;
    const last = this.state[at + LAST];
    const open = last !== 0 && this.log[last + END] === 0;
    if (value === null) {
      if (!open) return;
      this.log[last + END] = k;
      this.transitions += 1;
    } else {
      const variant = this.intern(at, value, change.paint);
      const length = this.output.preserveLength ? this.output.measure!(id) : undefined;
      if (
        open &&
        this.log[last + VARIANT] === variant &&
        (length === undefined || length === this.firstLengths[last / SPAN_WIDTH])
      )
        return;
      if (open) this.log[last + END] = k;
      const next = this.used;
      this.used += SPAN_WIDTH;
      if (this.used > this.log.length) this.log = grown(this.log, this.used);
      this.log[next + START] = k;
      this.log[next + VARIANT] = variant;
      if (this.output.measure !== undefined) {
        const row = next / SPAN_WIDTH;
        if (row >= this.firstLengths.length) this.firstLengths = grown(this.firstLengths, row + 1);
        this.firstLengths[row] = length ?? this.output.measure(id);
      }
      if (last === 0) this.state[at + FIRST] = next;
      else this.log[last + NEXT] = next;
      this.state[at + LAST] = next;
      this.transitions += open ? 2 : 1;
    }
  }

  private intern(
    at: number,
    value: SegmentValue<Facts>,
    paint: (value: SegmentValue<Facts>) => Partial<Payload> | null,
  ): number {
    const latest = this.state[at + LATEST_VARIANT] - 1;
    const known = this.variantByValue.get(value);
    if (known !== undefined) {
      this.state[at + LATEST_VARIANT] = known + 1;
      return known;
    }
    // Only the last variant can extend the current segment. Earlier spans
    // already hold their variant ids and are never searched on a frame step.
    if (latest >= 0) {
      const input = this.variants[latest];
      if (sameValue(input.base, value.base) && sameValue(input.facts, value.facts)) return latest;
    }
    const id = this.variants.length;
    this.variantByValue.set(value, id);
    this.state[at + LATEST_VARIANT] = id + 1;
    this.variants.push(value);
    this.looks.push(paint(value));
    return id;
  }

  // Only wire spans that meet the exact range. The lead-in still updates the numeric history.
  takeRange({ from, to, origin, paint, standalone }: PublishRange, reach?: number[]) {
    const records = this.records.batch<Statics & { key: string }>();
    const owners: number[] = [];
    const offsets = [0];
    // A row is [start, end), a payload-table index and the bond's anchor length (NaN for other records).
    const capacity = standalone ? this.sourceIds.length : this.advanceRange(from - origin, to - origin);
    if (!standalone) this.releaseVariants();
    const facts = paint ? new SpanWriter(capacity, this.facts, { read: (id) => this.fact(id) }) : undefined;
    const factOffsets = [0];
    const payload = new SpanWriter(capacity, this.payloads, {
      read: (id, owner) => this.payload(id, this.sourceIds[owner]),
      lengths: this.output.measure === undefined ? null : new Float64Array(capacity),
    });
    const range = { from, to, origin, standalone };
    const writers = { payload, facts };
    const { lengths } = payload.columns;
    for (let id = 0; id < this.sourceIds.length; id++) {
      const offset = payload.length;
      this.writeRecordSpans(id, range, writers);
      const at = payload.length;
      if (at === offset) continue;
      const { key, statics } = this.output.describe(this.sourceIds[id]);
      if (reach !== undefined && lengths !== null) {
        const { rule } = statics as { rule: number };
        for (let row = offset; row < at; row++) if (lengths[row] > reach[rule]) reach[rule] = lengths[row];
      }
      const owner = this.records.id(standalone ? null : key, { key, ...statics }, records);
      if (!standalone) owners.push(owner);
      offsets.push(at);
      if (facts !== undefined) factOffsets.push(facts.length);
    }
    const columns = payload.finish(standalone);
    return {
      ...columns,
      owners: standalone ? columns.used : Int32Array.from(owners), // A one-frame record and its only payload have the same ID.
      offsets: Int32Array.from(offsets),
      records,
      paint: facts === undefined ? undefined : { ...facts.finish(), offsets: Int32Array.from(factOffsets) },
    };
  }

  // Fold adjacent spans only when they share both their drawable payload and anchor length.
  private writeRecordSpans(
    id: number,
    { from, to, origin, standalone }: Omit<PublishRange, "paint">,
    { payload, facts }: { payload: SpanWriter<Payload>; facts?: SpanWriter<Facts> },
  ): void {
    const { ends, lengths } = payload.columns;
    const offset = payload.length;
    if (!standalone) payload.variants.clear();
    let previous = -1;
    for (
      let row = this.state[id * RECORD_WIDTH + (standalone ? FIRST : RANGE_FIRST)];
      row !== 0;
      row = this.log[row + NEXT]
    ) {
      const { log } = this;
      if (log[row + START] + origin >= to) break;
      const start = Math.max(from, log[row + START] + origin);
      const end = log[row + END] === 0 ? to : Math.min(to, log[row + END] + origin);
      if (start >= end) continue;
      const firstLength = this.output.measure === undefined ? NaN : this.firstLengths[row / SPAN_WIDTH];
      const variant = log[row + VARIANT];
      facts?.append(start, end, facts.id(variant, id));
      const at = payload.length;
      if (
        at > offset &&
        ends[at - 1] === start &&
        (!this.output.preserveLength || lengths![at - 1] === firstLength) &&
        this.samePayload(previous, variant)
      ) {
        ends[at - 1] = end;
      } else {
        payload.append(start, end, payload.id(variant, id, standalone));
        if (lengths !== null) lengths[at] = firstLength;
      }
      previous = variant;
    }
  }

  private advanceRange(from: number, to: number): number {
    const { log, state } = this;
    let count = 0;
    for (let id = 0; id < this.sourceIds.length; id++) {
      const at = id * RECORD_WIDTH;
      let row = state[at + RANGE_FIRST] || state[at + FIRST];
      while (log[row + END] !== 0 && log[row + END] <= from && log[row + NEXT] !== 0) row = log[row + NEXT];
      state[at + RANGE_FIRST] = row;
      for (; row !== 0 && log[row + START] < to; row = log[row + NEXT])
        if (log[row + END] === 0 || log[row + END] > from) count++;
    }
    return count;
  }

  // Sequential pieces keep only live variants and each record's latest comparison value.
  private releaseVariants(): void {
    const { state, log, variants, looks, variantByValue } = this;
    const live = new Uint8Array(variants.length);
    for (let at = 0; at < this.sourceIds.length * RECORD_WIDTH; at += RECORD_WIDTH) {
      const latest = state[at + LATEST_VARIANT] - 1;
      if (log[state[at + LAST] + END] === 0) live[latest] = 1;
      else state[at + LATEST_VARIANT] = 0;
      for (let row = state[at + RANGE_FIRST]; row !== 0; row = log[row + NEXT]) live[log[row + VARIANT]] = 1;
    }
    variants.forEach((value, id) => {
      if (live[id] !== 0) return;
      variantByValue.delete(value);
      delete variants[id];
      looks[id] = null;
    });
  }

  private fact(variant: number): Facts {
    const { facts } = this.variants[variant];
    return this.output.wireFacts === undefined ? facts : this.output.wireFacts(facts);
  }

  private payload(variant: number, id: number): Payload {
    const { base } = this.variants[variant];
    const look = this.looks[variant];
    const payload = (look === null ? base : { ...base, ...look }) as Payload;
    return this.output.wire === undefined ? payload : this.output.wire(payload, id);
  }

  private samePayload(a: number, b: number): boolean {
    return (
      a === b || (sameValue(this.variants[a].base, this.variants[b].base) && sameValue(this.looks[a], this.looks[b]))
    );
  }

  finish(): void {
    this.variantByValue = new WeakMap();
    this.recordsById = new Int32Array(0);
  }
}

// Writes span columns with producer IDs directly as the history is traversed.
class SpanWriter<T> {
  readonly columns: Omit<SpanColumns<T>, "used">;
  private readonly used = new Set<number>();
  readonly variants = new Map<number, number>();
  length = 0;

  constructor(
    capacity: number,
    private readonly ids: DefinitionIds,
    private readonly options: { read: (variant: number, owner: number) => T; lengths?: Float64Array | null },
  ) {
    this.columns = {
      definitions: ids.batch<T>(),
      starts: new Int32Array(capacity),
      ends: new Int32Array(capacity),
      variants: new Int32Array(capacity),
      lengths: options.lengths ?? null,
    };
  }

  id(variant: number, owner: number, standalone = false): number {
    if (standalone) return this.ids.id(null, this.options.read(variant, owner), this.columns.definitions);
    let id = this.variants.get(variant);
    const { columns } = this;
    if (id === undefined) {
      const value = this.options.read(variant, owner);
      id = this.ids.id(JSON.stringify(value), value, columns.definitions);
      this.variants.set(variant, id);
      this.used.add(id);
    }
    return id;
  }

  append(from: number, to: number, id: number): void {
    const { columns } = this;
    const row = this.length++;
    columns.starts[row] = from;
    columns.ends[row] = to;
    columns.variants[row] = id;
  }

  finish(standalone = false): SpanColumns<T> {
    return {
      ...this.columns,
      used: standalone ? this.columns.variants.subarray(0, this.length) : Int32Array.from(this.used),
    };
  }
}
