import { concat } from "@/core/bytes/concat";
import { type ByteSource } from "@/core/bytes/source";
import { createScanner } from "@/read/scan/driver";
import { type FrameRef, type FrameScanner, type ScanCursor } from "@/read/scan/types";

// The complete frames a head needs to say a file is a trajectory: frame 1 and one more.
export const MIN_FRAMES = 2;
const LF = 10;
const CR = 13;
// The head budget doubles while no two frames are open (head.ts gives the first budget and the cap).
const HEAD_GROWTH = 2;

// The scan of a file's head: the scanner, the refs it found, the bytes read (the whole file when the head reached the cap),
// whether the read went past the cap, and the error its push threw, if any.
export interface ScannedHead {
  readonly name: string;
  readonly scanner: FrameScanner;
  readonly refs: FrameRef[];
  bytes: Uint8Array;
  readonly failed: { readonly thrown: unknown } | null;
  // Whether the head stopped at two frames opened, before the file's end: its first frame is then complete (the scanner has
  // opened a second), as the page's former head read judged it (a trajectory with one complete ref).
  readonly decided: boolean;
  readonly tooLarge: boolean;
  readonly cap: number;
}

// The head's bytes and refs: chunks are pushed to the scanner as they are read, until it has two frames (a trajectory's head is
// its first frame) or the stream ends (a whole file, which the scanner finishes). The head budget doubles while no two frames
// are open, up to the cap; past the cap the whole file is read, for its last frame. A push that throws stops the scan;
// the bytes are still read to the end, for a whole-file read. A throw with a row decided is the read's error (decide); with
// none, the file is one structure and its refs are dropped.
export async function scanHead(source: ByteSource, name: string, head: number, cap: number): Promise<ScannedHead> {
  let scanner = createScanner(name);
  let budget = head;
  let read = 0;
  const parts: Uint8Array[] = [];
  const refs: FrameRef[] = [];
  let failed: { thrown: unknown } | null = null;
  let decided = false;
  let tooLarge = false;
  for await (const chunk of source.stream()) {
    parts.push(chunk);
    read += chunk.byteLength;
    if (failed === null) {
      const before = scanner.cursor;
      try {
        refs.push(...scanner.push(chunk));
      } catch {
        // A push that throws loses the refs of the frames before its error, so the bytes from the cursor where the push began
        // (the lines the scanner held back are among them) are scanned again line by line (scanLines).
        const again = scanLines(name, before, concat(parts).subarray(before.offset), read >= cap || tooLarge);
        scanner = again.scanner;
        refs.push(...again.refs);
        failed = again.failed;
      }
    }
    if (failed === null && !tooLarge && scanner.cursor.frames >= MIN_FRAMES) {
      decided = true;
      break;
    }
    // The budget doubles while the read has passed it, and is past the cap once the read has passed the cap: such a head is
    // a first frame larger than the cap (the same rule as the page's former head read, which judged each budget before the next chunk).
    while (read >= budget && !tooLarge) {
      if (budget >= cap) tooLarge = true;
      else budget = Math.min(budget * HEAD_GROWTH, cap);
    }
  }
  if (!decided && failed === null) {
    try {
      refs.push(...scanner.finish());
    } catch (thrown) {
      failed = { thrown };
    }
  }
  if (failed !== null && scanner.cursor.row === null) refs.length = 0;
  return { name, scanner, refs, bytes: concat(parts), failed, decided, tooLarge, cap };
}

// The bytes from `from`'s offset, pushed a line at a time. A line that decides an error ends the scan. An error the head passes over keeps the scanner before that line (its cursor is where the file's bytes resume). The
// error is the head's, unless
// the head has two frames open already and it does not read on past this chunk (`whole` false): a later frame's error is then the
// read's, and the worker finds it, after the frames before it.
function scanLines(
  name: string,
  from: ScanCursor,
  bytes: Uint8Array,
  whole: boolean,
): { scanner: FrameScanner; refs: FrameRef[]; failed: { thrown: unknown } | null } {
  const scanner = createScanner(name, from);
  const refs: FrameRef[] = [];
  let at = 0;
  while (at < bytes.length) {
    const good = scanner.cursor;
    try {
      refs.push(...scanner.push(bytes.subarray(at, lineEnd(bytes, at))));
    } catch (thrown) {
      // The error is the read's: the scanner that threw gives the row the error is read under (decide).
      if (!whole && good.frames >= MIN_FRAMES) return { scanner: createScanner(name, good), refs, failed: null };
      return { scanner, refs, failed: { thrown } };
    }
    at = lineEnd(bytes, at);
  }
  return { scanner, refs, failed: null };
}

// The offset after the line that starts at `at`: after its LF, or after a CR that no LF follows, or the chunk's end.
function lineEnd(chunk: Uint8Array, at: number): number {
  for (let k = at; k < chunk.length; k++) {
    if (chunk[k] === LF) return k + 1;
    if (chunk[k] === CR && chunk[k + 1] !== LF) return k + 1;
  }
  return chunk.length;
}
