// The header a frame is read under, from the scanner's ranges (read/scan/types.ts FrameRef.header).
import { type ByteRange, type FrameRef } from "./types";

// The header a frame is read under when it lies outside the frame's span (a fixed-cell XDATCAR frame's), or null.
export function governingHeader(ref: FrameRef): ByteRange | null {
  return ref.header === null || ref.header.start === ref.start ? null : ref.header;
}
