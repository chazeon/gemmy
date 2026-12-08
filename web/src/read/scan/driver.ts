// The driver (README, "Driver with lookahead"): it splits the pushed bytes into lines, feeds each line to the machine
// of the file's layout with the lines it needs ahead, and holds the state between pushes. It is the only place that
// knows the order of the phases: sniffing, then the layout's machine.
//
// No object is made per line: the lines are records in a ring of RING slots, and the window is a reused array of them.
// Between pushes only the unprocessed bytes are carried (a copy of the bytes from the first unprocessed line on).

import { concat } from "@/core/bytes/concat";
import { isBlank, matchHeader } from "./classify";
import { dumpMachine } from "./dump";
import { extxyzMachine } from "./extxyz";
import { type Line, newLine, type ScanChunk, scanLine } from "./lines";
import { EMPTY_LOG, FrameLog, type LogState } from "./log";
import { type Machine, type RowRun, type ScanStep } from "./machine";
import { endsInCompleteDirect, isPoscarLike, sniffRow } from "./sniff";
import { FrameError, type FrameRef, type FrameScanner, type Row, type ScanCursor, type ScanEnd } from "./types";
import { xdatcarMachine } from "./xdatcar";

/** Sniffing needs the first line and 8 lines after it. */
const SNIFF_LOOKAHEAD = 8;
/** The largest window (a machine's line and its lookahead) and the line past it. */
const RING = SNIFF_LOOKAHEAD + 2;

/** Where the driver stands: sniffing, a file that is not a multi-frame row, or a row's machine with its state. */
export type Phase =
  | { readonly kind: "sniff" }
  | { readonly kind: "none" }
  | { readonly kind: "row"; readonly row: Row; readonly state: unknown };

/** The driver's state, as stored in the cursor. */
interface DriverState {
  readonly phase: Phase;
  readonly log: LogState;
}

// A machine as the driver runs it: the state is opaque here (the cursor stores it as plain data).
interface Lane {
  readonly lookahead: number;
  readonly start: unknown;
  step(state: unknown, scan: ScanStep): unknown;
  rows?(state: unknown, data: Uint8Array, at: number): RowRun<unknown>;
}

function lane<S>(machine: Machine<S>): Lane {
  return {
    lookahead: machine.lookahead,
    start: machine.start,
    step: (state, scan) => machine.step(state as S, scan),
    rows: machine.rows ? (state, data, at) => machine.rows?.(state as S, data, at) as RowRun<unknown> : undefined,
  };
}

const LANES: Record<Row, Lane> = {
  "lammps-dump": lane(dumpMachine),
  extxyz: lane(extxyzMachine),
  xdatcar: lane(xdatcarMachine),
};

const BOM = [0xef, 0xbb, 0xbf];
const NO_BYTES = new Uint8Array(0);

class Driver implements FrameScanner {
  private readonly log: FrameLog;
  private phase: Phase;
  /** The carried bytes: from the first unprocessed line (or the first unsplit byte) to the end of the last push. */
  private data: Uint8Array = NO_BYTES;
  /** The file offset of data[0]. */
  private dataBase: number;
  /** The index in data of the first byte not yet split into a line. */
  private at = 0;
  /** The ring of line records; the unprocessed ones are `count` slots from `head`. */
  private readonly ring: Line[] = Array.from({ length: RING }, newLine);
  private head = 0;
  private count = 0;
  private readonly window: Line[] = [];
  /** The one step object the machines are given; the driver rewrites its end flag before each step. */
  private readonly scan: ScanStep;
  private endValue: ScanEnd | null = null;

  constructor(name: string, from: ScanCursor | undefined) {
    const saved = from?.state as DriverState | undefined;
    this.log = new FrameLog(name, saved?.log ?? EMPTY_LOG);
    this.phase = saved?.phase ?? { kind: "sniff" };
    this.dataBase = from?.offset ?? 0;
    this.scan = { window: this.window, end: false, log: this.log };
  }

  push(bytes: Uint8Array): FrameRef[] {
    return this.feed(bytes, false);
  }

  finish(): FrameRef[] {
    return this.feed(NO_BYTES, true);
  }

  // The bytes of one push: the last push (finish's, which may be empty) is the one that ends the input.
  private feed(bytes: Uint8Array, final: boolean): FrameRef[] {
    let data = this.data.length === 0 ? bytes : concat([this.data, bytes]);
    let base = this.dataBase;
    let at = this.at;
    // The first bytes of a file may be a BOM: skipped, its three bytes counted in the offsets. A partial BOM waits.
    if (base === 0 && this.count === 0) {
      if (!final && data.length < BOM.length && BOM.slice(0, data.length).every((byte, k) => data[k] === byte)) {
        this.data = data.slice();
        return this.log.drain();
      }
      if (BOM.every((byte, k) => data[k] === byte)) {
        data = data.subarray(BOM.length);
        base = BOM.length;
        at = 0;
      }
    }
    try {
      this.run(data, base, at, final);
    } catch (error) {
      if (error instanceof FrameError) error.emitted = this.log.drain();
      throw error;
    }
    return this.log.drain();
  }

  // Processes the lines of `data` (file offset `base`), splitting one line at a time as the lookahead needs it.
  private run(data: Uint8Array, base: number, startAt: number, final: boolean): void {
    let at = startAt;
    const chunk: ScanChunk = { bytes: data, base, end: final };
    const fill = (want: number): void => {
      while (this.count < want) {
        const slot = this.ring[(this.head + this.count) % RING];
        if (!scanLine(chunk, at, slot)) return;
        this.count++;
        at = slot.next - base;
      }
    };
    for (;;) {
      if (this.count === 0 && this.phase.kind === "row") {
        const { row, state } = this.phase;
        const skip = LANES[row].rows?.(state, data, at);
        if (skip !== undefined && skip.at !== at) {
          this.phase = { ...this.phase, state: skip.state };
          at = skip.at;
          continue;
        }
      }
      const need = this.lookahead();
      // A complete line is decided at once by a machine with no lookahead. Any other waits for the line past its window.
      const ahead = need === 0 ? 1 : need + 2;
      fill(ahead);
      if (this.count === 0) break;
      if (this.count < ahead && !final) break;
      const size = Math.min(need + 1, this.count);
      // The window ends the input when no line is past it, which only the final push can tell.
      const atEnd = final && this.count <= need + 1;
      for (let k = 0; k < size; k++) this.window[k] = this.ring[(this.head + k) % RING];
      this.window.length = size;
      if (!this.step(this.window, atEnd)) continue;
      this.head = (this.head + 1) % RING;
      this.count--;
    }
    this.carry(data, base, at);
    // Rule A (Decided 24): a non-blank unterminated last line is the start of something cut, unless it ends a kept frame.
    if (final && endsInCutLine(data) && !this.log.keptAt(base + data.length)) this.log.cutTail();
    if (final) this.endValue = this.log.close();
  }

  // A blank line while sniffing (README, Format by content). A header can start on a blank line: a blank XDATCAR title
  // is read by the XDATCAR machine (START), so that line is not consumed. A blank title over a POSCAR's scale and cell
  // makes no multi-frame row. Any other blank line is skipped.
  private sniffBlank(window: readonly Line[], atEnd: boolean): boolean {
    const header = matchHeader(window, atEnd);
    if (header.kind === "no" || (header.kind === "prefix" && endsInCompleteDirect(window, atEnd))) {
      if (isPoscarLike(window)) this.phase = { kind: "none" };
      return true;
    }
    this.phase = { kind: "row", row: "xdatcar", state: LANES.xdatcar.start };
    return false;
  }

  // One line of the window, in the current phase. Returns whether the line is consumed: a sniffed row is not, since the
  // layout's machine reads it next.
  private step(window: readonly Line[], atEnd: boolean): boolean {
    if (this.phase.kind === "sniff") {
      if (isBlank(window[0])) return this.sniffBlank(window, atEnd);
      const row = sniffRow(window, atEnd);
      this.phase = row === null ? { kind: "none" } : { kind: "row", row, state: LANES[row].start };
      return row === null;
    }
    if (this.phase.kind === "row") {
      this.scan.end = atEnd;
      this.phase = { ...this.phase, state: LANES[this.phase.row].step(this.phase.state, this.scan) };
    }
    return true;
  }

  // The bytes after the last split line are carried, and the unprocessed line records are rebased onto the copy.
  private carry(data: Uint8Array, base: number, at: number): void {
    const from = this.count > 0 ? this.ring[this.head].from : at;
    this.data = data.slice(from);
    // The consumed and inactive records let go of the caller's bytes; only the unprocessed ones are rebased onto the copy.
    for (const slot of this.ring) slot.data = NO_BYTES;
    for (let k = 0; k < this.count; k++) {
      const slot = this.ring[(this.head + k) % RING];
      slot.from -= from;
      slot.to -= from;
      slot.data = this.data;
    }
    this.dataBase = base + from;
    this.at = at - from;
  }

  get cursor(): ScanCursor {
    const state: DriverState = { phase: this.phase, log: this.log.state };
    return {
      offset: this.count > 0 ? this.ring[this.head].start : this.dataBase + this.at,
      frames: this.log.number,
      row: this.phase.kind === "row" ? this.phase.row : null,
      state,
    };
  }

  get end(): ScanEnd | null {
    return this.endValue;
  }

  // The lookahead of the current phase.
  private lookahead(): number {
    if (this.phase.kind === "sniff") return SNIFF_LOOKAHEAD;
    if (this.phase.kind === "row") return LANES[this.phase.row].lookahead;
    return 0;
  }
}

const LF_BYTE = 10;
const CR_BYTE = 13;

// Whether the bytes end in a line with no terminator that is not blank (rule A): its content has a byte past the blanks.
function endsInCutLine(data: Uint8Array): boolean {
  let start = data.length;
  while (start > 0 && data[start - 1] !== LF_BYTE && data[start - 1] !== CR_BYTE) start--;
  for (let k = start; k < data.length; k++) {
    if (data[k] !== 32 && data[k] !== 9) return true;
  }
  return false;
}

/** A scanner over the file called `name`. `from` resumes a cursor: the bytes are fed from its offset on. */
export function createScanner(name: string, from?: ScanCursor): FrameScanner {
  return new Driver(name, from);
}

/**
 * The first byte a scanner resumed from `cursor` can still cut a frame from: the cursor's offset, or the start of the frame
 * its log holds open or pending. A reader that keeps bytes for the refs a resumed scan finds (a gzip file's window) keeps
 * them from here on.
 */
export function resumePoint(cursor: ScanCursor): number {
  const { log } = cursor.state as DriverState;
  let at = cursor.offset;
  if (log.open !== null) at = Math.min(at, log.open);
  if (log.pending !== null) at = Math.min(at, log.pending.start);
  return at;
}
