// The run's machines in typed arrays (phase-4 contract §5, R47, R50): every machine (a bond or cluster rule on a pair, or a polyhedron
// link) is an integer id with its band, its open run and its merged run in arrays, and a frame steps only the machines whose
// pair it lists and the machines that were drawn on the frame before (a machine whose pair is not listed has no distance, which
// is far, so a drawn one ends there). The rule and the debounce are the ones the contract names:
//   hold: the last decision in the window wins. A distance inside [min, max] decides on, and a distance outside the
//     widened bounds (including absence) decides off. The band between these bounds carries a recent on decision.
//   debounce: a gap shorter than m frames between two runs is filled (they join), then a run shorter than m frames is dropped,
//     unless it starts at frame 0 or ends at frame N, where the trajectory may simply start or end.
// The bank publishes as it goes. A merged run is *confirmed* once it is known to be kept (it starts at frame 0, or it is m frames
// long), and its start is published then; its end is published when the gap after it has expired (m frames with no run of the
// machine) or the read ends. A machine's frame is therefore final after at most 2m - 2 more frames for m >= 2 (a run of m - 1 frames,
// a gap of m - 1, then a restart that joins them), and at once for m <= 1. `finalThrough` is the first frame that may still change:
// every event on an earlier frame has been published. The events come in `eventMachine`, `eventFrame` and `eventOn` (a start is
// `on`, an end is not), in the order they became final; the caller reads them and calls `clearEvents`. A bank made for a whole
// run (`publish` false) keeps the final runs instead, and `finish` returns them.

import { grown } from "./grow";
import { bandOf, type MachineOptions, windowedHold } from "./hysteresis";

const NONE = -1;

export class MachineBank {
  count = 0;
  // The first frame whose events may still come: every earlier frame is final for every machine.
  finalThrough = 0;
  private min = new Float32Array(0);
  private max = new Float32Array(0);
  private low = new Float32Array(0);
  private high = new Float32Array(0);
  // The frame the machine's open run began on, or NONE.
  private began = new Int32Array(0);
  // Last on decision. Only read while the raw run is open.
  private lastOn = new Int32Array(0);
  // The frame after the one the machine was last stepped on.
  private stepped = new Int32Array(0);
  // The machine's merged run: its start, and its end once it has closed (NONE while a run of it is open or it has none).
  private mergedStart = new Int32Array(0);
  private mergedEnd = new Int32Array(0);
  // Whether the merged run is known to be kept (its start is published).
  private confirmed = new Uint8Array(0);
  // The machines that may hold the final frame back, and whether each is on the list.
  private watch = new Int32Array(0);
  private watchCount = 0;
  private listed = new Uint8Array(0);
  // The closed merged runs waiting for their gap to expire, in the order they closed: the machine and the end it had.
  private expiryMachine = new Int32Array(64);
  private expiryEnd = new Int32Array(64);
  private expiryFirst = 0;
  private expiryCount = 0;
  // The machines drawn after the previous frame, and after this one.
  private drawn = new Int32Array(0);
  private drawnCount = 0;
  private next = new Int32Array(0);
  private nextCount = 0;
  // The final runs in the order they became final (a whole run's answer): the machine, then start and end.
  private runMachine = new Int32Array(64);
  private runStart = new Int32Array(64);
  private runEnd = new Int32Array(64);
  private runCount = 0;
  // The events not yet taken.
  eventMachine = new Int32Array(64);
  eventFrame = new Int32Array(64);
  eventOn = new Uint8Array(64);
  eventCount = 0;

  private readonly publish: boolean;
  private readonly measureBand?: (machine: number, frame: number) => void;

  // `frameCount` is N for a whole run, and Infinity for a read that is not over (`finish` then gives it).
  constructor(
    private readonly options: MachineOptions,
    private frameCount: number,
    {
      publish = false,
      measureBand,
    }: { publish?: boolean; measureBand?: (machine: number, frame: number) => void } = {},
  ) {
    this.publish = publish;
    this.measureBand = measureBand;
  }

  // A machine on the window [min, max]; returns its id.
  add(window: { min: number; max: number }): number {
    const id = this.count++;
    if (id >= this.min.length) this.grow(id + 1);
    const band = bandOf(window, this.options.hysteresis);
    this.min[id] = band.min;
    this.max[id] = band.max;
    this.low[id] = band.low;
    this.high[id] = band.high;
    this.began[id] = NONE;
    this.mergedEnd[id] = NONE;
    return id;
  }

  private grow(needed: number): void {
    this.min = grown(this.min, needed);
    this.max = grown(this.max, needed);
    this.low = grown(this.low, needed);
    this.high = grown(this.high, needed);
    this.began = grown(this.began, needed);
    this.lastOn = grown(this.lastOn, needed);
    this.stepped = grown(this.stepped, needed);
    this.mergedStart = grown(this.mergedStart, needed);
    this.mergedEnd = grown(this.mergedEnd, needed);
    this.confirmed = grown(this.confirmed, needed);
    this.watch = grown(this.watch, needed);
    this.listed = grown(this.listed, needed);
    this.drawn = grown(this.drawn, needed);
    this.next = grown(this.next, needed);
  }

  // The machine on frame k at this Float32 distance (NaN when absent).
  step(k: number, id: number, distance: number): void {
    const was = this.began[id] !== NONE;
    const on = this.min[id] <= distance && distance <= this.max[id];
    if (on) this.lastOn[id] = k;
    const inBand = !on && this.low[id] <= distance && distance <= this.high[id];
    if (inBand) this.measureBand?.(id, k);
    const drawn = windowedHold(on, was && inBand ? k - this.lastOn[id] : Infinity, this.options.window);
    this.stepped[id] = k + 1;
    if (drawn) {
      if (!was) this.start(id, k);
      this.next[this.nextCount++] = id;
    } else if (was) {
      this.close(id, k);
    }
  }

  // The frame's end: a machine drawn on the frame before and not stepped on this one has no distance, so it ends here. Then the
  // runs the frame confirms and the gaps it expires are published, and `finalThrough` moves.
  endFrame(k: number): void {
    for (let at = 0; at < this.drawnCount; at++) {
      const id = this.drawn[at];
      if (this.stepped[id] !== k + 1) this.close(id, k);
    }
    const swap = this.drawn;
    this.drawn = this.next;
    this.drawnCount = this.nextCount;
    this.next = swap;
    this.nextCount = 0;
    this.confirmRuns(k);
    this.expireGaps(k);
    this.finalThrough = this.holdBack(k + 1);
  }

  // The read is over at `frameCount`: everything still open ends there and every merged run is final. Returns the final runs by
  // machine: machine id's runs are runs[first[id]] to runs[first[id + 1]] (start and end in `starts` and `ends`); a bank that
  // publishes returns empty arrays, its runs having gone out as events.
  finish(frameCount: number = this.frameCount): { first: Int32Array; starts: Int32Array; ends: Int32Array } {
    this.frameCount = frameCount;
    for (let at = 0; at < this.drawnCount; at++) this.close(this.drawn[at], frameCount);
    this.drawnCount = 0;
    for (let id = 0; id < this.count; id++) {
      if (this.mergedEnd[id] !== NONE) this.settle(id);
    }
    this.finalThrough = frameCount;
    return this.runsByMachine();
  }

  clearEvents(): void {
    this.eventCount = 0;
  }

  // The machine's run opens on frame k: it joins the merged run before it when the gap is under m, else that run is final and
  // this one begins the next.
  private start(id: number, k: number): void {
    this.began[id] = k;
    const end = this.mergedEnd[id];
    if (end !== NONE && k - end < this.options.debounce) {
      this.mergedEnd[id] = NONE;
    } else {
      if (end !== NONE) this.settle(id);
      this.mergedStart[id] = k;
      this.confirmed[id] = 0;
      if (k === 0 && this.options.beginsFile !== false) this.confirm(id);
    }
    this.listAs(id);
  }

  // The machine's open run [began, end) ends: its merged run waits for a run that joins it, or for the gap to expire.
  private close(id: number, end: number): void {
    this.began[id] = NONE;
    this.mergedEnd[id] = end;
    if (this.expiryCount === this.expiryMachine.length) this.growExpiry();
    const at = (this.expiryFirst + this.expiryCount) % this.expiryMachine.length;
    this.expiryMachine[at] = id;
    this.expiryEnd[at] = end;
    this.expiryCount += 1;
    this.listAs(id);
  }

  private growExpiry(): void {
    const size = this.expiryMachine.length;
    const machine = new Int32Array(2 * size);
    const end = new Int32Array(2 * size);
    for (let i = 0; i < this.expiryCount; i++) {
      machine[i] = this.expiryMachine[(this.expiryFirst + i) % size];
      end[i] = this.expiryEnd[(this.expiryFirst + i) % size];
    }
    this.expiryMachine = machine;
    this.expiryEnd = end;
    this.expiryFirst = 0;
  }

  private listAs(id: number): void {
    if (this.listed[id] === 1) return;
    this.listed[id] = 1;
    this.watch[this.watchCount++] = id;
  }

  // The merged run is known to be kept: its start is published.
  private confirm(id: number): void {
    this.confirmed[id] = 1;
    this.emit(id, this.mergedStart[id], 1);
  }

  // An open merged run that has reached m frames is kept.
  private confirmRuns(k: number): void {
    const { debounce } = this.options;
    for (let at = 0; at < this.watchCount; at++) {
      const id = this.watch[at];
      if (this.began[id] !== NONE && this.confirmed[id] === 0 && k + 1 - this.mergedStart[id] >= debounce) {
        this.confirm(id);
      }
    }
  }

  // The closed merged runs whose gap is over (m frames with no run of the machine) are final.
  private expireGaps(k: number): void {
    const size = this.expiryMachine.length;
    while (this.expiryCount > 0) {
      const id = this.expiryMachine[this.expiryFirst];
      const end = this.expiryEnd[this.expiryFirst];
      if (k + 1 - end < this.options.debounce) break;
      this.expiryFirst = (this.expiryFirst + 1) % size;
      this.expiryCount -= 1;
      if (this.mergedEnd[id] === end) this.settle(id);
    }
  }

  // The first frame that may still change, at most `through`: a merged run not yet kept holds back from its start, a kept run
  // whose end is not final from its end. The list keeps only the machines that hold something back.
  private holdBack(through: number): number {
    let first = through;
    let kept = 0;
    for (let at = 0; at < this.watchCount; at++) {
      const id = this.watch[at];
      const open = this.began[id] !== NONE;
      const closed = this.mergedEnd[id] !== NONE;
      const sure = this.confirmed[id] === 1;
      if ((!open && !closed) || (open && sure)) {
        this.listed[id] = 0;
        continue;
      }
      this.watch[kept++] = id;
      const held = sure ? this.mergedEnd[id] : this.mergedStart[id];
      if (held < first) first = held;
    }
    this.watchCount = kept;
    return first;
  }

  // The closed merged run is final: kept when it was confirmed, or when it ends where the read does.
  private settle(id: number): void {
    const start = this.mergedStart[id];
    const end = this.mergedEnd[id];
    this.mergedEnd[id] = NONE;
    const sure = this.confirmed[id] === 1;
    if (!sure && end !== this.frameCount) return;
    if (this.publish) {
      if (!sure) this.emit(id, start, 1);
      if (end !== this.frameCount) this.emit(id, end, 0);
    } else {
      this.record(id, start, end);
    }
  }

  private emit(id: number, frame: number, on: number): void {
    if (!this.publish) return;
    if (this.eventCount === this.eventMachine.length) {
      this.eventMachine = grown(this.eventMachine, this.eventCount + 1);
      this.eventFrame = grown(this.eventFrame, this.eventCount + 1);
      this.eventOn = grown(this.eventOn, this.eventCount + 1);
    }
    this.eventMachine[this.eventCount] = id;
    this.eventFrame[this.eventCount] = frame;
    this.eventOn[this.eventCount] = on;
    this.eventCount += 1;
  }

  private record(id: number, start: number, end: number): void {
    if (this.runCount === this.runMachine.length) {
      this.runMachine = grown(this.runMachine, this.runCount + 1);
      this.runStart = grown(this.runStart, this.runCount + 1);
      this.runEnd = grown(this.runEnd, this.runCount + 1);
    }
    this.runMachine[this.runCount] = id;
    this.runStart[this.runCount] = start;
    this.runEnd[this.runCount] = end;
    this.runCount += 1;
  }

  private runsByMachine(): { first: Int32Array; starts: Int32Array; ends: Int32Array } {
    const first = new Int32Array(this.count + 1);
    for (let run = 0; run < this.runCount; run++) first[this.runMachine[run] + 1] += 1;
    for (let id = 0; id < this.count; id++) first[id + 1] += first[id];
    const fill = first.slice(0, this.count);
    const starts = new Int32Array(this.runCount);
    const ends = new Int32Array(this.runCount);
    for (let run = 0; run < this.runCount; run++) {
      const at = fill[this.runMachine[run]]++;
      starts[at] = this.runStart[run];
      ends[at] = this.runEnd[run];
    }
    return { first, starts, ends };
  }
}
