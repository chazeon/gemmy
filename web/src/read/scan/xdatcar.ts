// The XDATCAR machine (README, "Machine: XDATCAR"). A header is decided on its first line by matchHeader, from the
// seven lines after it; its own lines are then counted, not read again.

import { fieldCount, isBlank, isConfigurationLine, isConfigurationPrefix, matchHeader } from "./classify";
import { isUnterminated, type Line } from "./lines";
import { type FrameLog } from "./log";
import { type Machine, type ScanStep } from "./machine";
import { type ByteRange } from "./types";

/** The header in force: its range (title through counts) and its atom count. */
export interface Governing extends ByteRange {
  readonly atoms: number;
}

export type XdatcarState =
  | { readonly kind: "START" }
  | { readonly kind: "HEADER"; readonly left: number; readonly header: Governing }
  | { readonly kind: "ROWS"; readonly header: Governing; readonly row: number; readonly short: number | null }
  | { readonly kind: "AFTER"; readonly header: Governing }
  | { readonly kind: "TAILCUT" };

const ROW_FIELDS = 3;
function step(state: XdatcarState, scan: ScanStep): XdatcarState {
  const { window, end: atEnd, log } = scan;
  switch (state.kind) {
    case "START":
      return headerAt(window, atEnd, log) ?? state;
    case "HEADER":
      if (state.left > 0) return { ...state, left: state.left - 1 };
      return rowsFrom(state.header, window[0], log);
    case "ROWS":
      return rowStep(state, scan);
    case "AFTER":
      return afterStep(state, scan);
    case "TAILCUT":
      return state;
  }
}

// The state when a header starts at window[0] (the frame begins there), or null when none does.
function headerAt(window: readonly Line[], atEnd: boolean, log: FrameLog): XdatcarState | null {
  const match = matchHeader(window, atEnd);
  if (match.kind !== "yes") return null;
  const line = window[0];
  log.begin(line.start);
  const header = { start: line.start, end: match.end, atoms: match.atoms };
  return { kind: "HEADER", left: match.configAt - 1, header };
}

// The configuration line starts the rows of its frame. A frame with no atoms is complete at this line, as the zero-atom
// frames of the other formats are.
function rowsFrom(header: Governing, config: Line, log: FrameLog): XdatcarState {
  if (header.atoms > 0) return { kind: "ROWS", header, row: 0, short: null };
  if (log.keeps(config)) {
    log.finish({
      end: config.next,
      timestep: null,
      header: { start: header.start, end: header.end },
      disposition: "emit",
    });
  }
  return { kind: "AFTER", header };
}

// An unterminated row (T1) completes the frame only as its last row, with three fields, when the log keeps it. Otherwise
// the frame stays open, and the log drops it.
function unterminatedRow(state: Extract<XdatcarState, { kind: "ROWS" }>, line: Line, log: FrameLog): XdatcarState {
  if (isBlank(line)) return state;
  const last = state.row + 1 === state.header.atoms;
  if (last && state.short === null && fieldCount(line) >= ROW_FIELDS && log.keeps(line)) {
    log.finish({
      end: line.next,
      timestep: null,
      header: { start: state.header.start, end: state.header.end },
      disposition: "emit",
    });
    return { kind: "AFTER", header: state.header };
  }
  return { kind: "TAILCUT" };
}

function rowStep(state: Extract<XdatcarState, { kind: "ROWS" }>, scan: ScanStep): XdatcarState {
  const { window, end: atEnd, log } = scan;
  const line = window[0];
  // Decided 25: a configuration line where rows are expected is never an atom row. Unterminated, whole or cut short (C and
  // D included), it runs to the end of the file, so the incomplete frame is the cut tail.
  if (isUnterminated(line) && (isConfigurationLine(line) || isConfigurationPrefix(line))) return { kind: "TAILCUT" };
  if (isUnterminated(line)) return unterminatedRow(state, line, log);
  const match = matchHeader(window, atEnd);
  // A whole header or configuration line opens the next frame, so the incomplete frame is cut in the middle of the file.
  if (match.kind === "yes" || isConfigurationLine(line)) throw log.cutMiddle();
  // A header prefix runs to the end of the file (Decided 25): the incomplete frame is the cut tail, whatever the prefix is.
  if (match.kind === "prefix") return { kind: "TAILCUT" };
  if (isBlank(line)) return state;
  if (state.short !== null) {
    throw log.fail(`has a row with ${state.short} fields, but each row has ${ROW_FIELDS} fields`);
  }
  const fields = fieldCount(line);
  if (fields < ROW_FIELDS) return { ...state, short: fields };
  const row = state.row + 1;
  if (row < state.header.atoms) return { ...state, row };
  log.finish({
    end: line.next,
    timestep: null,
    header: { start: state.header.start, end: state.header.end },
    disposition: "emit",
  });
  return { kind: "AFTER", header: state.header };
}

function afterStep(state: Extract<XdatcarState, { kind: "AFTER" }>, scan: ScanStep): XdatcarState {
  const { window, end: atEnd, log } = scan;
  const line = window[0];
  const begun = headerAt(window, atEnd, log);
  if (begun !== null) return begun;
  if (isConfigurationLine(line)) {
    log.begin(line.start);
    return rowsFrom(state.header, line, log);
  }
  if (matchHeader(window, atEnd).kind === "prefix") {
    log.begin(line.start);
    return { kind: "TAILCUT" };
  }
  if (isBlank(line)) return state;
  // T1: an unterminated line that begins no header is a clipped start of a frame, which is cut.
  if (isUnterminated(line)) {
    log.begin(line.start);
    return { kind: "TAILCUT" };
  }
  // The file's last line after a complete frame may be the start of a header cut short (Decided 26): a cut tail.
  if (atEnd && window.length === 1) {
    log.begin(line.start);
    return { kind: "TAILCUT" };
  }
  throw log.fail(`has more atom rows than its counts line gives (${state.header.atoms})`);
}

export const xdatcarMachine: Machine<XdatcarState> = {
  lookahead: 7,
  start: { kind: "START" },
  step,
};
