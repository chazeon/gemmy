// The frames as the page holds them: Float32 coordinates less frame 1's whole cells (pageBase), so the
// precision is about the motion and not the image. The motion worker makes a page frame from a read's frame; the page
// keeps them in file order.
import { signal } from "@preact/signals-core";
import { type Vec3 } from "@/core/model/ids";

// A frame as the page holds it: the same as TrajectoryFrame, with the fractional coordinates in Float32Array, less frame 1's
// whole cells (pageBase). A Float32 keeps 24 bits, so a fraction is kept to about 6e-8 of what is left .
export interface PageFrame {
  lattice: [Vec3, Vec3, Vec3];
  fractional: Float32Array;
  timestep: number | null;
  // The frame's Keep centered translation, in fractions of its cell (FrameArrays.shift): zero until the page sets it.
  shift: Vec3;
}

// A batch that landed: when (ms), and the frames loaded after it. The arrivals are what the playback's hold-back is measured
// from (view/playback/model.ts).
export interface Arrival {
  readonly at: number;
  readonly count: number;
}

// The arrivals are kept for the rate, over this last stretch of time.
const RATE_WINDOW_MS = 4000;

// The kind of trajectory the page knows the file to be, from its read's start: a text file, or a binary one (DCD, XTC, TRR).
// Null until then and after a stop. The player bar shows from its start, before any frame (view/playback/model.ts, loading).
export type TrajectoryKind = "text" | "binary";

// The frames of the trajectory on show, as the page counts them: the file's time of each frame in file order, and what the read has
// done so far (how many frames are here, the frame count from the index or the estimate while the file streams, whether the read is
// still going on). The frames themselves are the run's (build/engine/run-store.ts). The read writes it (app/tab/trajectory-load.ts);
// the playback reads it, and nothing else sets its counts. Its signals are the playback's inputs.
export class FrameStore {
  private timesteps: (number | null)[] = [];
  readonly loaded = signal(0);
  readonly arrivals = signal<readonly Arrival[]>([]);
  readonly reading = signal(false);
  readonly kind = signal<TrajectoryKind | null>(null);
  // The file's exact frame count (the index's, or the read's end), null until it is known.
  readonly exact = signal<number | null>(null);
  // The estimate of the count while the file streams.
  readonly estimate = signal(0);
  private readonly now: () => number;

  constructor(now: () => number = () => performance.now()) {
    this.now = now;
  }

  // The frame count the playback uses: the exact count when known, else the estimate.
  get count(): number {
    return this.exact.peek() ?? this.estimate.peek();
  }

  setExactFrames(count: number): void {
    this.exact.value = Math.max(0, Math.floor(count));
    this.noFramesNoArrivals();
  }

  setEstimatedFrames(count: number): void {
    this.estimate.value = Math.max(0, Math.floor(count));
    this.noFramesNoArrivals();
  }

  // No frames means no file: the next file starts at its first frame, not at the old file's arrival rate.
  private noFramesNoArrivals(): void {
    if (this.count === 0) this.arrivals.value = [];
  }

  // The frames loaded so far, never more than the count. A rise is an arrival, stamped now.
  setLoaded(count: number): void {
    const loaded = Math.min(Math.max(0, Math.floor(count)), this.count);
    if (loaded > this.loaded.peek()) {
      const at = this.now();
      this.arrivals.value = [
        ...this.arrivals.peek().filter((arrival) => at - arrival.at <= RATE_WINDOW_MS),
        { at, count: loaded },
      ];
    }
    this.loaded.value = loaded;
  }

  // The times of the frames a publication added, in file order.
  addTimesteps(added: readonly (number | null)[]): void {
    this.timesteps.push(...added);
  }

  // The file's time of frame k (0-based), or null where it gave none, as far as read. A frame is here once its batch is added
  // and the loaded count follows (setLoaded), so the loaded count is what a reader depends on.
  timestepAt(k: number): number | null {
    this.loaded.value;
    return this.timesteps[k] ?? null;
  }

  setReading(reading: boolean): void {
    this.reading.value = reading;
  }

  // The page knows the file is a trajectory of this kind: its read starts.
  begin(kind: TrajectoryKind): void {
    this.kind.value = kind;
  }

  // Drops everything the read put here: the frames, the counts and the arrivals.
  reset(): void {
    this.timesteps = [];
    this.arrivals.value = [];
    this.loaded.value = 0;
    this.reading.value = false;
    this.kind.value = null;
    this.exact.value = null;
    this.estimate.value = 0;
  }
}
