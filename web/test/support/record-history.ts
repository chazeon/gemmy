// A stored record can still be serialized as a RunScene. The page looks up the
// segment it needs directly; the array is produced only when a caller requests it.

import { type RunSegment, segmentAt } from "@/build/engine/run-types";
import { PackedSegments } from "./packed-segments";

type RecordWithHistory<Payload> = { segments: RunSegment<Payload>[] };
const histories = new WeakMap<object, PackedSegments<unknown>>();

export function recordWithHistory<R extends RecordWithHistory<unknown>>(fields: Omit<R, "segments">): R {
  const record = { ...fields };
  histories.set(record, new PackedSegments());
  return Object.defineProperty(record, "segments", { enumerable: true, get: segments }) as R;
}

function segments(this: object): RunSegment<unknown>[] {
  return [...histories.get(this)!];
}

export function storedHistory<Payload>(record: RecordWithHistory<Payload>): PackedSegments<Payload> {
  return histories.get(record)! as PackedSegments<Payload>;
}

export function segmentOf<Payload>(record: RecordWithHistory<Payload>, k: number): RunSegment<Payload> | null {
  const history = histories.get(record) as PackedSegments<Payload> | undefined;
  return history === undefined ? segmentAt(record.segments, k) : history.covering(k);
}
