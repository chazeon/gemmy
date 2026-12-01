// The extended XYZ machine (README, "Machine: extended XYZ"). One state per line kind, one switch per line.

import { fieldCount, isBlank, isCountLine, textOf, trimSpaces } from "./classify";
import { isUnterminated, type Line, type Walk, walkLine } from "./lines";
import type { FrameLog } from "./log";
import type { Machine, RowRun } from "./driver";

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

// The comment's key=value pairs (T6): separated by spaces and tabs. A value is double or single quoted (a backslash
// escapes the byte after it), a {...} or [...] group (nested groups count), or one word. Only a top-level key is a key:
// text inside a value is not.
const BLANK = /[ \t]/;

// The end of the value that starts at `at`.
function valueEnd(comment: string, at: number): number {
  const open = comment[at];
  if (open === '"' || open === "'") {
    let end = at + 1;
    while (end < comment.length && comment[end] !== open) end += comment[end] === "\\" ? 2 : 1;
    return Math.min(end + 1, comment.length);
  }
  if (open === "{" || open === "[") {
    let depth = 0;
    for (let end = at; end < comment.length; end++) {
      if (comment[end] === "{" || comment[end] === "[") depth++;
      if (comment[end] === "}" || comment[end] === "]") depth--;
      if (depth === 0) return end + 1;
    }
    return comment.length;
  }
  let end = at;
  while (end < comment.length && !BLANK.test(comment[end])) end++;
  return end;
}

// The value's text: the content of a quoted value (its escapes as written), or the value as written.
function valueText(raw: string): string {
  const quoted = raw[0] === '"' || raw[0] === "'";
  return quoted && raw.length >= 2 ? raw.slice(1, -1) : raw;
}

/** The text of the comment's top-level `key` (null when it has none, or it is a bare word). */
export function commentValue(comment: string, key: string): string | null {
  let at = 0;
  while (at < comment.length) {
    while (at < comment.length && BLANK.test(comment[at])) at++;
    const nameStart = at;
    while (at < comment.length && !BLANK.test(comment[at]) && comment[at] !== "=") at++;
    const name = comment.slice(nameStart, at);
    if (comment[at] !== "=") continue;
    const valueStart = at + 1;
    at = valueEnd(comment, valueStart);
    if (name === key) return valueText(comment.slice(valueStart, at));
  }
  return null;
}

// The start of a VEC line: V, VE or VEC, after the blanks (rule B). A full VEC1 to VEC3 line is isVecLine.
function isVecPrefix(line: Line): boolean {
  return /^V(E(C)?)?$/.test(trimSpaces(textOf(line)));
}

// The columns of the frame's atom rows: the sum of the Properties widths, 4 when the comment has no Properties key.
const DEFAULT_COLUMNS = 4;

// A width is an integer (S3). A Properties value with any other width cannot be parsed (h): null.
const WIDTH = /^[0-9]+$/;

export function extxyzColumns(comment: string): number | null {
  const properties = commentValue(comment, "Properties");
  if (properties === null) return DEFAULT_COLUMNS;
  const parts = properties.split(":");
  let columns = 0;
  for (let k = 2; k < parts.length; k += 3) {
    if (!WIDTH.test(parts[k])) return null;
    columns += Number(parts[k]);
  }
  return columns;
}

function step(state: ExtxyzState, window: readonly Line[], log: FrameLog): ExtxyzState {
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
  if (isCountLine(line)) {
    log.begin(line.start);
    return { kind: "COMMENT", declared: Number(trimSpaces(textOf(line))) };
  }
  // T1: an unterminated line that is no atom count decides nothing: the file ends inside a frame that is not begun.
  if (isUnterminated(line)) {
    log.cutTail();
    return { kind: "COUNT", tail: null };
  }
  throw log.fail("should start with an atom count", log.number + 1);
}

function commentStep(declared: number, line: Line, log: FrameLog): ExtxyzState {
  const columns = extxyzColumns(textOf(line));
  if (columns === null) return { kind: "BADPROPS" };
  if (declared === 0) {
    if (log.keeps(line)) log.finish(line.next, null, null, true);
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
    log.finish(line.next, null, null, true);
    return { kind: "COUNT", tail: 0 };
  }
  return state;
}

function rowStep(state: Extract<ExtxyzState, { kind: "ROWS" }>, line: Line, log: FrameLog): ExtxyzState {
  if (isBlank(line)) return state;
  if (isUnterminated(line)) return unterminatedRow(state, line, log);
  // A bare integer with fewer fields than the columns ends the frame here (R-f'), so it cannot be a row.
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
    log.finish(line.next, null, null, true);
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
  step: (state, window, _atEnd, log) => step(state, window, log),
  rows: skipRows,
};
