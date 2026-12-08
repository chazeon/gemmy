// A batch's bytes, in one buffer: the spans of the batch's frames, copied from the file (or its payload) in file order. Only
// the frames' own spans are copied, so bytes the scanner left between frames (a stray line in no frame) are not in the buffer.
// Each frame's span is recorded as its place in the buffer, and the buffer is then edited in place by the decode.
import { governingHeader } from "@/read/scan/governing";
import { type ByteRange, type FrameRef } from "@/read/scan/types";
import { type Batch } from "../read-types";
import { type DecodeInput } from "./read-frames";

// A batch's bytes, in one buffer (BatchBytes): the batch's own copy, so its edits are made in place. Before the frames, when
// the first frame's header lies outside the batch's range, the header is copied first (`lead`): a fixed-cell XDATCAR's frames
// are read under the governing header, the file's own layout (header, then configs).
export interface BatchBytes {
  readonly bytes: Uint8Array;
  readonly lead: number; // the length of the header at the buffer's start (0 when none leads)
  readonly ranges: readonly ByteRange[]; // each frame's span in the buffer
  readonly headerAt: ByteRange | null; // the first frame's header in the buffer (null when it has none)
}

// A run of frames whose spans are contiguous in the file: one copy of their bytes, `count` frames long.
interface Group {
  readonly start: number;
  readonly end: number;
  readonly count: number;
}

export async function batchBytesOf(
  batch: Batch,
  allocate: (size: number) => Uint8Array = (size) => new Uint8Array(size),
): Promise<BatchBytes> {
  if (batch.refs === null) throw new Error("a text batch names its frames");
  const { refs, payload } = batch;
  if (refs.length === 0) return { bytes: new Uint8Array(0), lead: 0, ranges: [], headerAt: null };
  const first = refs[0].header;
  const lead = first !== null && first.start < refs[0].start ? await leadHeaderOf(refs[0], first, batch) : null;
  const leadLength = lead?.length ?? 0;
  const groups = groupsOf(refs);
  const bytes = allocate(leadLength + groups.reduce((total, group) => total + group.end - group.start, 0));
  if (lead !== null) bytes.set(lead, 0);
  const ranges: ByteRange[] = [];
  let offset = leadLength;
  let k = 0;
  for (const group of groups) {
    bytes.set(await rangeOf(payload, group.start, group.end), offset);
    for (let n = 0; n < group.count; n++, k++) {
      ranges.push({ start: offset + refs[k].start - group.start, end: offset + refs[k].end - group.start });
    }
    offset += group.end - group.start;
  }
  let headerAt: ByteRange | null = null;
  if (lead !== null) headerAt = { start: 0, end: leadLength };
  else if (first !== null) {
    const shift = leadLength - refs[0].start;
    headerAt = { start: first.start + shift, end: first.end + shift };
  }
  return { bytes, lead: leadLength, ranges, headerAt };
}

// The frames' spans, grouped where one ends where the next starts: each group is copied once.
function groupsOf(refs: readonly FrameRef[]): Group[] {
  const groups: { start: number; end: number; count: number }[] = [];
  for (const ref of refs) {
    const last = groups[groups.length - 1];
    if (last !== undefined && last.end === ref.start) {
      last.end = ref.end;
      last.count++;
    } else groups.push({ start: ref.start, end: ref.end, count: 1 });
  }
  return groups;
}

// The bytes [start, end) of the file, from the payload's bytes or read from its file.
async function rangeOf(payload: Batch["payload"], start: number, end: number): Promise<Uint8Array> {
  if ("bytes" in payload) return payload.bytes.subarray(start - payload.from, end - payload.from);
  return new Uint8Array(await payload.file.slice(start, end).arrayBuffer());
}

// The header a frame is read under when it lies before the batch's range: read from the payload when the payload holds it,
// else the batch's governing header (a fixed-cell XDATCAR frame's).
async function leadHeaderOf(ref: FrameRef, header: ByteRange, batch: Batch): Promise<Uint8Array> {
  const { payload } = batch;
  if (header.start < payload.from) {
    if (batch.governingHeader === null) {
      throw new Error(`frame ${ref.number}: its header lies before the batch, and the batch names no governing header`);
    }
    return batch.governingHeader;
  }
  return rangeOf(payload, header.start, header.end);
}

// The bytes one frame is read from alone, in a new buffer: its span, with the header that governs it in front when that lies
// outside the span. `bytes` holds the file from offset `origin` on, and covers the span and its header.
export function frameBytes(bytes: Uint8Array, ref: FrameRef, origin = 0): Uint8Array {
  const span = bytes.subarray(ref.start - origin, ref.end - origin);
  const header = governingHeader(ref);
  if (header === null) return span.slice();
  return aloneBytes(bytes.subarray(header.start - origin, header.end - origin), span);
}

// The bytes one frame is read from alone, in a new buffer when a header is in front (else the span itself).
function aloneBytes(header: Uint8Array | null, span: Uint8Array): Uint8Array {
  if (header === null) return span;
  const alone = new Uint8Array(header.length + span.length);
  alone.set(header);
  alone.set(span, header.length);
  return alone;
}

// One frame of a batch, read alone (a copy, on the failure path only).
function frameAloneBytes(batch: BatchBytes, k: number): Uint8Array {
  const { bytes, lead, ranges } = batch;
  return aloneBytes(lead === 0 ? null : bytes.subarray(0, lead), bytes.subarray(ranges[k].start, ranges[k].end));
}

// The frames of a text batch, as DecodeInput: the whole buffer, one frame alone, or the buffer up to the first `count` frames.
export function batchSource(batch: BatchBytes): DecodeInput<Uint8Array> {
  return {
    frames: batch.ranges.length,
    whole: () => batch.bytes,
    alone: (k) => frameAloneBytes(batch, k),
    prefix: (count) => batch.bytes.subarray(0, batch.ranges[count - 1].end),
  };
}

const CR = 13;
const LF = 10;

// In place: each lone CR (a CR not followed by LF, or the last byte) becomes LF. The length is kept, so offsets hold.
export function loneCrsToLf(bytes: Uint8Array): void {
  for (let at = bytes.indexOf(CR); at >= 0; at = bytes.indexOf(CR, at + 1)) {
    if (bytes[at + 1] !== LF) bytes[at] = LF;
  }
}
