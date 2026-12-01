// The playback model of a trajectory: the play head, whether it plays, its speed, and what the frames supply (Supply, fed by
// the read's callbacks through the setters below). It is one set of @preact/signals-core signals: the user's three (t,
// playing, speed) and the frames' Supply, with the derived values (the hold limit, the reachable frame, the ends) as
// computed signals. The bar and the keyboard read the signals; the presenter draws from them (presenter.ts).
//
// The play head is a time in frames, not a frame number, so the slider moves smoothly and a seek can land between frames.
// A head never passes the loaded end: frames still arriving hold it there (like a video's buffered bar). While the file
// streams, the head also keeps a buffer of arrivals behind the frames the arrivals say are here (BUFFER_BATCHES, below),
// and it moves on at its own clock, never faster than the playback speed, so a batch that lands moves nothing: the head
// follows the arrivals at their pace instead of stopping and jumping each time a batch lands.
import { type ReadonlySignal, computed, effect, signal } from "@preact/signals-core";
import { lastFrame } from "../compile/motion";
import { clamp } from "../geom/numbers";
import type { LoadedScene, Target } from "../state";
import { type Arrival, FrameStore } from "../trajectory/store";
import { remembered } from "../ui/storage";

// The play head moves this many frames a second at speed 1.
export const FRAMES_PER_SECOND = 30;
const MS_PER_SECOND = 1000;
// The speeds the menu offers, as multiples of FRAMES_PER_SECOND.
export const SPEEDS = [0.05, 0.1, 0.25, 0.5, 1, 2, 4] as const;

// While the file streams, the head stays this many batches behind the frames the arrivals say are here. A batch is the
// frames that land at once, measured at run time (not a time, not a speed), so a slow machine or a big file gets the same
// few batches. BUFFER_FLOOR is the least, in frames, so a batch estimated under a frame still leaves a buffer.
export const BUFFER_BATCHES = 2;
export const BUFFER_FLOOR = 2;
// The rate is known once the arrivals span MIN_RATE_SPAN_MS (the arrivals are kept by the frame store, trajectory/store.ts).
const MIN_RATE_SPAN_MS = 500;

// What the frames hold, as the head reads it: the file's frame count (exact, or an estimate while it streams), the frames
// that have arrived, whether the read is still going on, and the arrival log the hold-back is measured from.
export interface Supply {
  readonly count: number;
  readonly exact: boolean;
  readonly loaded: number;
  readonly reading: boolean;
  readonly arrivals: readonly Arrival[];
}

// A step's direction: forward is 1, back is -1.
export type Direction = 1 | -1;

// What playing does at the last frame once the file is read: start again at the first (loop), or stop on the last (once).
export type EndMode = "loop" | "once";
export const END_MODES: readonly EndMode[] = ["loop", "once"];
const endModeStore = remembered<EndMode>("gemmy.endMode", (raw) => END_MODES.find((mode) => mode === raw) ?? "loop");

// Everything the presenter draws from, in one snapshot per frame tick (presenter.ts): the scene on show and its version
// (counted up each time the scene or its motion changes), the head's frame and share, whether it plays, and the selection.
export interface Shown {
  readonly scene: LoadedScene;
  readonly sceneVersion: number;
  readonly t: number;
  readonly k: number;
  readonly alpha: number;
  readonly playing: boolean;
  readonly selection: Target | null;
}

// ---- pure rules ----

// The last frame the head may reach from what has arrived: the last one that has arrived.
export function reachableFrame(supply: Supply): number {
  return lastFrame(Math.min(supply.count, supply.loaded));
}

// What the kept arrivals say: the rate (frames a second), the frames a batch (the mean over the kept batches after the
// first), and the latest arrival. Null until the arrivals span MIN_RATE_SPAN_MS.
interface ArrivalStats {
  readonly rate: number;
  readonly batch: number;
  readonly last: Arrival;
}
export function arrivalStats(arrivals: readonly Arrival[]): ArrivalStats | null {
  const first = arrivals[0];
  const last = arrivals[arrivals.length - 1];
  if (first === undefined || last.at - first.at < MIN_RATE_SPAN_MS) return null;
  const frames = last.count - first.count;
  return {
    rate: (frames * MS_PER_SECOND) / (last.at - first.at),
    batch: frames / (arrivals.length - 1),
    last,
  };
}

// The furthest the head may go: the loaded end when the file is whole, or while the rate is not known. While the file
// streams, it is the frames the arrivals carry on to at `now` (ms), less the buffer. The count is carried on at the arrival
// rate from the last batch, so the limit rises smoothly between batches and a head that plays at the arrival rate is never
// stopped by a batch's size. The limit never passes the loaded end.
export function holdLimit(supply: Supply, now: number): number {
  const end = reachableFrame(supply);
  if (!supply.reading) return end;
  const known = arrivalStats(supply.arrivals);
  if (known === null) return end;
  const buffer = Math.max(BUFFER_FLOOR, BUFFER_BATCHES * known.batch);
  const carried = known.last.count + ((now - known.last.at) * known.rate) / MS_PER_SECOND;
  return Math.max(0, Math.min(end, carried - buffer));
}

// The time a step asks for: the whole frame above or below the head, so a step from a fraction lands on a frame.
export function steppedTarget(t: number, direction: Direction): number {
  return direction > 0 ? Math.floor(t) + 1 : Math.ceil(t) - 1;
}

// The one forward clamp: a time moves no further than the limit. Seeks, the clock and the settle after a change all use it.
export function clampForward(target: number, limit: number): number {
  return Math.min(target, limit);
}

// Where the head is after playing `frames` frames from `t` over a run of `count` frames, once the file is read. Loop wraps with
// the period of the frame count (the last frame owns [N-1, N), so it is shown before the head comes round to the first; the
// display takes floor(t)). Once stops on the last frame.
export interface Played {
  readonly t: number;
  readonly stopped: boolean;
}
export function played(t: number, frames: number, count: number, mode: EndMode): Played {
  if (mode === "loop") return { t: (t + frames) % count, stopped: false };
  const reached = t + frames >= count;
  return { t: reached ? lastFrame(count) : t + frames, stopped: reached };
}

// What the details card describes (presenter.ts): the readout frame, the scene's version, the selection, whether the head
// plays, and the head's frame and share. Paused, the card follows the drawn geometry, so a scrub inside one frame (the
// share moves) describes it again; while playing it follows the readout frame alone.
export interface CardKey {
  readonly readout: number | null;
  readonly version: number;
  readonly selection: Target | null;
  readonly playing: boolean;
  readonly k: number;
  readonly alpha: number;
}

// Whether the card must be described again for `next`: any part of the key changed (a play-state change is the
// playing-to-paused transition), and paused, a moved share or frame too.
export function cardChanged(card: CardKey | null, next: CardKey): boolean {
  if (card === null) return true;
  if (card.readout !== next.readout || card.version !== next.version || card.selection !== next.selection) return true;
  if (card.playing !== next.playing) return true;
  return !next.playing && (card.k !== next.k || card.alpha !== next.alpha);
}

// The page's motion state, for the CSS and the browser driver: "none" with no trajectory, "loading" while its first frames
// past frame 1 are read, else "playing" or "paused".
export function motionOf(store: Playback): "none" | "loading" | "paused" | "playing" {
  if (!store.hasTrajectory.value) return "none";
  if (store.loading.value) return "loading";
  return store.playing.value ? "playing" : "paused";
}

// The store the page uses: the player bar, the keyboard and the frame loop share it.
export interface Playback {
  // The frames the supply is read from (trajectory/store.ts): the read writes it, and this model only reads it.
  readonly frames: FrameStore;
  // The user's own state: the play head (in frames), whether it plays, and the speed.
  readonly t: ReadonlySignal<number>;
  readonly playing: ReadonlySignal<boolean>;
  readonly speed: ReadonlySignal<number>;
  // What playing does at the last frame (kept per browser).
  readonly endMode: ReadonlySignal<EndMode>;
  // What the frames supply (read from the frame store), and the derived values read from it.
  readonly supply: ReadonlySignal<Supply>;
  readonly hasTrajectory: ReadonlySignal<boolean>;
  // The loading state: the file is known to be a trajectory, and its frames past frame 1 have not arrived yet (a binary file
  // leaves it once its frame count is known). The bar waits here: no play, no step, the slider disabled.
  readonly loading: ReadonlySignal<boolean>;
  readonly reachable: ReadonlySignal<number>;
  readonly limit: ReadonlySignal<number>;
  // The frame the head is on, counted from 1: a number, so a reader re-renders only when the frame changes.
  readonly headFrame: ReadonlySignal<number>;
  // Whether a step in each direction has no frame to go to (the step buttons are disabled then).
  atEnd(direction: Direction): ReadonlySignal<boolean>;
  // The file's time of frame k (0-based), or null where it gave none, as far as read.
  timestepAt(k: number): number | null;
  play(): void;
  // Plays on from where a scrub left the head, as a video player does: at the last frame it follows the end mode (a loop
  // plays on, once stays stopped), where a Play press starts again from the first frame.
  resume(): void;
  pause(): void;
  toggle(): void;
  seek(t: number): void;
  step(direction: Direction): void;
  setSpeed(speed: number): void;
  setEndMode(mode: EndMode): void;
  advance(seconds: number): void;
}

// `now` is the clock the arrivals and the hold are timed by (ms); the tests pass their own. `frames` is the store the supply
// is read from (its own by default).
export function createPlayback(
  now: () => number = () => performance.now(),
  frames: FrameStore = new FrameStore(now),
): Playback {
  const t = signal(0);
  const playing = signal(false);
  const speed = signal(1);
  const endMode = signal<EndMode>(endModeStore.read());
  // The supply is read from the frame store: the counts, the loaded frames and the arrivals are its signals.
  const supply = computed<Supply>(() => {
    const exact = frames.exact.value;
    const count = exact ?? frames.estimate.value;
    return {
      count,
      exact: exact !== null,
      loaded: Math.min(frames.loaded.value, count),
      reading: frames.reading.value,
      arrivals: frames.arrivals.value,
    };
  });
  // The clock the hold is read at: the calls that move the head stamp it first (stamp), so the hold is current.
  const clock = signal(0);

  // A trajectory is one the page knows of (its read has started) until its exact count says it has one frame or none, or one
  // with more than one frame in the store.
  const hasTrajectory = computed(() => {
    const exact = frames.exact.value;
    return supply.value.count > 1 || (frames.kind.value !== null && (exact === null || exact > 1));
  });
  const loading = computed(() => {
    const kind = frames.kind.value;
    if (kind === null || frames.loaded.value > 1) return false;
    return !(kind === "binary" && frames.exact.value !== null);
  });
  const reachable = computed(() => reachableFrame(supply.value));
  const limit = computed(() => holdLimit(supply.value, clock.value));
  const atStart = computed(() => t.value <= 0);
  const atLoadedEnd = computed(() => Math.floor(t.value) >= reachable.value);
  const atEnd = (direction: Direction): ReadonlySignal<boolean> => (direction < 0 ? atStart : atLoadedEnd);
  const headIndex = computed(() => clamp(Math.floor(t.value), 0, lastFrame(supply.value.count)));
  const headFrame = computed(() => headIndex.value + 1);

  // The head keeps its place as the reachable end moves: a batch that lands or a count that changes never moves it forward,
  // and only the loaded end can move it back. A playing head stops when no trajectory is left.
  effect(() => {
    t.value = clampForward(t.peek(), reachable.value);
  });
  effect(() => {
    if (!hasTrajectory.value) playing.value = false;
  });

  function stamp(): void {
    clock.value = now();
  }

  // Play starts from the head's place (where a scrub or a seek left it), and at the last frame it starts again from the
  // first, as a video does.
  function play(): void {
    if (!hasTrajectory.peek() || loading.peek()) return;
    const current = supply.peek();
    // While the file streams, the run's end is not known: playing never starts again from the first frame then.
    const atLast = !current.reading && t.peek() >= lastFrame(current.count);
    playing.value = true;
    t.value = atLast ? 0 : clampForward(t.peek(), reachable.peek());
  }

  function resume(): void {
    const current = supply.peek();
    const atLast = !current.reading && t.peek() >= lastFrame(current.count);
    if (atLast && endMode.peek() === "once") return;
    playing.value = hasTrajectory.peek() && !loading.peek();
  }

  function pause(): void {
    playing.value = false;
  }

  function toggle(): void {
    if (playing.peek()) pause();
    else play();
  }

  // A time that is not finite is ignored: the slider never sends one. A seek past what the hold limit allows lands on the
  // limit, and the head stays there as frames arrive: a paused head stays paused, a playing one plays on from there.
  function seek(target: number): void {
    if (!Number.isFinite(target)) return;
    stamp();
    t.value = clamp(target, 0, limit.value);
  }

  // One frame back or forward from where the head is, within the loaded frames: a step lands on a whole frame and stops
  // the play. At an end there is no frame to step to, so the step does nothing, as the disabled on-screen Next does (the
  // period key follows it: audit 3 item 6), and a playing head keeps playing.
  function step(direction: Direction): void {
    if (!hasTrajectory.peek() || loading.peek() || atEnd(direction).peek()) return;
    playing.value = false;
    t.value = clamp(steppedTarget(t.peek(), direction), 0, reachable.peek());
  }

  // A speed that is not a positive number would stop or reverse the clock, so it is ignored.
  function setSpeed(next: number): void {
    if (!Number.isFinite(next) || next <= 0) return;
    speed.value = next;
  }

  function setEndMode(mode: EndMode): void {
    endMode.value = mode;
    endModeStore.write(mode);
  }

  // The clock: the head moves by the time that passed, in frames, times the speed. While the file streams, it moves as far
  // as the hold allows, and never back: a batch moves nothing, so the head moves on at its own pace and never jumps, in
  // every end mode. Once the file is whole, the end mode decides what the head does at the ends (played).
  function advance(seconds: number): void {
    if (!playing.peek() || !hasTrajectory.peek()) return;
    const frames = seconds * FRAMES_PER_SECOND * speed.peek();
    const current = supply.peek();
    if (current.reading || current.loaded < current.count) {
      stamp();
      t.value = Math.max(t.peek(), clampForward(t.peek() + frames, limit.value));
    } else {
      const next = played(t.peek(), frames, current.count, endMode.peek());
      t.value = next.t;
      if (next.stopped) playing.value = false;
    }
  }

  return {
    t,
    playing,
    speed,
    endMode,
    supply,
    hasTrajectory,
    loading,
    reachable,
    limit,
    headFrame,
    atEnd,
    timestepAt: (k) => frames.timestepAt(k),
    frames,
    play,
    resume,
    pause,
    toggle,
    seek,
    step,
    setSpeed,
    setEndMode,
    advance,
  };
}

// The one DOM write of this module: the page's data-motion attribute follows the store. Returns the dispose.
export function mirrorToPage(store: Playback, root: HTMLElement): () => void {
  return effect(() => {
    root.dataset.motion = motionOf(store);
  });
}

export const playback = createPlayback();
