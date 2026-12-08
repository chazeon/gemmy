// Compact segment history shared by the page's run records and the slot layout.

import { grown } from "@/build/engine/machines/grow";
import { type RunSegment, type SegmentRun } from "@/build/engine/run-types";
import { sameValue } from "@/core/lib/same-value";
import { type ColumnWrites } from "./run-delta";

const WIDTH = 3;
const START = 0;
const END = 1;
const VARIANT = 2;

export class PackedSegments<Payload> {
  private rows = new Int32Array(WIDTH);
  private lengths: Float64Array | null = null;
  private readonly variants: Payload[] = [];
  length = 0;

  join(run: SegmentRun, payload: Payload): void {
    if (this.length > 0) {
      const last = this.at(this.length - 1);
      if (last.run.end === run.start && last.run.firstLength === run.firstLength && sameValue(last.payload, payload)) {
        this.write({ ...run, start: last.run.start }, payload);
        return;
      }
    }
    this.write(run, payload);
  }

  write(run: SegmentRun, payload: Payload): void {
    this.writeValues(run.start, { end: run.end ?? 0, firstLength: run.firstLength ?? NaN }, payload);
  }

  writeColumns({ offset, length, starts, ends, variants, lengths, payloads }: ColumnWrites<Payload>): void {
    for (let at = offset; at < offset + length; at++) {
      this.writeValues(starts[at], { end: ends[at], firstLength: lengths?.[at] ?? NaN }, payloads[variants[at]]);
    }
  }

  private writeValues(
    start: number,
    { end, firstLength }: { end: number; firstLength: number },
    payload: Payload,
  ): void {
    const index = this.length > 0 && this.start(this.length - 1) === start ? this.length - 1 : this.length++;
    const offset = WIDTH * index;
    if (offset === this.rows.length) this.rows = grown(this.rows, offset + WIDTH);
    let variant = this.variants.findIndex((value) => sameValue(value, payload));
    if (variant === -1) {
      variant = this.variants.length;
      this.variants.push(payload);
    }
    this.rows[offset + START] = start;
    // End zero is an open interval. Every closed interval ends after frame zero.
    this.rows[offset + END] = end;
    this.rows[offset + VARIANT] = variant;
    if (!Number.isNaN(firstLength)) {
      this.lengths ??= new Float64Array(1).fill(NaN);
      if (index >= this.lengths.length) {
        const capacity = this.lengths.length;
        this.lengths = grown(this.lengths, index + 1);
        this.lengths.fill(NaN, capacity);
      }
    }
    if (this.lengths !== null && index < this.lengths.length) this.lengths[index] = firstLength;
  }

  start(index: number): number {
    return this.rows[WIDTH * index + START];
  }

  covers(index: number, k: number): boolean {
    if (index >= this.length) return false;
    const offset = WIDTH * index;
    const end = this.rows[offset + END];
    return this.rows[offset + START] <= k && (end === 0 || k < end);
  }

  at(index: number): RunSegment<Payload> {
    const offset = WIDTH * index;
    const firstLength = this.lengths?.[index];
    const run: SegmentRun = { start: this.rows[offset + START], end: this.rows[offset + END] || null };
    if (firstLength !== undefined && !Number.isNaN(firstLength)) run.firstLength = firstLength;
    return { run, payload: this.variants[this.rows[offset + VARIANT]] };
  }

  covering(k: number): RunSegment<Payload> | null {
    const index = this.indexAt(k);
    return this.covers(index, k) ? this.at(index) : null;
  }

  indexAt(k: number): number {
    let low = 0;
    let high = this.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.start(middle) <= k) low = middle + 1;
      else high = middle;
    }
    return Math.max(0, low - 1);
  }

  *[Symbol.iterator](): IterableIterator<RunSegment<Payload>> {
    for (let i = 0; i < this.length; i++) yield this.at(i);
  }
}
