// LAMMPS dump text read straight from its UTF-8 bytes. A dump batch is handed to fastatoms as bytes,
// so gemmy's own reads of the same batch (the ITEM: lines, the frame cuts, each frame's origin, the ids and the element
// column) find their places by byte position in those bytes, and no JS string is made for the rows. The tests check these
// functions against a line-by-line reading of the text. The two edits (hideAtomsColumns, neutralizeColumn) change the bytes
// in place and keep every length, so the offsets the reads found stay valid.
import { type Vec3 } from "@/core/model/ids";
import { fieldEnd, skipSeparators, wordAt } from "@/read/scan/bytes";
import { type DumpHeader, dumpHeader } from "@/read/scan/classify";
import { type Line } from "@/read/scan/lines";
import { type ByteRange } from "@/read/scan/types";
import { type TextColumn } from "./text-column";

export interface ByteSpan {
  readonly start: number;
  readonly end: number;
}

// One ITEM: line: its line start (at its leading blanks), its content end (before its LF or CR), and its block (the scanner's
// header; its column words are byte bounds, named by columnNamesIn).
export interface ItemSpan extends ByteSpan {
  readonly header: DumpHeader;
}

// A frame of a dump batch: its span, and the ITEM: lines inside it, in order. The reads of a frame take its items from here,
// so the bytes are searched for ITEM: once per batch (frameItems).
export interface FrameItems extends ByteSpan {
  readonly items: readonly ItemSpan[];
}

const DECODER = new TextDecoder("utf-8", { ignoreBOM: true });
const LF = 10;
const CR = 13;
const SPACE = 32;
const LOWER_A = 97;
const LOWER_Z = 122;
const CASE_OFFSET = 32; // a lower-case ASCII letter less this is its upper case
const CAPITAL_X = 88;
const ITEM = "ITEM:";
// A UTF-8 byte order mark, as the bytes of a binary string (wordAt compares the bytes with its char codes).
const BOM = "ï»¿";

// Whether bytes[from, at) is a line's lead before ITEM: (spaces and tabs only). A BOM counts as blank, as a text read
// trims it.
function isLead(bytes: Uint8Array, from: number, at: number): boolean {
  let k = from;
  while (k < at) {
    const next = skipSeparators(bytes, k, at);
    if (next > k) k = next;
    else if (wordAt(bytes, k, at, BOM)) k += BOM.length;
    else return false;
  }
  return true;
}

// The first "ITEM:" in bytes[from, to), or -1. Only its first byte is searched for in the buffer; the rest is checked in place.
function findMark(bytes: Uint8Array, from: number, to: number): number {
  const view = bytes.subarray(0, to);
  for (let at = view.indexOf(ITEM.charCodeAt(0), from); at >= 0; at = view.indexOf(ITEM.charCodeAt(0), at + 1)) {
    if (wordAt(bytes, at, to, ITEM)) return at;
  }
  return -1;
}

// The start of the line that holds `at`, not before `from`. A line starts after an LF or a CR (the line rule: LF, CRLF or a
// lone CR ends a line).
function lineStartOf(bytes: Uint8Array, from: number, at: number): number {
  let k = at;
  while (k > from && bytes[k - 1] !== LF && bytes[k - 1] !== CR) k--;
  return k;
}

// Where the line that starts at `at` ends, before its LF or CR (its content), or `to`. The search for the LF is native, and
// the CR is searched for within the line only, so a file with no CR is read as fast as before.
function lineEndOf(bytes: Uint8Array, at: number, to: number): number {
  const lf = bytes.subarray(0, to).indexOf(LF, at);
  const stop = lf < 0 ? to : lf;
  const cr = bytes.subarray(at, stop).indexOf(CR);
  return cr < 0 ? stop : at + cr;
}

// The start of the line after the one whose content ends at `end`: past its terminator (LF, CRLF or a lone CR), or `to`.
function nextLineOf(bytes: Uint8Array, end: number, to: number): number {
  if (end >= to) return to;
  return bytes[end] === CR && end + 1 < to && bytes[end + 1] === LF ? end + 2 : end + 1;
}

// The bytes of the ITEM: line that starts at `from` and holds `end` as its content end, as a scanner line (the block's
// words are read by the scanner's dumpHeader).
function itemLineIn(bytes: Uint8Array, from: number, end: number): Line {
  return { start: from, end, next: end, data: bytes, from, to: end };
}

// The ITEM: lines of bytes[from, to), in order (an ITEM: line has only blanks before ITEM:). A span runs from the line's
// start to its content end (before its LF or CR); the CR of a CRLF is the line's terminator, not its text.
export function itemSpans(bytes: Uint8Array, from = 0, to = bytes.length): ItemSpan[] {
  const items: ItemSpan[] = [];
  for (let at = findMark(bytes, from, to); at >= 0; at = findMark(bytes, lineEndOf(bytes, at, to), to)) {
    const start = lineStartOf(bytes, from, at);
    const end = lineEndOf(bytes, at, to);
    if (isLead(bytes, start, at)) items.push({ start, end, header: dumpHeader(itemLineIn(bytes, at, end)) });
  }
  return items;
}

// The frames of bytes[from, to), each from its ITEM: TIMESTEP line to the next one; a block before the first TIMESTEP
// belongs to the first frame. Concatenated, they cover [from, to). The ITEM: lines are found once, over the whole range, and
// each frame takes the ones that start inside it.
export function frameItems(bytes: Uint8Array, from = 0, to = bytes.length): FrameItems[] {
  if (from >= to) return [];
  const items = itemSpans(bytes, from, to);
  const timesteps = items.filter((item) => item.header.block === "TIMESTEP").map((item) => item.start);
  const cuts = timesteps[0] === from ? timesteps : [from, ...timesteps.slice(1)];
  let next = 0;
  return cuts.map((start, k) => {
    const end = k + 1 < cuts.length ? cuts[k + 1] : to;
    const own: ItemSpan[] = [];
    while (next < items.length && items[next].start < end) own.push(items[next++]);
    return { start, end, items: own };
  });
}

// The names of an ITEM: line's column words, decoded (the words the header's bounds give; only a name is decoded).
export function columnNamesIn(bytes: Uint8Array, item: ItemSpan): string[] {
  return item.header.columns.map((column) => nameOf(bytes, column));
}

function nameOf(bytes: Uint8Array, column: ByteRange): string {
  return DECODER.decode(bytes.subarray(column.start, column.end));
}

// The next `count` lines after the line whose content ends at `from`, within bytes[from, to) (fewer at the end), decoded. A
// blank line is skipped, as the canonical text skips it, so a blank line between a box's rows does not count as a row.
function rowLinesAfter(bytes: Uint8Array, from: number, to: number, count: number): string[] {
  const lines: string[] = [];
  for (let start = nextLineOf(bytes, from, to); lines.length < count && start < to; ) {
    const end = lineEndOf(bytes, start, to);
    if (skipSeparators(bytes, start, end) !== end) lines.push(DECODER.decode(bytes.subarray(start, end)));
    start = nextLineOf(bytes, end, to);
  }
  return lines;
}

// R1: a frame's origin from its BOX BOUNDS block, checked on the R1 fixtures (tests/fixtures/reader-contract/R1-*). A tilted
// box reads each bound's tilt by the header's tilt name, the origin is the lower corner, and a general triclinic box
// (`abc origin`) gives its origin as the fourth word of each vector line. Only the three box lines are decoded. A frame
// with no BOX BOUNDS block has the origin zero.
export function originIn(bytes: Uint8Array, frame: FrameItems): Vec3 {
  const box = frame.items.find((item) => item.header.block === "BOX BOUNDS");
  if (box === undefined) return [0, 0, 0];
  const names = columnNamesIn(bytes, box);
  const rows = rowLinesAfter(bytes, box.end, frame.end, 3).map((line) =>
    line
      .replace(/^[ \t]+|[ \t]+$/g, "")
      .split(/[ \t]+/)
      .map(Number),
  );
  if (names.includes("abc")) return [rows[0][3], rows[1][3], rows[2][3]];
  const tilt = (name: string): number => {
    const line = names.indexOf(name);
    return line >= 0 && line < 3 && rows[line].length > 2 ? rows[line][2] : 0;
  };
  const xy = tilt("xy");
  const xz = tilt("xz");
  const yz = tilt("yz");
  return [rows[0][0] - Math.min(0, xy, xz, xy + xz), rows[1][0] - Math.min(0, yz), rows[2][0]];
}

// The ATOMS blocks of a frame, each with its rows: from the line after its header to the next ITEM: line (or the frame's end).
function atomRowSpans(bytes: Uint8Array, frame: FrameItems): ByteSpan[] {
  const rows: ByteSpan[] = [];
  frame.items.forEach((item, k) => {
    if (item.header.block !== "ATOMS") return;
    rows.push({
      start: nextLineOf(bytes, item.end, frame.end),
      end: k + 1 < frame.items.length ? frame.items[k + 1].start : frame.end,
    });
  });
  return rows;
}

// The bounds of the word at `index` of bytes[start, end), a line's content, or null for a blank line or a line with fewer
// words. Words are split on spaces and tabs only (S5).
function wordIn(bytes: Uint8Array, start: number, end: number, index: number): ByteSpan | null {
  let at = start;
  for (let seen = 0; ; seen++) {
    const word = skipSeparators(bytes, at, end);
    if (word === end) return null;
    const wordEnd = fieldEnd(bytes, word, end);
    if (seen === index) return { start: word, end: wordEnd };
    at = wordEnd;
  }
}

// Byte offsets for one word per ATOMS row in file order. Missing words contribute no offset.
export function columnIn(bytes: Uint8Array, frames: readonly FrameItems[], column: number): TextColumn {
  const spans = frames.flatMap((frame) => atomRowSpans(bytes, frame).slice(0, 1));
  const size = spans.reduce((total, rows) => total + rows.end - rows.start, 0);
  let start = new Uint32Array(Math.max(1, Math.ceil(size / 32)));
  let end = new Uint32Array(start.length);
  let count = 0;
  for (const rows of spans) {
    for (let line = rows.start; line < rows.end; ) {
      const stop = lineEndOf(bytes, line, rows.end);
      const word = wordIn(bytes, line, stop, column);
      if (word !== null) {
        if (count === start.length) {
          start = growOffsets(start);
          end = growOffsets(end);
        }
        start[count] = word.start;
        end[count++] = word.end;
      }
      line = nextLineOf(bytes, stop, rows.end);
    }
  }
  return { bytes, start: start.subarray(0, count), end: end.subarray(0, count) };
}

function growOffsets(offsets: Uint32Array): Uint32Array {
  const grown = new Uint32Array(2 * offsets.length);
  grown.set(offsets);
  return grown;
}

// In place: in each ATOMS header line of the frames, every column name in `hidden` is turned to its ASCII upper case (id -> ID,
// xs -> XS, ix -> IX). The names are the header's column words, so the line's leading "ITEM:" and the ATOMS keyword are kept.
// Lengths are kept, rows are not touched.
export function hideAtomsColumns(bytes: Uint8Array, frames: readonly FrameItems[], hidden: ReadonlySet<string>): void {
  for (const frame of frames) {
    for (const item of frame.items) {
      if (item.header.block !== "ATOMS") continue;
      for (const column of item.header.columns) {
        if (hidden.has(nameOf(bytes, column))) upperCaseIn(bytes, column);
      }
    }
  }
}

// In place: the lower-case ASCII letters of bytes[span] become upper case.
function upperCaseIn(bytes: Uint8Array, span: ByteRange): void {
  for (let k = span.start; k < span.end; k++) {
    if (bytes[k] >= LOWER_A && bytes[k] <= LOWER_Z) bytes[k] -= CASE_OFFSET;
  }
}

// In place: in the ATOMS rows of the frames, the word at `column` becomes "X" followed by blanks up to the word's length.
// Header lines are not touched.
export function neutralizeColumn(bytes: Uint8Array, frames: readonly FrameItems[], column: number): void {
  for (const frame of frames) {
    for (const rows of atomRowSpans(bytes, frame)) {
      for (let line = rows.start; line < rows.end; ) {
        const stop = lineEndOf(bytes, line, rows.end);
        const word = wordIn(bytes, line, stop, column);
        if (word !== null) {
          bytes[word.start] = CAPITAL_X;
          for (let k = word.start + 1; k < word.end; k++) bytes[k] = SPACE;
        }
        line = nextLineOf(bytes, stop, rows.end);
      }
    }
  }
}
