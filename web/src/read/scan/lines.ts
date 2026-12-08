// The line rule (README, "Shared rules"): a line ends at LF, CRLF or a lone CR. A CR that is the last available byte
// waits for the next byte unless the push is final. The unterminated last line counts only at the final push.
//
// A line is a record the driver reuses (no object or subarray per line): its content is data[from..to), and its file
// offsets are start, end (the content's end) and next (past the terminator).

const LF = 10;
const CR = 13;

/** One line of the file. Mutable: the driver fills a ring of these. */
export interface Line {
  /** The file offset of the line's first byte. */
  start: number;
  /** The file offset just past its content. */
  end: number;
  /** The file offset just past its terminator: where the next line starts. */
  next: number;
  /** The bytes the content lies in, and the content's range in them. */
  data: Uint8Array;
  from: number;
  to: number;
}

const NO_BYTES = new Uint8Array(0);

/** Bytes that lines are read from: `bytes` start at file offset `base`; `end` says they end the input (the final push). */
export interface ScanChunk {
  readonly bytes: Uint8Array;
  readonly base: number;
  readonly end: boolean;
}

/** A line record to fill with scanLine. */
export function newLine(): Line {
  return { start: 0, end: 0, next: 0, data: NO_BYTES, from: 0, to: 0 };
}

/**
 * Fills `out` with the line that starts at chunk.bytes[at] (file offset `chunk.base + at`). Returns false when the line does
 * not complete in these bytes: an unterminated line, or a CR that is the last byte, waits unless the chunk ends the input.
 */
export function scanLine(chunk: ScanChunk, at: number, out: Line): boolean {
  const { bytes: data, base, end: final } = chunk;
  if (at >= data.length) return false;
  let stop = at;
  while (stop < data.length && data[stop] !== LF && data[stop] !== CR) stop++;
  let next: number;
  if (stop === data.length) {
    // A blank unterminated last line is no line: the file ends before it (Decided 24C, 27).
    if (!final || isSpacesOnly(data, at, stop)) return false;
    next = stop;
  } else if (data[stop] === LF) {
    next = stop + 1;
  } else if (stop + 1 === data.length) {
    // A CR that ends the bytes: its LF may still come.
    if (!final) return false;
    next = stop + 1;
  } else {
    next = data[stop + 1] === LF ? stop + 2 : stop + 1;
  }
  out.start = base + at;
  out.end = base + stop;
  out.next = base + next;
  out.data = data;
  out.from = at;
  out.to = stop;
  return true;
}

// Whether data[from, to) is spaces and tabs only (empty included).
function isSpacesOnly(data: Uint8Array, from: number, to: number): boolean {
  for (let at = from; at < to; at++) if (data[at] !== 32 && data[at] !== 9) return false;
  return true;
}

/**
 * The complete lines of `bytes`, which start at file offset `base`, as new records. The page's head sniff
 * (read/structure/head.ts) reads its lines this way.
 */
export function splitLines(bytes: Uint8Array, base: number, final: boolean): Line[] {
  const lines: Line[] = [];
  const chunk: ScanChunk = { bytes, base, end: final };
  let at = 0;
  for (;;) {
    const line = newLine();
    if (!scanLine(chunk, at, line)) return lines;
    lines.push(line);
    at = line.next - base;
  }
}

/**
 * Whether the line is the last line of the input and has no terminator. Only the final push can have one (the line rule),
 * and the end of the file may have clipped it, so it decides nothing (README, Cut policy, T1).
 */
export function isUnterminated(line: Line): boolean {
  return line.next === line.end;
}

/** What one walk over a line found: its field count (0 for a blank line), and where it ends and ends with its terminator. */
export interface Walk {
  stop: number;
  next: number;
  fields: number;
}

// Byte classes: 0 for a field separator, 1 for field content, and 2 for a line terminator.
const BYTE_KIND = new Uint8Array(256).fill(1);
BYTE_KIND[32] = BYTE_KIND[9] = 0;
BYTE_KIND[LF] = BYTE_KIND[CR] = 2;

/**
 * One walk over the line that starts at data[at]: its fields and its end, in `walk`. Returns false unless the line has
 * its terminator in these bytes: a line that waits for more bytes (or for the final push) is the line path's to decide.
 */
export function walkLine(data: Uint8Array, at: number, walk: Walk): boolean {
  let fields = 0;
  let inField = 0;
  let stop = at;
  for (; stop < data.length; stop++) {
    const kind = BYTE_KIND[data[stop]];
    if (kind === 2) break;
    fields += kind & (1 - inField);
    inField = kind;
  }
  if (stop >= data.length) return false;
  if (data[stop] === LF) walk.next = stop + 1;
  else if (stop + 1 === data.length) return false;
  else walk.next = data[stop + 1] === LF ? stop + 2 : stop + 1;
  walk.stop = stop;
  walk.fields = fields;
  return true;
}
