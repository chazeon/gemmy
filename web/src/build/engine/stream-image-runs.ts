// Fill eligible gaps and drop short interior runs per image. Then keep the latest-start filled
// image for any frame where dropping every short run would leave a unit without coverage.

import { type Vec3 } from "@/core/model/ids";
import { shiftIdentity } from "./interval-ids";
import { type ImageEvent, OPEN, type RawRun, type Unit } from "./stream-image-types";
import { preferredImage } from "./window";

export class ImageRuns {
  // The starts and ends of retained runs by frame, waiting for the placement of the images.
  readonly events = new Map<number, ImageEvent[]>();
  // The units with a run the debounce has not decided yet.
  private readonly pending = new Set<Unit>();
  // The first frame that may still change: every earlier frame has its image events.
  through = 0;
  emitted = 0;

  constructor(
    private readonly debounce: number,
    private readonly beginsFile = true,
  ) {}

  // The unit's image `shift` is on from frame k. When the image's last run ended with a gap still open and no far frame in the gap,
  // the run is reopened (R53): the gap is filled. The gap was opened fewer than m frames ago, or it was kept already.
  open(unit: Unit, shift: Vec3, k: number): RawRun {
    const key = shiftIdentity(shift);
    const gapped = unit.gaps.get(key);
    if (gapped !== undefined && unit.farEnd <= gapped.end) {
      unit.gaps.delete(key);
      gapped.gapOpen = false;
      gapped.end = OPEN;
      unit.open.push(gapped);
      return gapped;
    }
    unit.gaps.delete(key);
    const run: RawRun = { shift, key, start: k, end: OPEN, state: 0, gapOpen: false, lastStart: OPEN };
    unit.runs.push(run);
    unit.open.push(run);
    if (k === 0 && this.beginsFile) this.retain(unit, run);
    else this.watch(unit, k);
    return run;
  }

  // The open run ends on frame k (the image is off there). Its end is final once its gap is decided, so no event is written yet.
  close(unit: Unit, run: RawRun, k: number): void {
    run.end = k;
    run.gapOpen = true;
    unit.gaps.set(run.key, run);
    unit.open.splice(unit.open.indexOf(run), 1);
    this.watch(unit, k);
  }

  // The frames before `through` have been read: a run that is m frames long is retained, a gap that has lasted m frames is kept,
  // the candidates that can be decided are decided, and `through` of the stage moves to the first frame some unit still waits on.
  endFrame(through: number): void {
    let first = through;
    for (const unit of this.pending) {
      for (const run of unit.open) {
        if (run.state === 0 && through - run.start >= this.debounce) this.retain(unit, run);
      }
      this.keepGaps(unit, through);
      const held = this.holdOf(unit, through);
      this.cover(unit, held);
      if (held === through) this.pending.delete(unit);
      first = Math.min(first, held);
    }
    this.through = first;
  }

  // The read is over at `count`: every gap is kept (no restart can come), every open run ends there (so is retained), and every
  // candidate is decided.
  finish(count: number): void {
    for (const unit of this.pending) {
      this.keepGaps(unit, Number.POSITIVE_INFINITY);
      for (const run of unit.open) if (run.state === 0) this.retain(unit, run);
      this.cover(unit, count);
    }
    this.pending.clear();
    this.through = count;
  }

  // The gaps of the unit whose m frames have passed by frame `now` (Infinity at finish) are kept: a retained run's end is written now,
  // and a candidate becomes decidable.
  private keepGaps(unit: Unit, now: number): void {
    for (const run of unit.runs) {
      if (!run.gapOpen || run.end + this.debounce > now) continue;
      if (unit.gaps.get(run.key) === run) unit.gaps.delete(run.key);
      run.gapOpen = false;
      if (run.state === 1) this.emit(run.end, { unit, run, on: false });
      else run.state = 2;
    }
  }

  // The first frame of the unit that is undecided: a candidate waits from its start, a run not yet m frames long from its start,
  // and a gap from its end (a frame in it is not final until the gap is decided).
  private holdOf(unit: Unit, through: number): number {
    let held = through;
    for (const run of unit.runs) {
      if (run.state === 0) held = Math.min(held, run.start);
      if (run.gapOpen) held = Math.min(held, run.end);
    }
    return held;
  }

  private retain(unit: Unit, run: RawRun): void {
    run.state = 1;
    this.emit(run.start, { unit, run, on: true });
    if (run.end !== OPEN) this.emit(run.end, { unit, run, on: false });
  }

  private emit(k: number, event: { unit: Unit; run: RawRun; on: boolean }): void {
    const { unit, run, on } = event;
    this.emitted += 1;
    const list = this.events.get(k) ?? [];
    this.events.set(k, list);
    list.push({ unit, shift: run.shift, key: run.key, on });
  }

  private watch(unit: Unit, k: number): void {
    if (this.pending.has(unit)) return;
    this.pending.add(unit);
    unit.debounced = k;
  }

  private cover(unit: Unit, through: number): void {
    for (let k = unit.debounced; k < through; k++) {
      const picked = this.coveringFallback(unit, k);
      if (picked === unit.fallback) continue;
      if (unit.fallback !== null) this.emit(k, { unit, run: unit.fallback, on: false });
      if (picked !== null) this.emit(k, { unit, run: picked, on: true });
      unit.fallback = picked;
    }
    unit.debounced = through;
    unit.runs = unit.runs.filter((run) => run.end > through || run.gapOpen);
  }

  private coveringFallback(unit: Unit, k: number): RawRun | null {
    let picked: RawRun | null = null;
    for (const run of unit.runs) {
      if (run.start > k || k >= run.end) continue;
      if (run.state === 1) return null;
      if (picked === null || preferredImage(run, picked)) picked = run;
    }
    return picked;
  }
}
