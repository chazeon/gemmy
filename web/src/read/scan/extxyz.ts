// The extended XYZ machine (README, "Machine: extended XYZ"). One state per line kind, one switch per line.

import {
  fieldEnd,
  integerValue,
  isContinuation,
  isInteger,
  isSeparator,
  skipSeparators,
  trimEnd,
  wordIs,
} from "./bytes";
import { countValue, fieldCount, isBlank, isCountLine } from "./classify";
import { isUnterminated, type Line, type Walk, walkLine } from "./lines";
import { type FrameLog } from "./log";
import { type Machine, type RowRun, type ScanStep } from "./machine";
import { type ByteRange } from "./types";

/** The states. `tail` is the number of VEC lines read after the last complete frame (null when there is none). */
export type ExtxyzState =
  | { readonly kind: "COUNT"; readonly tail: number | null }
  | { readonly kind: "COMMENT"; readonly declared: number }
  | {
      readonly kind: "ROWS";
      readonly declared: number;
      readonly columns: number;
      readonly row: number;
      readonly short: number | null;
    }
  | { readonly kind: "TAILCUT" }
  /** A comment whose Properties cannot be read: the next line decides (h), and at the end the frame is a cut tail. */
  | { readonly kind: "BADPROPS" };

// S2: at most three VEC lines after a complete frame, each starting VEC1, VEC2 or VEC3.
const MAX_VEC_LINES = 3;

// A VEC line starts VEC1, VEC2 or VEC3 after its spaces and tabs (T7, as ASE reads it).
function isVecLine(line: Line): boolean {
  const { data, to } = line;
  let at = line.from;
  while (at < to && (data[at] === 0x20 || data[at] === 0x09)) at++;
  return (
    to - at >= 4 &&
    data[at] === 0x56 &&
    data[at + 1] === 0x45 &&
    data[at + 2] === 0x43 &&
    data[at + 3] >= 0x31 &&
    data[at + 3] <= 0x33
  );
}

const DOUBLE = '"'.charCodeAt(0);
const SINGLE = "'".charCodeAt(0);
const BACKSLASH = "\\".charCodeAt(0);
const EQUALS = "=".charCodeAt(0);
const COLON = ":".charCodeAt(0);
const OPEN_BRACE = "{".charCodeAt(0);
const CLOSE_BRACE = "}".charCodeAt(0);
const OPEN_BRACKET = "[".charCodeAt(0);
const CLOSE_BRACKET = "]".charCodeAt(0);

// The comment's key=value pairs (T6), read in its bytes: separated by spaces and tabs. A value is double or single quoted
// (a backslash escapes the byte after it), a {...} or [...] group (nested groups count), or one word. Only a top-level
// key is a key: text inside a value is not.

// The end of the value that starts at `at`, before `to`.
function valueEnd(data: Uint8Array, at: number, to: number): number {
  const open = at < to ? data[at] : -1;
  if (open === DOUBLE || open === SINGLE) {
    let end = at + 1;
    while (end < to && data[end] !== open) end += data[end] === BACKSLASH ? 2 : 1;
    return Math.min(end + 1, to);
  }
  if (open === OPEN_BRACE || open === OPEN_BRACKET) {
    let depth = 0;
    for (let end = at; end < to; end++) {
      if (data[end] === OPEN_BRACE || data[end] === OPEN_BRACKET) depth++;
      if (data[end] === CLOSE_BRACE || data[end] === CLOSE_BRACKET) depth--;
      if (depth === 0) return end + 1;
    }
    return to;
  }
  return fieldEnd(data, at, to);
}

// The value's content: a quoted value without its quotes (its escapes as written), or the value as written. A quoted
// value that is not closed loses its last character, as the text reading did, and a character is whole bytes.
function valueContent(data: Uint8Array, from: number, end: number): ByteRange {
  const quoted = data[from] === DOUBLE || data[from] === SINGLE;
  if (!quoted || end - from < 2) return { start: from, end };
  let cut = end - 1;
  while (cut > from + 1 && isContinuation(data[cut])) cut--;
  return { start: from + 1, end: cut };
}

/** The content of the comment's top-level `key` in line (valueContent), or null when the comment has no such key. */
export function commentValue(line: Line, key: string): ByteRange | null {
  const { data, to } = line;
  let at = line.from;
  while (at < to) {
    at = skipSeparators(data, at, to);
    const nameStart = at;
    while (at < to && !isSeparator(data[at]) && data[at] !== EQUALS) at++;
    const named = wordIs(data, nameStart, at, key);
    if (at >= to || data[at] !== EQUALS) continue;
    const valueStart = at + 1;
    const end = valueEnd(data, valueStart, to);
    if (named) return valueContent(data, valueStart, end);
    at = end;
  }
  return null;
}

// The start of a VEC line: V, VE or VEC, after the blanks (rule B). A full VEC1 to VEC3 line is isVecLine.
function isVecPrefix(line: Line): boolean {
  const { data, to } = line;
  const from = skipSeparators(data, line.from, to);
  const end = trimEnd(data, from, to);
  return wordIs(data, from, end, "V") || wordIs(data, from, end, "VE") || wordIs(data, from, end, "VEC");
}

// The columns of the frame's atom rows: the sum of the Properties widths, 4 when the comment has no Properties key.
const DEFAULT_COLUMNS = 4;

/** The columns the comment line names: the sum of its Properties widths, or null when one is not an integer (S3, h). */
function extxyzColumns(line: Line): number | null {
  const properties = commentValue(line, "Properties");
  if (properties === null) return DEFAULT_COLUMNS;
  return widthSum(line.data, properties.start, properties.end);
}

// The widths of a Properties value, name:type:width:..., are its every third field from the third. A value with a field
// that is not an integer cannot be parsed.
function widthSum(data: Uint8Array, from: number, to: number): number | null {
  let columns = 0;
  let index = 0;
  let field = from;
  for (let at = from; at <= to; at++) {
    if (at < to && data[at] !== COLON) continue;
    if (index % 3 === 2) {
      if (!isInteger(data, field, at)) return null;
      columns += integerValue(data, field, at);
    }
    index++;
    field = at + 1;
  }
  return columns;
}

function step(state: ExtxyzState, scan: ScanStep): ExtxyzState {
  const { window, log } = scan;
  const line = window[0];
  switch (state.kind) {
    case "COUNT":
      return countStep(state.tail, line, log);
    case "COMMENT":
      return commentStep(state.declared, line, log);
    case "ROWS":
      return rowStep(state, line, log);
    case "TAILCUT":
      return tailcutStep(line, log);
    case "BADPROPS":
      return badPropsStep(state, line, log);
  }
}

function countStep(tail: number | null, line: Line, log: FrameLog): ExtxyzState {
  if (tail !== null && tail < MAX_VEC_LINES && isVecLine(line)) {
    if (!log.keeps(line)) {
      log.dropPending();
      return { kind: "COUNT", tail: null };
    }
    log.extend(line.next);
    return { kind: "COUNT", tail: tail + 1 };
  }
  // Rule B: an unterminated VEC prefix (V, VE, VEC) may continue the pending frame. It is dropped unless it is the only frame.
  if (tail !== null && tail < MAX_VEC_LINES && isUnterminated(line) && isVecPrefix(line)) {
    if (!log.keeps(line)) {
      log.dropPending();
      return { kind: "COUNT", tail: null };
    }
    return { kind: "COUNT", tail };
  }
  log.flush();
  if (isBlank(line)) return { kind: "COUNT", tail: null };
  const declared = countValue(line);
  if (declared !== null) {
    log.begin(line.start);
    return { kind: "COMMENT", declared };
  }
  // T1: an unterminated line that is no atom count decides nothing: the file ends inside a frame that is not begun.
  if (isUnterminated(line)) {
    log.cutTail();
    return { kind: "COUNT", tail: null };
  }
  throw log.fail("should start with an atom count", log.number + 1);
}

function commentStep(declared: number, line: Line, log: FrameLog): ExtxyzState {
  const columns = extxyzColumns(line);
  if (columns === null) return { kind: "BADPROPS" };
  if (declared === 0) {
    if (log.keeps(line)) log.finish({ end: line.next, timestep: null, header: null, disposition: "hold" });
    return { kind: "COUNT", tail: 0 };
  }
  return { kind: "ROWS", declared, columns, row: 0, short: null };
}

// Any line after a comment with unreadable Properties means the frame is not a cut tail (h). At the end of the bytes
// the frame stays open, and the log drops it. An unterminated line decides nothing (T1).
function badPropsStep(state: ExtxyzState, line: Line, log: FrameLog): ExtxyzState {
  if (isUnterminated(line)) return state;
  throw log.possessive("'s Properties cannot be read");
}

// An unterminated row (T1) completes the frame only as its last declared row, with every column, when the log keeps it.
// Otherwise the frame stays open, and the log drops it.
function unterminatedRow(state: Extract<ExtxyzState, { kind: "ROWS" }>, line: Line, log: FrameLog): ExtxyzState {
  const last = state.row + 1 === state.declared;
  if (last && state.short === null && fieldCount(line) >= state.columns && log.keeps(line)) {
    log.finish({ end: line.next, timestep: null, header: null, disposition: "hold" });
    return { kind: "COUNT", tail: 0 };
  }
  return state;
}

function rowStep(state: Extract<ExtxyzState, { kind: "ROWS" }>, line: Line, log: FrameLog): ExtxyzState {
  if (isBlank(line)) return state;
  if (isUnterminated(line)) return unterminatedRow(state, line, log);
  // A bare integer with fewer fields than the columns ends the frame here, so it cannot be a row.
  if (isCountLine(line) && state.columns > 1) throw log.cutMiddle();
  if (state.short !== null) {
    throw log.fail(`has a row with ${state.short} fields, but its comment line names ${state.columns} columns`);
  }
  const fields = fieldCount(line);
  const row = state.row + 1;
  if (fields < state.columns) {
    if (row === state.declared) return { kind: "TAILCUT" };
    return { ...state, row, short: fields };
  }
  if (row === state.declared) {
    log.finish({ end: line.next, timestep: null, header: null, disposition: "hold" });
    return { kind: "COUNT", tail: 0 };
  }
  return { ...state, row, short: null };
}

function tailcutStep(line: Line, log: FrameLog): ExtxyzState {
  if (isBlank(line) || isUnterminated(line)) return { kind: "TAILCUT" };
  if (isCountLine(line)) throw log.cutMiddle();
  throw log.fail("should start with an atom count", log.number + 1);
}

const WALK: Walk = { stop: 0, next: 0, fields: 0 };

// The row-skip path (README, "Row-skip path"): in a ROWS state with no remembered short row, the plain rows that are not
// the last declared one are consumed in one walk each. A plain row has at least the frame's columns; blank lines are
// skipped; anything else (a short row, the last declared row, a line the input may clip) is left to the line path.
function skipRows(state: ExtxyzState, data: Uint8Array, at: number): RowRun<ExtxyzState> {
  if (state.kind !== "ROWS" || state.short !== null) return { state, at };
  let row = state.row;
  let pos = at;
  while (row < state.declared - 1 && walkLine(data, pos, WALK)) {
    if (WALK.fields === 0) {
      pos = WALK.next;
      continue;
    }
    if (WALK.fields < state.columns) break;
    row++;
    pos = WALK.next;
  }
  if (pos === at) return { state, at };
  return { state: { ...state, row }, at: pos };
}

export const extxyzMachine: Machine<ExtxyzState> = {
  lookahead: 0,
  start: { kind: "COUNT", tail: null },
  step,
  rows: skipRows,
};
