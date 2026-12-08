// A machine's contract (README, "Driver with lookahead"): what dump.ts, extxyz.ts and xdatcar.ts implement and driver.ts runs.
// Types only, so the machines do not import the driver that imports them.
import { type Line } from "./lines";
import { type FrameLog } from "./log";

/**
 * What a machine is given for one line: the window (`window[0]` is the line), `end` (the window's last line is the last
 * line of the input: the driver holds a line past every window before the final push, so a window that ends the input is
 * known only then), and the frame log. The driver keeps one object and rewrites `end` before each step, and it reuses the
 * window: a machine must not keep either.
 */
export interface ScanStep {
  readonly window: readonly Line[];
  end: boolean;
  readonly log: FrameLog;
}

/** A machine: its state between lines, its lookahead, and one step per line. */
export interface Machine<S> {
  /** The lines after a line that the machine needs before it decides on that line. */
  readonly lookahead: number;
  readonly start: S;
  /** One line, decided from the window of `scan`. */
  step(state: S, scan: ScanStep): S;
  /**
   * The row-skip fast path (optional): consumes the plain rows that follow `at` in `data`, in one byte walk, without a
   * line record. It stops before the row the line path must decide, so it returns the state and the new `at`.
   */
  rows?(state: S, data: Uint8Array, at: number): RowRun<S>;
}

/** The result of a row-skip run: the new state, and the index in data of the first byte it did not consume. */
export interface RowRun<S> {
  readonly state: S;
  readonly at: number;
}
