// A text batch decoded (design §1 L2): the bytes of its frames, their canonical text and one readAll call under the file's
// row. It runs in a parse worker, in the motion worker, and in the error paths of the read.
import { frameText } from "../scan/frame-text";
import type { FrameRef } from "../scan/types";
import { errorText } from "../errors";
import { readStructure, type ReadStructureOptions } from "../structure/fastatoms";
import { readFrameBatch } from "../structure/fastatoms-batch";
import { titledText } from "../structure/read-prep";
import type { ReaderEntry } from "../structure/readers";
import type { Structure } from "../structure/structure";
import type { Batch, RawFrame, TextFrames } from "./frame-source";

// The bytes of a batch's frames, as a worker has them.
export async function batchBytes(frames: TextFrames): Promise<Uint8Array> {
  if ("bytes" in frames) return frames.bytes;
  return new Uint8Array(await frames.file.slice(frames.from, frames.to).arrayBuffer());
}

// The canonical text of a batch's frames, one after another (frameText), joined by line breaks so the reader reads them in
// one call. `bytes` are the batch's frame bytes, from the batch's start in the file.
export function batchText(batch: Batch, bytes: Uint8Array): string {
  return batch.refs.map((ref) => frameTextIn(batch, ref, bytes, batch.frames.from)).join("");
}

// One frame's text. Its header is its own when that lies inside its span (a variable-cell XDATCAR frame), else the batch's.
export function frameTextIn(batch: Batch, ref: FrameRef, bytes: Uint8Array, origin: number): string {
  const span = bytes.subarray(ref.start - origin, ref.end - origin);
  if (ref.header === null) return frameText(span, ref, null);
  // An XDATCAR frame's title may be blank: the reader reads it as the placeholder (fastatoms titledText), frame by frame.
  const text = frameText(
    span,
    ref,
    ref.header.start === ref.start ? span.subarray(0, ref.header.end - ref.start) : (batch.header?.bytes ?? null),
  );
  return titledText(text);
}

// One frame read the exact way (readStructure on its canonical text), as the page reads a single frame. A failure names the
// frame, as a batch's refused frame is named. Used by the error paths: frame 1 (open) and a frame that differs from frame 1.
export function readFrameExact(text: string, number: number, options: ReadStructureOptions): Structure {
  try {
    return readStructure(text, options).structure;
  } catch (error) {
    throw new Error(`${options.fileName}: frame ${number}: ${errorText(error)}`);
  }
}

// The frames of a batch, read with one readAll call under the file's row: the frames' canonical text, read together, each
// with its number and timestep. The reader's error passes as it is.
export function decodeBatch(
  batch: Batch,
  bytes: Uint8Array,
  options: ReadStructureOptions,
  reader: ReaderEntry,
): RawFrame[] {
  const frames = readFrameBatch(batchText(batch, bytes), options, reader);
  return frames.map((frame, k) => ({ ...frame, number: batch.refs[k].number, timestep: batch.refs[k].timestep }));
}
