// The LAMMPS dump machine (README, "Machine: LAMMPS dump"). A frame is begun by its leading block and completed by
// its last line of content; a block body is one state.

import { dumpHeader, fieldCount, isBlank, isItemLine, textOf, trimSpaces } from "./classify";
import type { Machine, RowRun } from "./driver";
import { isUnterminated, type Line, type Walk, walkLine } from "./lines";
import type { FrameLog } from "./log";

/** The ATOMS block of a frame: whether it has begun, its column count, its rows, and a remembered short row (S1). */
export interface DumpAtoms {
  readonly begun: boolean;
  readonly columns: number;
  readonly rows: number;
  readonly short: number | null;
}

/** A frame's bookkeeping. `step` and `count` are null until their blocks are read; `box` counts its lines (of 3). */
export interface DumpFrame {
  readonly step: number | null;
  readonly count: number | null;
  readonly box: number;
  readonly atoms: DumpAtoms;
  /** The ONCE_BLOCKS the frame has read so far: a second one is an error (g). */
  readonly seen: readonly string[];
}

// The blocks a frame holds at most once (g). Other blocks (TIME, UNITS, EXTRA and the like) may repeat.
const ONCE_BLOCKS = ["NUMBER OF ATOMS", "BOX BOUNDS", "ATOMS"];

/** The states: the body of a block (TS, NUM, BOX, ATOMS), or no block body (SKIP). */
export type DumpState =
  | { readonly kind: "SKIP"; readonly frame: DumpFrame }
  | { readonly kind: "TS"; readonly frame: DumpFrame }
  | { readonly kind: "NUM"; readonly frame: DumpFrame }
  | { readonly kind: "BOX"; readonly frame: DumpFrame }
  | { readonly kind: "ATOMS"; readonly frame: DumpFrame };

const BOX_LINES = 3;

function freshFrame(): DumpFrame {
  return { step: null, count: null, box: 0, atoms: { begun: false, columns: 0, rows: 0, short: null }, seen: [] };
}

// A frame is complete when it has its step, count, box and every declared row.
function isComplete(frame: DumpFrame): boolean {
  return (
    frame.step !== null &&
    frame.count !== null &&
    frame.box === BOX_LINES &&
    frame.atoms.begun &&
    frame.atoms.rows === frame.count
  );
}

// Emits the frame if it has just completed (the log only emits an open frame, so a closed one is left alone). The line
// that completes it is the last line read; an unterminated one completes only the first frame (T1, log.keeps).
function settle(frame: DumpFrame, line: Line, log: FrameLog): void {
  if (log.isOpen && isComplete(frame) && log.keeps(line)) log.finish(line.next, frame.step, null);
}

// The block names an unterminated ITEM: line may be the clipped start of (T1): a frame's opening block.
const OPENERS = ["TIMESTEP", "TIME", "UNITS"];

// The text after `ITEM:` (spaces and tabs trimmed), for an ITEM: line.
function itemRest(line: Line): string {
  return trimSpaces(trimSpaces(textOf(line)).slice("ITEM:".length));
}

// An unterminated ITEM: line decides nothing (T1). It begins a frame when it is an opener or the start of one (the frame
// then stays cut). An ATOMS header that would complete the frame completes it only for the first frame (settle).
function unterminatedBlock(frame: DumpFrame, line: Line, log: FrameLog): DumpState {
  const rest = itemRest(line);
  if (OPENERS.some((name) => name.startsWith(rest))) {
    if (log.isOpen) return { kind: "SKIP", frame };
    log.begin(line.start);
    return { kind: "SKIP", frame: freshFrame() };
  }
  const { block, columns } = dumpHeader(line);
  if (!log.isOpen || block !== "ATOMS" || frame.count === null || frame.seen.includes("ATOMS")) {
    return { kind: "SKIP", frame };
  }
  const begun = {
    ...frame,
    seen: [...frame.seen, "ATOMS"],
    atoms: { begun: true, columns: columns.length, rows: 0, short: null },
  };
  settle(begun, line, log);
  return { kind: "ATOMS", frame: begun };
}

function step(state: DumpState, window: readonly Line[], log: FrameLog): DumpState {
  const line = window[0];
  switch (state.kind) {
    case "SKIP":
      return isItemLine(line) ? blockStep(state.frame, line, log) : state;
    case "TS":
      return timestepStep(state.frame, line, log);
    case "NUM":
      return countStep(state.frame, line, log);
    case "BOX":
      return boxStep(state.frame, line, log);
    case "ATOMS":
      return isItemLine(line) ? blockStep(state.frame, line, log) : rowStep(state.frame, line, log);
  }
}

// An ITEM: line that opens a block (outside a TS, NUM or BOX body, which reject it).
function blockStep(frame: DumpFrame, line: Line, log: FrameLog): DumpState {
  if (isUnterminated(line)) return unterminatedBlock(frame, line, log);
  const { block, columns } = dumpHeader(line);
  if (block === "TIMESTEP") {
    const startsFrame = !log.isOpen || frame.step !== null || frame.atoms.begun;
    if (!startsFrame) return { kind: "TS", frame };
    log.begin(line.start);
    return { kind: "TS", frame: freshFrame() };
  }
  if (block === "TIME" || block === "UNITS") {
    const startsFrame = !log.isOpen || frame.atoms.begun;
    if (!startsFrame) return { kind: "SKIP", frame };
    log.begin(line.start);
    return { kind: "SKIP", frame: freshFrame() };
  }
  if (!log.isOpen) return { kind: "SKIP", frame };
  if (!ONCE_BLOCKS.includes(block)) return { kind: "SKIP", frame };
  if (frame.seen.includes(block)) throw log.fail(`has a second ITEM: ${block} block`);
  const once = { ...frame, seen: [...frame.seen, block] };
  if (block === "NUMBER OF ATOMS") return { kind: "NUM", frame: once };
  if (block === "BOX BOUNDS") return { kind: "BOX", frame: once };
  if (once.count === null) throw log.fail("has an ITEM: ATOMS block before its ITEM: NUMBER OF ATOMS");
  const begun = { begun: true, columns: columns.length, rows: 0, short: null };
  const next = { ...once, atoms: begun };
  settle(next, line, log);
  return { kind: "ATOMS", frame: next };
}

// The TIMESTEP body: its first non-blank line is the integer.
function timestepStep(frame: DumpFrame, line: Line, log: FrameLog): DumpState {
  if (isBlank(line)) return { kind: "TS", frame };
  if (isUnterminated(line)) return { kind: "TS", frame };
  const text = trimSpaces(textOf(line));
  if (isItemLine(line) || !/^[0-9]+$/.test(text)) throw log.fail("has an ITEM: TIMESTEP block with no number");
  const next = { ...frame, step: Number(text) };
  settle(next, line, log);
  return { kind: "SKIP", frame: next };
}

// The NUMBER OF ATOMS body: its first non-blank line is the count.
function countStep(frame: DumpFrame, line: Line, log: FrameLog): DumpState {
  if (isBlank(line)) return { kind: "NUM", frame };
  if (isUnterminated(line)) return { kind: "NUM", frame };
  const text = trimSpaces(textOf(line));
  if (isItemLine(line) || !/^[0-9]+$/.test(text)) throw log.fail("has an ITEM: NUMBER OF ATOMS block with no count");
  const next = { ...frame, count: Number(text) };
  settle(next, line, log);
  return { kind: "SKIP", frame: next };
}

// The BOX BOUNDS body: exactly three lines; a block that ends before its third line is an error.
function boxStep(frame: DumpFrame, line: Line, log: FrameLog): DumpState {
  if (isBlank(line)) return { kind: "BOX", frame };
  if (isItemLine(line) && isUnterminated(line)) return { kind: "BOX", frame };
  if (isItemLine(line)) throw log.fail(`has a BOX BOUNDS block with ${frame.box} lines, but it needs ${BOX_LINES}`);
  const next = { ...frame, box: frame.box + 1 };
  settle(next, line, log);
  return { kind: next.box === BOX_LINES ? "SKIP" : "BOX", frame: next };
}

// An ATOMS body row (S1: fewer fields is short, more is the R-a error at once).
// An unterminated row (T1) counts as the frame's last row only when it has every column and the frame keeps (settle);
// any other unterminated row leaves the frame open, and the log drops it.
function unterminatedRow(frame: DumpFrame, line: Line, log: FrameLog): DumpState {
  const atoms = frame.atoms;
  const last = frame.count !== null && atoms.rows + 1 === frame.count;
  if (!last || atoms.short !== null || fieldCount(line) !== atoms.columns) return { kind: "ATOMS", frame };
  const next = { ...frame, atoms: { ...atoms, rows: atoms.rows + 1 } };
  settle(next, line, log);
  return { kind: "ATOMS", frame: next };
}

function rowStep(frame: DumpFrame, line: Line, log: FrameLog): DumpState {
  if (isBlank(line)) return { kind: "ATOMS", frame };
  if (isUnterminated(line)) return unterminatedRow(frame, line, log);
  const atoms = frame.atoms;
  if (atoms.short !== null) {
    throw log.fail(`has a row with ${atoms.short} fields, but its ITEM: ATOMS names ${atoms.columns} columns`);
  }
  if (atoms.rows === frame.count) throw log.fail("has more atom rows than its ITEM: NUMBER OF ATOMS declares");
  const fields = fieldCount(line);
  if (fields > atoms.columns) {
    throw log.fail(`has a row with ${fields} fields, but its ITEM: ATOMS names ${atoms.columns} columns`);
  }
  if (fields < atoms.columns) return { kind: "ATOMS", frame: { ...frame, atoms: { ...atoms, short: fields } } };
  const next = { ...frame, atoms: { ...atoms, rows: atoms.rows + 1 } };
  settle(next, line, log);
  return { kind: "ATOMS", frame: next };
}

const WALK: Walk = { stop: 0, next: 0, fields: 0 };
const ITEM_FIRST = "I".charCodeAt(0);

// The row-skip path (README, "Row-skip path"): in an ATOMS body, the plain rows that are not the last declared one are
// consumed in one walk each. A plain row has ATOMS' column count; blank lines are skipped; anything else (an ITEM: line,
// a short or wide row, the last declared row) is left to the line path, which decides it.
function skipRows(state: DumpState, data: Uint8Array, at: number): RowRun<DumpState> {
  if (state.kind !== "ATOMS") return { state, at };
  const { frame } = state;
  const count = frame.count;
  if (count === null || frame.atoms.short !== null) return { state, at };
  const columns = frame.atoms.columns;
  let rows = frame.atoms.rows;
  let pos = at;
  while (rows < count - 1 && walkLine(data, pos, WALK)) {
    if (WALK.fields === 0) {
      pos = WALK.next;
      continue;
    }
    if (WALK.fields !== columns || data[firstContent(data, pos, WALK.stop)] === ITEM_FIRST) break;
    rows++;
    pos = WALK.next;
  }
  if (pos === at) return { state, at };
  const next = { ...frame, atoms: { ...frame.atoms, rows } };
  return { state: { kind: "ATOMS", frame: next }, at: pos };
}

// The first byte of data[from..stop) that is not a space or tab, or stop when there is none.
function firstContent(data: Uint8Array, from: number, stop: number): number {
  let at = from;
  while (at < stop && (data[at] === 32 || data[at] === 9)) at++;
  return at;
}

export const dumpMachine: Machine<DumpState> = {
  lookahead: 0,
  start: { kind: "SKIP", frame: freshFrame() },
  step: (state, window, _atEnd, log) => step(state, window, log),
  rows: skipRows,
};
