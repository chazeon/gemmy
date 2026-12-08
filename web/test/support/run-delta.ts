import { type RangeFrames, type RunScene, type RunSegment, type SegmentRun } from "@/build/engine/run-types";
import { type RangeCollection } from "@/build/motion/run-protocol";

// A write replaces a segment at the same start or appends a new segment.
export interface SegmentWrite<Payload> extends SegmentRun {
  payload: Payload;
}

// What a push does to one record: the record's static fields (its key first), whether it is new, and the segments it writes in
// frame order.
export interface RecordDelta<R extends { segments: RunSegment<unknown>[] }> {
  record: Omit<R, "segments">;
  isNew: boolean;
  writes: SegmentWrites<R["segments"][number]["payload"]>;
}

// Record slices share the batch's typed columns. Variant ids index the batch's payloads.
export interface ColumnWrites<Payload> {
  offset: number;
  length: number;
  starts: Int32Array;
  ends: Int32Array;
  variants: Int32Array;
  lengths: Float64Array | null;
  payloads: readonly Payload[];
}

export type SegmentWrites<Payload> = SegmentWrite<Payload>[] | ColumnWrites<Payload>;

export type RunDelta = RangeFrames & { [K in RangeCollection]: RecordDelta<RunScene[K][number]>[] };
