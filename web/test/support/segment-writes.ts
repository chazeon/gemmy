import { type SegmentWrite, type SegmentWrites } from "./run-delta";

export function* writesOf<Payload>(writes: SegmentWrites<Payload>): IterableIterator<SegmentWrite<Payload>> {
  if (Array.isArray(writes)) {
    yield* writes;
    return;
  }
  const { offset, length, starts, ends, variants, lengths, payloads } = writes;
  for (let at = offset; at < offset + length; at++) {
    const write: SegmentWrite<Payload> = { start: starts[at], end: ends[at] || null, payload: payloads[variants[at]] };
    if (lengths !== null && !Number.isNaN(lengths[at])) write.firstLength = lengths[at];
    yield write;
  }
}
