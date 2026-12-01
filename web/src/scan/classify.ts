// Classification of lines: blank, fields, the number and count forms (README, S3), the configuration line (S4), a dump's
// ITEM: line, and matchHeader (tri-state). Bytes are read directly where a decision needs only the fields; text is
// decoded only for the lines that need it.

import { isUnterminated, type Line } from "./lines";

const SPACE = 32;
const TAB = 9;
// A BOM is text on every line but the file's first (the driver skips that one), so the decoder keeps it.
const DECODER = new TextDecoder("utf-8", { ignoreBOM: true });

/** The number of fields of the line: the runs of bytes that are not spaces or tabs. 0 for a blank line. One walk. */
export function fieldCount(line: Line): number {
  const { data, to } = line;
  let count = 0;
  let inField = false;
  for (let at = line.from; at < to; at++) {
    const byte = data[at];
    const separator = byte === SPACE || byte === TAB;
    if (!separator && !inField) count++;
    inField = !separator;
  }
  return count;
}

/** Whether the line is blank: spaces and tabs only. */
export function isBlank(line: Line): boolean {
  return fieldCount(line) === 0;
}

/** The line's content as text (only for the lines that need it: headers, counts, comments, ITEM: lines). */
export function textOf(line: Line): string {
  return DECODER.decode(line.data.subarray(line.from, line.to));
}

/** Text without its leading and trailing spaces and tabs. No other whitespace is trimmed: \v, \f and Unicode spaces
 *  are not separators (S5), so a value that carries one is not a number. One pass from each end, no regex. */
export function trimSpaces(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && isSpaceOrTab(text.charCodeAt(start))) start++;
  while (end > start && isSpaceOrTab(text.charCodeAt(end - 1))) end--;
  return text.slice(start, end);
}

function isSpaceOrTab(code: number): boolean {
  return code === SPACE || code === TAB;
}

/** The line's fields, as text. */
export function wordsOf(line: Line): string[] {
  return textOf(line)
    .split(/[ \t]+/)
    .filter((word) => word !== "");
}

// S3: an integer is [0-9]+; a real is the POSCAR form with an optional exponent. Both alone in a field.
const INTEGER = /^[0-9]+$/;
const REAL = /^[+-]?([0-9]+(\.[0-9]*)?|\.[0-9]+)([eEdD][+-]?[0-9]+)?$/;

/** A line that is one integer alone (surrounded by spaces and tabs at most). */
export function isCountLine(line: Line): boolean {
  return fieldCount(line) === 1 && INTEGER.test(trimSpaces(textOf(line)));
}

/** A line of integer fields only (XDATCAR counts). */
export function isCountsLine(line: Line): boolean {
  const words = wordsOf(line);
  return words.length > 0 && words.every((word) => INTEGER.test(word));
}

/** The atom count a counts line gives: the sum of its integers. */
export function countsOf(line: Line): number {
  return wordsOf(line).reduce((sum, word) => sum + Number(word), 0);
}

/** A line of exactly one real: the XDATCAR scale factor. */
export function isScaleLine(line: Line): boolean {
  return fieldCount(line) === 1 && REAL.test(trimSpaces(textOf(line)));
}

/** A line of exactly three reals: an XDATCAR lattice row. */
export function isLatticeLine(line: Line): boolean {
  return fieldCount(line) === 3 && wordsOf(line).every((word) => REAL.test(word));
}

// The first non-blank byte, or -1 for a blank line.
function firstContentByte(line: Line): number {
  for (let at = line.from; at < line.to; at++) {
    if (line.data[at] !== SPACE && line.data[at] !== TAB) return line.data[at];
  }
  return -1;
}

const DIRECT = "D".charCodeAt(0);
const CARTESIAN = "C".charCodeAt(0);
// S4: `Direct configuration=` or `Cartesian configuration=`, after optional spaces and tabs.
const CONFIGURATION = /^[ \t]*(Direct|Cartesian) configuration=/;

/** Whether the line is an XDATCAR configuration line. The first byte is checked before any text is decoded. */
export function isConfigurationLine(line: Line): boolean {
  const first = firstContentByte(line);
  if (first !== DIRECT && first !== CARTESIAN) return false;
  return CONFIGURATION.test(textOf(line));
}

/** Whether the line is a configuration line cut short: its text, without spaces and tabs at either end, starts one of
 *  the two words (`C` is one). Only the window's last line can be cut by the end of the file (README, Prefix). */
export function isConfigurationPrefix(line: Line): boolean {
  const first = firstContentByte(line);
  if (first !== DIRECT && first !== CARTESIAN) return false;
  const text = trimSpaces(textOf(line));
  return "Direct configuration=".startsWith(text) || "Cartesian configuration=".startsWith(text);
}

const ITEM = [..."ITEM:"].map((char) => char.charCodeAt(0));

/** Whether the line starts `ITEM:` after spaces and tabs: a LAMMPS dump block line (the bytes only, no decoding). */
export function isItemLine(line: Line): boolean {
  let at = line.from;
  while (at < line.to && (line.data[at] === SPACE || line.data[at] === TAB)) at++;
  return ITEM.every((byte, k) => at + k < line.to && line.data[at + k] === byte);
}

// ---- LAMMPS dump blocks ----

/** A dump block: its name and its column words (ATOMS names its columns, BOX BOUNDS its codes). */
export interface DumpHeader {
  readonly block: string;
  readonly columns: string[];
}

const DUMP_BLOCKS = ["NUMBER OF ATOMS", "BOX BOUNDS", "TIMESTEP", "ATOMS", "TIME", "UNITS"];
// Each block's words, with any whitespace between them, matched on a token boundary (R-e).
const DUMP_BLOCK_PATTERNS = DUMP_BLOCKS.map((name) => ({
  name,
  pattern: new RegExp(`^${name.split(" ").join("[ \\t]+")}(?=[ \\t]|$)`),
}));

/** The block an ITEM: line starts, with its columns. Only call it on a line that isItemLine. */
export function dumpHeader(line: Line): DumpHeader {
  const rest = trimSpaces(trimSpaces(textOf(line)).slice("ITEM:".length));
  const found = DUMP_BLOCK_PATTERNS.find(({ pattern }) => pattern.test(rest));
  const block = found === undefined ? rest.split(/[ \t]+/)[0] : found.name;
  const named = found === undefined ? block : (rest.match(found.pattern)?.[0] ?? block);
  const columns = trimSpaces(rest.slice(named.length))
    .split(/[ \t]+/)
    .filter((word) => word !== "");
  return { block, columns };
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
 * Whether the window (window[0] is the title line, the next lines follow it) starts an XDATCAR header (README,
 * XDATCAR). The configuration lines are checked first (a cheap test on two lines), then the numeric lines.
 */
export function matchHeader(window: readonly Line[], atEnd: boolean): HeaderMatch {
  // Cheap first: a full window with no configuration line (or cut one) at 6 or 7 cannot be a header.
  if (window.length >= 8 && !mayBeConfiguration(window[6]) && !mayBeConfiguration(window[7])) return NO;
  return headerTail(window, atEnd);
}

function mayBeConfiguration(line: Line): boolean {
  return isConfigurationLine(line) || isConfigurationPrefix(line);
}

// A real, or the start of one (T1: an unterminated line may be clipped): the exact prefixes of the S3 real grammar, so
// `D`, `1.1.` and `0.10.1` are not. An exponent follows a mantissa with a digit, and its sign and digits may be cut.
const REAL_PREFIX = /^[+-]?(?:(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eEdD][+-]?[0-9]*)?|\.?)$/;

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
  return fieldCount(line) <= 1 && REAL_PREFIX.test(trimSpaces(textOf(line)));
}

// A lattice row's start: at most three fields, all reals but a last one that may be a real's start.
function latticePrefix(line: Line): boolean {
  const words = wordsOf(line);
  return (
    words.length <= 3 && words.every((word, k) => REAL.test(word) || (k === words.length - 1 && REAL_PREFIX.test(word)))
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
  if (!isCountsLine(window[6]))
    return partial(
      window[6],
      wordsOf(window[6]).every((word) => INTEGER.test(word)),
    );
  if (window.length <= 7) return PREFIX;
  if (!isConfigurationLine(window[7])) return configurationCut(window, 7, atEnd);
  return { kind: "yes", configAt: 7, end: window[6].next, atoms: countsOf(window[6]) };
}

// A configuration line that is not whole: a prefix when it is the window's last line and the file ends there (the
// window is short), else no. A whole line that is not a configuration line was handled by the caller.
function configurationCut(window: readonly Line[], at: number, atEnd: boolean): HeaderMatch {
  return atEnd && at === window.length - 1 && isConfigurationPrefix(window[at]) ? PREFIX : NO;
}
