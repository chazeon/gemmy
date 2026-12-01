// The canonical frame text (types.ts, FrameTextOf). The format of a frame comes from its ref: a header range means an
// XDATCAR frame (its header is passed in), a timestep means a dump frame, and neither means an extended XYZ frame.
//
// Every batch's frames pass through here before fastatoms reads them, so the text is built in one walk over the bytes and
// one decode: the kept lines' contents, each with one LF, are copied into one buffer. Decoding line by line was most of a
// parse worker's time in Chrome (motion.md §11.16).

import { newLine, scanLine } from "./lines";
import type { FrameRef } from "./types";

const LF = 10;
const SPACE = 32;
const TAB = 9;
// A BOM inside a frame is text (only the file's first is skipped, by the driver), so the decoder keeps it.
const DECODER = new TextDecoder("utf-8", { ignoreBOM: true });

/**
 * The lines of `bytes` that `keep` keeps by index, each as its content and one LF, as bytes. Blank lines (spaces and tabs
 * only) are dropped unless `keep` names them.
 */
function linesBytes(bytes: Uint8Array, keep: (index: number) => boolean): Uint8Array {
  // Each line's content is at most its bytes, and its LF at most its terminator, but an unterminated last line gains one.
  const out = new Uint8Array(bytes.length + 1);
  let used = 0;
  const line = newLine();
  for (let at = 0, index = 0; scanLine(bytes, at, 0, true, line); at = line.next, index++) {
    if (keep(index) || !isBlankRange(bytes, line.from, line.to)) {
      out.set(bytes.subarray(line.from, line.to), used);
      used += line.to - line.from;
      out[used++] = LF;
    }
  }
  return out.subarray(0, used);
}

// Whether bytes[from, to) is spaces and tabs only.
function isBlankRange(bytes: Uint8Array, from: number, to: number): boolean {
  for (let at = from; at < to; at++) if (bytes[at] !== SPACE && bytes[at] !== TAB) return false;
  return true;
}

/** The canonical text of one frame: `span` holds the bytes [ref.start, ref.end), `header` the bytes of ref.header. */
export function frameText(span: Uint8Array, ref: FrameRef, header: Uint8Array | null): string {
  if (ref.header !== null && header !== null) {
    // A variable-cell frame's header is the first part of its span, so its body starts after the header.
    const variable = ref.header.start === ref.start;
    const body = variable ? span.subarray(ref.header.end - ref.start) : span;
    // The header's title (line 0) is kept even when blank; its other blank lines are dropped, as anywhere else.
    return DECODER.decode(linesBytes(header, (index) => index === 0)) + DECODER.decode(linesBytes(body, () => false));
  }
  if (ref.timestep !== null) return DECODER.decode(linesBytes(span, () => false));
  // An extended XYZ frame: the comment line (index 1) is kept even when blank.
  return DECODER.decode(linesBytes(span, (index) => index === 1));
}
