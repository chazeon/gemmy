// The cut policy (README, "Cut policy") and the frame log. Every machine opens, completes and cuts frames through
// one FrameLog, so the rule exists once. The error it raises is FrameError (types.ts).

import { isUnterminated, type Line } from "./lines";
import { type ByteRange, FrameError, type FrameRef, type ScanEnd } from "./types";

/** The log's counters, as plain data (it is part of the cursor). */
export interface LogState {
  /** The frames begun so far, cut ones included. */
  readonly count: number;
  /** The frames completed so far. */
  readonly completed: number;
  /** The start offset of the open frame, or null when no frame is open. */
  readonly open: number | null;
  /** An extended XYZ frame whose tail (its VEC lines) may still grow, not yet emitted. */
  readonly pending: FrameRef | null;
  /** The last line of the file is a cut tail that begins no frame: the file ends inside it (T1). */
  readonly cut: boolean;
}

/** Whether a completed frame is emitted now, or held until its tail has ended (an extended XYZ frame's VEC lines). */
export type Disposition = "emit" | "hold";

/** A frame the log completes: where it ends, its dump timestep, its header range (null when there is none), and its disposition. */
export interface FinishFrame {
  readonly end: number;
  readonly timestep: number | null;
  readonly header: ByteRange | null;
  readonly disposition: Disposition;
}

export const EMPTY_LOG: LogState = { count: 0, completed: 0, open: null, pending: null, cut: false };

export class FrameLog {
  private readonly name: string;
  private count: number;
  private completed: number;
  private open: number | null;
  private pending: FrameRef | null;
  private cut: boolean;
  /** The end of the last frame completed or extended by a kept line (for rule A: keptAt). */
  private kept: number | null = null;
  private emitted: FrameRef[] = [];

  constructor(name: string, state: LogState) {
    this.name = name;
    this.count = state.count;
    this.completed = state.completed;
    this.open = state.open;
    this.pending = state.pending;
    this.cut = state.cut;
  }

  /** Whether a frame is begun and not yet complete. */
  get isOpen(): boolean {
    return this.open !== null;
  }

  /** The number of the frame the last line belongs to (the open frame, or the last one begun). */
  get number(): number {
    return this.count;
  }

  get state(): LogState {
    return { count: this.count, completed: this.completed, open: this.open, pending: this.pending, cut: this.cut };
  }

  /** A new frame starts at `start`. An open frame that is not complete is cut, so this throws. */
  begin(start: number): void {
    if (this.open !== null) throw this.cutMiddle();
    this.flush();
    this.count++;
    this.open = start;
  }

  /**
   * The open frame is complete, as `frame` says. A held frame waits in the pending slot (an extended XYZ frame's VEC lines
   * may still extend it); an emitted one is emitted now.
   */
  finish(frame: FinishFrame): void {
    const { end, timestep, header } = frame;
    const ref: FrameRef = { number: this.count, start: this.open ?? end, end, timestep, header };
    this.open = null;
    this.completed++;
    this.kept = end;
    if (frame.disposition === "hold") {
      this.pending = ref;
      return;
    }
    this.emitted.push(ref);
  }

  /**
   * Whether a frame that completes at `line` is kept. An unterminated last line may be clipped (T1), so it completes only
   * the first frame: a file whose only frame ends on it is read, and a later frame it would end is cut.
   */
  keeps(line: Line): boolean {
    return !isUnterminated(line) || this.count === 1;
  }

  /** The last line is a cut tail that begins no frame (T1): the file ends inside it, so droppedTail is set. */
  cutTail(): void {
    this.cut = true;
  }

  /** The pending frame is cut: the last line is a clipped VEC line of it (T1). The frame is not counted as complete. */
  dropPending(): void {
    if (this.pending === null) return;
    this.pending = null;
    this.completed--;
    this.cut = true;
  }

  /** The pending frame grows to `end` (its VEC line is read). */
  extend(end: number): void {
    if (this.pending === null) return;
    this.pending = { ...this.pending, end };
    this.kept = end;
  }

  /** Whether the last kept line ends at `end`: a frame was completed or extended by the line that ends there (T1, rule A). */
  keptAt(end: number): boolean {
    return this.kept === end;
  }

  /** The pending frame is emitted: its tail has ended. */
  flush(): void {
    if (this.pending === null) return;
    this.emitted.push(this.pending);
    this.pending = null;
  }

  /** The refs emitted since the last call. */
  drain(): FrameRef[] {
    const refs = this.emitted;
    this.emitted = [];
    return refs;
  }

  /** A framing error whose text follows the frame's name: `frame N${text}` (the possessive form, "frame N's ..."). */
  possessive(text: string): FrameError {
    return new FrameError(this.name, this.count, `frame ${this.count}${text}`);
  }

  /** The error for the open frame, which is cut: it is not the last frame. */
  cutMiddle(): FrameError {
    return this.fail("is cut short, but only the last frame may be", this.count);
  }

  /** A framing error that names `frame` (the current frame by default). */
  fail(text: string, frame: number | null = this.count): FrameError {
    return new FrameError(this.name, frame, frame === null ? text : `frame ${frame} ${text}`);
  }

  /** The end of the file: an open frame is dropped, and a file with no complete frame is an error. */
  close(): ScanEnd {
    this.flush();
    if (this.completed === 0) throw new FrameError(this.name, null, "no complete frame");
    return { frames: this.completed, droppedTail: this.open !== null || this.cut };
  }
}
