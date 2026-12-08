// Classification of lines: blank, fields, the number and count forms (README, S3), the configuration line (S4), a dump's
// ITEM: line, and matchHeader (tri-state). Every decision reads the line's bytes in place (bytes.ts); no line is decoded.

import {
  countFields,
  fieldEnd,
  integerValue,
  isInteger,
  isReal,
  isRealPrefix,
  isSeparator,
  isWordPrefix,
  skipSeparators,
  trimEnd,
  wordAt,
} from "./bytes";
import { isUnterminated, type Line } from "./lines";
import { type ByteRange } from "./types";

/** The number of fields of the line: the runs of bytes that are not spaces or tabs. 0 for a blank line. One walk. */
export function fieldCount(line: Line): number {
  return countFields(line.data, line.from, line.to);
}

/** Whether the line is blank: spaces and tabs only. */
export function isBlank(line: Line): boolean {
  return fieldCount(line) === 0;
}

/** Whether every field of the line passes test (its bounds in data, and its index). A line with no fields passes. */
function everyField(line: Line, test: (data: Uint8Array, from: number, to: number, index: number) => boolean): boolean {
  const { data, to } = line;
  let index = 0;
  for (let p = skipSeparators(data, line.from, to); p < to; index++) {
    const end = fieldEnd(data, p, to);
    if (!test(data, p, end, index)) return false;
    p = skipSeparators(data, end, to);
  }
  return true;
}

/** The line's content without its leading and trailing spaces and tabs. */
function contentOf(line: Line): ByteRange {
  const from = skipSeparators(line.data, line.from, line.to);
  return { start: from, end: trimEnd(line.data, from, line.to) };
}

/** Whether the line is one integer alone (surrounded by spaces and tabs at most). */
export function isCountLine(line: Line): boolean {
  if (fieldCount(line) !== 1) return false;
  const { start: from, end: to } = contentOf(line);
  return isInteger(line.data, from, to);
}

/** The value of a line that is one integer alone (isCountLine), or null. */
export function countValue(line: Line): number | null {
  if (!isCountLine(line)) return null;
  const { start: from, end: to } = contentOf(line);
  return integerValue(line.data, from, to);
}

/** A line of integer fields only (XDATCAR counts). */
function isCountsLine(line: Line): boolean {
  return fieldCount(line) > 0 && everyField(line, isInteger);
}

/** The atom count a counts line gives: the sum of its integers. */
function countsOf(line: Line): number {
  let sum = 0;
  everyField(line, (data, from, to) => {
    sum += integerValue(data, from, to);
    return true;
  });
  return sum;
}

/** A line of exactly one real: the XDATCAR scale factor. */
export function isScaleLine(line: Line): boolean {
  return fieldCount(line) === 1 && everyField(line, isReal);
}

/** A line of exactly three reals: an XDATCAR lattice row. */
export function isLatticeLine(line: Line): boolean {
  return fieldCount(line) === 3 && everyField(line, isReal);
}

// The first non-blank byte at or after the line's start, or -1 for a blank line.
function firstContentByte(line: Line): number {
  const at = skipSeparators(line.data, line.from, line.to);
  return at < line.to ? line.data[at] : -1;
}

const DIRECT = "D".charCodeAt(0);
const CARTESIAN = "C".charCodeAt(0);
const DIRECT_CONFIGURATION = "Direct configuration=";
const CARTESIAN_CONFIGURATION = "Cartesian configuration=";

// The configuration word a line that starts with `first` must spell, or null when the byte starts neither.
function configurationWord(first: number): string | null {
  if (first === DIRECT) return DIRECT_CONFIGURATION;
  if (first === CARTESIAN) return CARTESIAN_CONFIGURATION;
  return null;
}

/** Whether the line is an XDATCAR configuration line (S4): `Direct configuration=` or `Cartesian configuration=` after
 *  optional spaces and tabs. */
export function isConfigurationLine(line: Line): boolean {
  const word = configurationWord(firstContentByte(line));
  if (word === null) return false;
  return wordAt(line.data, skipSeparators(line.data, line.from, line.to), line.to, word);
}

/** Whether the line is a configuration line cut short: its content, without spaces and tabs at either end, is the start
 *  of one of the two words (`C` is one). Only the window's last line can be cut by the end of the file (README, Prefix). */
export function isConfigurationPrefix(line: Line): boolean {
  const word = configurationWord(firstContentByte(line));
  if (word === null) return false;
  const { start: from, end: to } = contentOf(line);
  return isWordPrefix(line.data, from, to, word);
}

const ITEM = "ITEM:";

/** Whether the line starts `ITEM:` after spaces and tabs: a LAMMPS dump block line. */
export function isItemLine(line: Line): boolean {
  return wordAt(line.data, skipSeparators(line.data, line.from, line.to), line.to, ITEM);
}

// The text after `ITEM:`, without its spaces and tabs at either end. Only for a line that isItemLine.
export function itemRest(line: Line): ByteRange {
  const colon = skipSeparators(line.data, line.from, line.to);
  return contentOf({ ...line, from: colon + ITEM.length });
}

// ---- LAMMPS dump blocks ----

/** A dump block: its name (null for a block this scanner does not know), and the bounds of each word after the name
 *  (ATOMS names its columns, BOX BOUNDS its codes). */
export interface DumpHeader {
  readonly block: string | null;
  readonly columns: readonly ByteRange[];
}

// Each block's words, matched on whole tokens: `TIME` is not `TIMESTEP`. The block's name is its words joined.
const DUMP_BLOCKS: readonly (readonly string[])[] = [
  ["NUMBER", "OF", "ATOMS"],
  ["BOX", "BOUNDS"],
  ["TIMESTEP"],
  ["ATOMS"],
  ["TIME"],
  ["UNITS"],
];

// The end of the block's words at `at`, with any spaces or tabs between them, when the words end on a token boundary
// before `to`; -1 otherwise.
function blockEnd(data: Uint8Array, at: number, to: number, words: readonly string[]): number {
  let p = at;
  for (let k = 0; k < words.length; k++) {
    if (k > 0) {
      const next = skipSeparators(data, p, to);
      if (next === p) return -1;
      p = next;
    }
    if (!wordAt(data, p, to, words[k])) return -1;
    p += words[k].length;
  }
  return p === to || isSeparator(data[p]) ? p : -1;
}

/** The block an ITEM: line starts, with its column words. Only call it on a line that isItemLine. */
export function dumpHeader(line: Line): DumpHeader {
  const rest = itemRest(line);
  const { data } = line;
  for (const words of DUMP_BLOCKS) {
    const end = blockEnd(data, rest.start, rest.end, words);
    if (end !== -1) return { block: words.join(" "), columns: fieldsIn(data, end, rest.end) };
  }
  // An unknown block: its first word names it to no one, and its columns are the words after it.
  return { block: null, columns: fieldsIn(data, fieldEnd(data, rest.start, rest.end), rest.end) };
}

// The bounds of each field of data[from, to), in order.
function fieldsIn(data: Uint8Array, from: number, to: number): ByteRange[] {
  const fields: ByteRange[] = [];
  let p = skipSeparators(data, from, to);
  while (p < to) {
    const end = fieldEnd(data, p, to);
    fields.push({ start: p, end });
    p = skipSeparators(data, end, to);
  }
  return fields;
}

// ---- matchHeader ----

/** matchHeader's answer: `yes` gives the header's configuration line index (6 or 7), its counts' end and its atoms. */
export type HeaderMatch =
  | { readonly kind: "no" }
  | { readonly kind: "prefix" }
  | { readonly kind: "yes"; readonly configAt: number; readonly end: number; readonly atoms: number };

const NO: HeaderMatch = { kind: "no" };
const PREFIX: HeaderMatch = { kind: "prefix" };

/**
 * Whether the window (window[0] is the title line, the next lines follow it) starts an XDATCAR header (README, XDATCAR). The
 * configuration lines are checked first (a cheap test on two lines), then the numeric lines.
 */
export function matchHeader(window: readonly Line[], atEnd: boolean): HeaderMatch {
  // Cheap first: a full window with no configuration line (or cut one) at 6 or 7 cannot be a header.
  if (window.length >= 8 && !mayBeConfiguration(window[6]) && !mayBeConfiguration(window[7])) return NO;
  return headerTail(window, atEnd);
}

function mayBeConfiguration(line: Line): boolean {
  return isConfigurationLine(line) || isConfigurationPrefix(line);
}

// The numeric lines, in order: the scale line at 1, three lattice rows at 2 to 4, then the layout lines.
function headerTail(window: readonly Line[], atEnd: boolean): HeaderMatch {
  if (window.length < 2) return NO;
  if (!isScaleLine(window[1])) return partial(window[1], scalePrefix(window[1]));
  for (let k = 2; k <= 4; k++) {
    if (k >= window.length) return PREFIX;
    if (!isLatticeLine(window[k])) return partial(window[k], latticePrefix(window[k]));
  }
  if (window.length <= 5) return PREFIX;
  if (isCountsLine(window[5])) return vaspFourAt(window, atEnd);
  return vaspFiveAt(window, atEnd);
}

// T1: the last line of the file may be cut short, so a header line that fails here is a prefix when the line could be
// the start of the line the header needs. Only an unterminated line can be that (the line rule).
function partial(line: Line, fits: boolean): HeaderMatch {
  return isUnterminated(line) && !isBlank(line) && fits ? PREFIX : NO;
}

// A scale line's start: at most one field, and that field a real's start.
function scalePrefix(line: Line): boolean {
  const { start: from, end: to } = contentOf(line);
  return fieldCount(line) <= 1 && isRealPrefix(line.data, from, to);
}

// A lattice row's start: at most three fields, all reals but a last one that may be a real's start.
function latticePrefix(line: Line): boolean {
  const count = fieldCount(line);
  return (
    count <= 3 &&
    everyField(
      line,
      (data, from, to, index) => isReal(data, from, to) || (index === count - 1 && isRealPrefix(data, from, to)),
    )
  );
}

// VASP 4: counts at line 5, the configuration line at 6.
function vaspFourAt(window: readonly Line[], atEnd: boolean): HeaderMatch {
  if (window.length <= 6) return PREFIX;
  if (!isConfigurationLine(window[6])) return configurationCut(window, 6, atEnd);
  return { kind: "yes", configAt: 6, end: window[5].next, atoms: countsOf(window[5]) };
}

// VASP 5: species at line 5, counts at 6, the configuration line at 7.
function vaspFiveAt(window: readonly Line[], atEnd: boolean): HeaderMatch {
  if (window.length <= 6) return PREFIX;
  if (!isCountsLine(window[6])) return partial(window[6], everyField(window[6], isInteger));
  if (window.length <= 7) return PREFIX;
  if (!isConfigurationLine(window[7])) return configurationCut(window, 7, atEnd);
  return { kind: "yes", configAt: 7, end: window[6].next, atoms: countsOf(window[6]) };
}

// A configuration line that is not whole: a prefix when it is the window's last line and the file ends there (the
// window is short), else no. A whole line that is not a configuration line was handled by the caller.
function configurationCut(window: readonly Line[], at: number, atEnd: boolean): HeaderMatch {
  return atEnd && at === window.length - 1 && isConfigurationPrefix(window[at]) ? PREFIX : NO;
}
