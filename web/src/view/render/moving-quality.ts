// Draw quality and refresh timing. The caller supplies milliseconds.
export type Quality = "full" | "moving" | "moving-low";

export interface QualityTuning {
  settleMs: number;
  slowMs: number;
  slowFrames: number;
  floorMs: number;
  missFactor: number;
}

export const QUALITY_TUNING: QualityTuning = { settleMs: 150, slowMs: 50, slowFrames: 5, floorMs: 16, missFactor: 1.5 };

// Two frames further apart than this are not consecutive: a pause between them says nothing about the drawing.
const CONSECUTIVE_MS = 500;
// The full-frame intervals kept per structure. The slow rule takes their median.
const FULL_WINDOW = 5;
// The animation-frame intervals kept for the screen's pace. The pace is their median.
const TICK_WINDOW = 30;
// The screen's frame time until one is measured: a 60 Hz screen.
const DEFAULT_FRAME_MS = 1000 / 60;

interface StructureRecord {
  steppedDown: boolean;
  knownSlow: boolean;
  fullIntervals: number[];
  markedSlow: boolean;
}

function newRecord(): StructureRecord {
  return { steppedDown: false, knownSlow: false, fullIntervals: [], markedSlow: false };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export class MovingQuality {
  private readonly records = new Map<string, StructureRecord>();
  private record: StructureRecord = newRecord();
  private pressed = false;
  private lastMove = -Infinity;
  private scrubbing = false;
  private lowThisScrub = false;
  private lastFull: number | null = null;
  private lastMoving: number | null = null;
  private slowRun = 0;
  private lastTick: number | null = null;
  private tickIntervals: number[] = [];
  private ticks = 0;
  private lastFullTick: number | null = null;
  private drewSinceTick = false;

  constructor(private readonly tuning: QualityTuning = QUALITY_TUNING) {}

  // Idle ticks measure screen refresh without renderer backpressure.
  tick(now: number): void {
    this.ticks++;
    if (this.lastTick !== null && !this.drewSinceTick && now - this.lastTick <= CONSECUTIVE_MS) {
      this.tickIntervals.push(now - this.lastTick);
      if (this.tickIntervals.length > TICK_WINDOW) this.tickIntervals.shift();
    }
    this.lastTick = now;
    this.drewSinceTick = false;
  }

  structure(key: string): void {
    this.record = this.records.get(key) ?? newRecord();
    this.records.set(key, this.record);
    this.lastFull = null;
    this.endScrub();
  }

  press(now: number): void {
    this.pressed = true;
    this.noteMove(now);
  }

  release(now: number): void {
    this.pressed = false;
    this.noteMove(now);
  }

  moved(now: number): void {
    this.noteMove(now);
  }

  markKnownSlow(): void {
    this.record.markedSlow = true;
    this.record.knownSlow = true;
  }

  held(): boolean {
    return this.pressed;
  }

  drawn(now: number, level: Quality): void {
    this.drewSinceTick = true;
    if (level === "full") this.noteFullFrame(now);
    else this.noteMovingFrame(now);
  }

  level(now: number): Quality {
    if (!this.isMoving(now) || !this.record.knownSlow) {
      this.endScrub();
      return "full";
    }
    this.beginScrub();
    return this.lowThisScrub ? "moving-low" : "moving";
  }

  settlesAt(): number | null {
    return this.scrubbing ? this.lastMove + this.tuning.settleMs : null;
  }

  private isMoving(now: number): boolean {
    return this.pressed || now - this.lastMove < this.tuning.settleMs;
  }

  private noteMove(now: number): void {
    this.lastMove = now;
    this.beginScrub();
  }

  // Only consecutive draws measure the cost of full quality.
  private noteFullFrame(now: number): void {
    this.resetMovingRun();
    if (this.lastFull !== null && this.lastFullTick === this.ticks - 1 && now - this.lastFull <= CONSECUTIVE_MS) {
      this.addFullInterval(now - this.lastFull);
    }
    this.lastFull = now;
    this.lastFullTick = this.ticks;
  }

  private addFullInterval(ms: number): void {
    const intervals = this.record.fullIntervals;
    intervals.push(ms);
    if (intervals.length > FULL_WINDOW) intervals.shift();
    this.decideSlow();
  }

  private decideSlow(): void {
    const slow = this.record.markedSlow || this.isSlowByMedian();
    this.record.knownSlow = slow;
    if (!slow) this.record.steppedDown = false;
  }

  private isSlowByMedian(): boolean {
    const intervals = this.record.fullIntervals;
    if (intervals.length < FULL_WINDOW) return false;
    const pace = Math.max(this.tuning.floorMs, this.tuning.missFactor * this.screenFrameMs());
    return median(intervals) >= pace;
  }

  screenFrameMs(): number {
    return this.tickIntervals.length === 0 ? DEFAULT_FRAME_MS : median(this.tickIntervals);
  }

  private noteMovingFrame(now: number): void {
    this.lastFull = null;
    const gap = this.lastMoving === null ? null : now - this.lastMoving;
    const slow = gap !== null && gap <= CONSECUTIVE_MS && gap > this.tuning.slowMs;
    this.slowRun = slow ? this.slowRun + 1 : 0;
    this.lastMoving = now;
    if (this.slowRun >= this.tuning.slowFrames) this.lowThisScrub = this.record.steppedDown = true;
  }

  private beginScrub(): void {
    if (this.scrubbing) return;
    this.scrubbing = true;
    this.lowThisScrub = this.record.steppedDown;
    this.resetMovingRun();
  }

  private endScrub(): void {
    this.scrubbing = false;
    this.lowThisScrub = false;
    this.resetMovingRun();
  }

  private resetMovingRun(): void {
    this.lastMoving = null;
    this.slowRun = 0;
  }
}
