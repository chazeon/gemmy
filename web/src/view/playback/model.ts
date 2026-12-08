// The playback model of a trajectory: the play head, whether it plays, its speed, and what the frames supply (Supply, fed by
// the read's callbacks through the setters below). It is one set of @preact/signals-core signals: the user's three (t,
// playing, speed) and the frames' Supply, with the derived values (the hold limit, the reachable frame, the ends) as
// computed signals. The bar and the keyboard read the signals; the presenter draws from them (app/stage/presenter.ts).
//
// The play head is a time in frames, not a frame number, so the slider moves smoothly and a seek can land between frames.
// A head never passes the loaded end: frames still arriving hold it there (like a video's buffered bar). While the file
// streams, the head also keeps a buffer of arrivals behind the frames the arrivals say are here (clock.ts),
// and it moves on at its own clock, never faster than the playback speed, so a batch that lands moves nothing: the head
// follows the arrivals at their pace instead of stopping and jumping each time a batch lands.
import { batch, computed, effect, type ReadonlySignal, signal } from "@preact/signals-core";
import { type CommittedSample } from "@/build/engine/types";
import { type LiveSelection } from "@/build/selection/live";
import { type Arrival, FrameStore } from "@/build/trajectory/store";
import { clamp } from "@/core/geom/numbers";
import { remembered } from "@/core/lib/storage";
import { type LoadedScene, loaded } from "@/view/state";
import { played, streamingLimit } from "./clock";
import { type ExactRange, type ExactSource, exactSourceOf } from "./exact-blocks";
import { lastFrame } from "./head";

// The play head moves this many frames a second at speed 1.
export const FRAMES_PER_SECOND = 30;
export const frameWindow = signal<{ first: number; last: number } | null>(null);
const MS_PER_SECOND = 1000;
// The speeds the menu offers, as multiples of FRAMES_PER_SECOND.
export const SPEEDS = [0.05, 0.1, 0.25, 0.5, 1, 2, 4] as const;

// A pause or a release between two frames eases the head to the nearest frame over this long (at once under reduced motion).
export const SETTLE_MS = 120;
const SETTLE_SECONDS = SETTLE_MS / MS_PER_SECOND;

// What the frames hold, as the head reads it: the file's frame count (exact, or an estimate while it streams), the frames
// that have arrived, whether the read is still going on, and the arrival log the hold-back is measured from.
export interface Supply {
  readonly count: number;
  readonly exact: boolean;
  readonly loaded: number;
  readonly reading: boolean;
  readonly arrivals: readonly Arrival[];
}

// A head easing to a frame: the time it eases from, the frame it lands on, and how long it has eased (seconds).
interface Settle {
  readonly from: number;
  readonly to: number;
  elapsed: number;
}

// The head's ease: fast at first, then slowing into the frame.
function easeOut(p: number): number {
  return 1 - (1 - p) ** 3;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// A step's direction: forward is 1, back is -1.
export type Direction = 1 | -1;

// What playing does at the last frame once the file is read: start again at the first (loop), or stop on the last (once).
export type EndMode = "loop" | "once";
export const END_MODES: readonly EndMode[] = ["loop", "once"];
const endModeStore = remembered<EndMode>("gemmy.endMode", (raw) => END_MODES.find((mode) => mode === raw) ?? "loop");
// Smooth playback is on unless this browser chose off (a new key, so the default applies to every browser alike).
const smoothPlaybackStore = remembered("gemmy.smoothPlayback", (raw) => raw !== "false");

// The scene, committed coordinate sample, and selection for one presenter tick.
export interface Shown {
  readonly scene: LoadedScene;
  readonly frame: number;
  readonly sample: CommittedSample;
  readonly playing: boolean;
  readonly selection: LiveSelection | null;
}

// ---- pure rules ----

// The last frame the head may reach from what has arrived: the last one that has arrived.
function reachableFrame(supply: Supply): number {
  return lastFrame(Math.min(supply.count, supply.loaded));
}

// The time a step asks for: the whole frame above or below the head, so a step from a fraction lands on a frame.
function steppedTarget(t: number, direction: Direction): number {
  return direction > 0 ? Math.floor(t) + 1 : Math.ceil(t) - 1;
}

// What the details card describes (present-rules.ts): the readout frame, the scene's version, the selection, whether the head
// plays, and the head's frame and share. Paused, the card follows the drawn geometry, so a scrub inside one frame (the
// share moves) describes it again; while playing it follows the readout frame alone. The held state is the slider's
// (view/render/moving-quality.ts): the card waits while the slider is held, so letting go is a change too.
export interface CardKey {
  readonly readout: number | null;
  readonly version: number;
  readonly selection: LiveSelection | null;
  readonly playing: boolean;
  readonly k: number;
  readonly alpha: number;
  readonly recordsK?: number;
  readonly held: boolean;
}

// Whether the card must be described again for `next`: any part of the key changed (a play-state change is the
// playing-to-paused transition), and paused, a moved share or frame too.
export function cardChanged(card: CardKey | null, next: CardKey): boolean {
  if (card === null) return true;
  if (card.readout !== next.readout || card.version !== next.version || card.selection !== next.selection) return true;
  if (card.playing !== next.playing || card.held !== next.held) return true;
  return !next.playing && (card.k !== next.k || card.alpha !== next.alpha || card.recordsK !== next.recordsK);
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
  // The frames the supply is read from (build/trajectory/store.ts): the read writes it, and this model only reads it.
  readonly frames: FrameStore;
  // The user's own state: the play head (in frames), whether it plays, and the speed.
  readonly t: ReadonlySignal<number>;
  readonly playing: ReadonlySignal<boolean>;
  readonly speed: ReadonlySignal<number>;
  readonly smoothPlayback: ReadonlySignal<boolean>;
  // Whether the head plays, is dragged, or eases to a frame.
  readonly moving: ReadonlySignal<boolean>;
  // The frame a head is easing to after a pause or a release, or null when it is not easing.
  readonly settledFrame: ReadonlySignal<number | null>;
  readonly drawTime: ReadonlySignal<number>;
  // What playing does at the last frame (kept per browser).
  readonly endMode: ReadonlySignal<EndMode>;
  // What the frames supply (read from the frame store), and the derived values read from it.
  readonly supply: ReadonlySignal<Supply>;
  readonly exactRanges: ReadonlySignal<readonly ExactRange[] | null>;
  setExactSource(source: () => ExactSource | null): void;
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
  seek(t: number, wholeFrame?: boolean): void;
  step(direction: Direction, withinHold?: boolean): void;
  // A listener is called each time the head is moved by hand (a seek or a step), not by playing.
  onMovedByHand(listener: () => void): () => void;
  setSpeed(speed: number): void;
  setSmoothPlayback(smooth: boolean): void;
  // The slider's press and release: a drag moves the head, and the release lands it on the nearest frame.
  press(): void;
  release(): void;
  setEndMode(mode: EndMode): void;
  advance(seconds: number): void;
}

// `now` is the clock the arrivals and the hold are timed by (ms); the tests pass their own. `frames` is the store the supply
// is read from (its own by default).
export function createPlayback(
  now: () => number = () => performance.now(),
  frames: FrameStore = new FrameStore(now),
  reduced: () => boolean = prefersReducedMotion,
): Playback {
  const t = signal(0);
  const playing = signal(false);
  const speed = signal(1);
  const settle = signal<Settle | null>(null);
  const smoothPlayback = signal(smoothPlaybackStore.read());
  const dragging = signal(false);
  // The one place "moving" is decided: the head plays, is dragged, or eases to a frame after a pause or a release.
  const moving = computed(() => playing.value || dragging.value || settle.value !== null);
  const settledFrame = computed(() => settle.value?.to ?? null);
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
  const readSource = signal<() => ExactSource | null>(() => null);
  const exactSource = computed(() => readSource.value());
  const exactRanges = computed(() => exactSource.value?.blocks() ?? null);
  let lastPriority: { source: ExactSource; frame: number; seek: boolean } | undefined;

  function prioritize(frame: number, seek: boolean): void {
    const source = exactSource.peek();
    if (source === null) return;
    const block = exactRanges.peek()!.find(([from, to]) => from <= frame && frame < to);
    if (!seek && block !== undefined && frame === block[1] - 1 && block[1] < supply.peek().count) frame++;
    if (lastPriority?.source === source && lastPriority.frame === frame && (!seek || lastPriority.seek)) return;
    lastPriority = { source, frame, seek };
    source.request(frame, seek);
  }

  const loading = computed(() => {
    const kind = frames.kind.value;
    if (exactSource.value !== null) return frames.loaded.value === 0;
    if (kind === null || frames.loaded.value > 1) return false;
    return !(kind === "binary" && frames.exact.value !== null);
  });
  const reachable = computed(() => reachableFrame(supply.value));
  const limit = computed(() => {
    const current = supply.value;
    const end = reachable.value;
    if (!current.reading) return end;
    return streamingLimit({ start: 0, end, arrivals: current.arrivals }, clock.value);
  });
  // A grab without a drag keeps the same frame. A moved drag and its release share the hold's last whole frame.
  let pressedAt = 0;
  const drawTime = computed(() => {
    const target = settledFrame.value;
    const within = Math.min(target ?? t.value, reachable.value);
    if (dragging.value && t.value !== pressedAt) return Math.min(Math.round(within), Math.floor(limit.value));
    return target === null && playing.value && smoothPlayback.value ? within : Math.floor(within);
  });
  const atStart = computed(() => drawTime.value <= 0);
  const atLoadedEnd = computed(() => Math.floor(t.value) >= reachable.value);
  const atEnd = (direction: Direction): ReadonlySignal<boolean> => (direction < 0 ? atStart : atLoadedEnd);
  const headFrame = computed(() => clamp(Math.floor(t.value), 0, lastFrame(supply.value.count)) + 1);

  effect(() => {
    t.value = Math.min(t.peek(), reachable.value);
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
    t.value = atLast ? 0 : Math.min(t.peek(), reachable.peek());
  }

  function resume(): void {
    const current = supply.peek();
    const atLast = !current.reading && t.peek() >= lastFrame(current.count);
    if (atLast && endMode.peek() === "once") return;
    playing.value = hasTrajectory.peek() && !loading.peek();
  }

  // A pause of a playing head settles forward on the next frame: playback runs forward, so the stage slows to a stop
  // instead of backing up. A head already on a frame stays.
  function pause(): void {
    settleOn(playing.peek() ? "next" : "nearest");
    playing.value = false;
  }

  // A press on the slider takes the head over: any settle in progress stops where it is.
  function press(): void {
    pressedAt = t.peek();
    settle.value = null;
    dragging.value = true;
  }

  // A release (the slider let go, or a click on the track) settles the head on the nearest frame: a drag has no
  // direction, and the nearest frame is the one the pointer chose. A release that moved nothing leaves the head where it is.
  function release(): void {
    if (!dragging.peek()) return;
    if (t.peek() !== pressedAt) settleOn("nearest");
    dragging.value = false;
  }

  // Lands the head on a whole frame the hold allows: it eases there over SETTLE_MS, or jumps at once under reduced motion.
  function settleOn(toward: "next" | "nearest"): void {
    const whole = toward === "next" ? Math.ceil(t.peek()) : Math.round(t.peek());
    const target = Math.min(whole, Math.floor(limit.peek()));
    if (target === t.peek() || reduced()) {
      t.value = target;
      settle.value = null;
    } else {
      settle.value = { from: t.peek(), to: target, elapsed: 0 };
    }
  }

  function toggle(): void {
    if (playing.peek()) pause();
    else play();
  }

  // A time that is not finite is ignored: the slider never sends one. A seek past what the hold limit allows lands on the
  // limit, and the head stays there as frames arrive: a paused head stays paused, a playing one plays on from there.
  function seek(target: number, wholeFrame = false): void {
    if (!Number.isFinite(target)) return;
    batch(() => {
      stamp();
      settle.value = null;
      t.value = clamp(target, 0, wholeFrame ? Math.floor(limit.peek()) : limit.peek());
      prioritize(Math.round(t.peek()), true);
      movedByHand();
    });
  }

  // One frame back or forward from the frame drawn (drawTime, so a head inside a frame steps from that frame), within the
  // loaded frames: a step lands on a whole frame and stops
  // the play. At an end there is no frame to step to, so the step does nothing, as the disabled on-screen Next does (the
  // period key follows it: audit 3 item 6), and a playing head keeps playing.
  function step(direction: Direction, withinHold = false): void {
    if (!hasTrajectory.peek() || loading.peek() || (!withinHold && atEnd(direction).peek())) return;
    batch(() => {
      if (withinHold) stamp();
      const from = settle.peek()?.to ?? Math.floor(drawTime.peek());
      const end = withinHold ? Math.floor(limit.peek()) : reachable.peek();
      const target = clamp(steppedTarget(from, direction), 0, end);
      if (withinHold && target === t.peek()) return;
      playing.value = false;
      settle.value = null;
      t.value = target;
      prioritize(t.peek(), true);
      movedByHand();
    });
  }

  // The listeners a hand move (seek, step) calls: the stage's quality hears the head move (app/stage/stage.ts). Playing calls none.
  const movedListeners = new Set<() => void>();
  function onMovedByHand(listener: () => void): () => void {
    movedListeners.add(listener);
    return () => movedListeners.delete(listener);
  }
  function movedByHand(): void {
    for (const listener of movedListeners) listener();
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

  function setSmoothPlayback(smooth: boolean): void {
    smoothPlayback.value = smooth;
    smoothPlaybackStore.write(smooth);
  }

  // The clock: the head moves by the time that passed, in frames, times the speed. While the file streams, it moves as far
  // as the hold allows, and never back: a batch moves nothing, so the head moves on at its own pace and never jumps, in
  // every end mode. Once the file is whole, the end mode decides what the head does at the ends (played).
  // An ease in progress is the whole of the tick: the head lands on its frame before it plays on.
  function easeSettle(s: Settle, seconds: number): void {
    s.elapsed += seconds;
    const p = s.elapsed / SETTLE_SECONDS;
    if (p >= 1) {
      t.value = s.to;
      settle.value = null;
    } else {
      t.value = s.from + (s.to - s.from) * easeOut(p);
    }
  }

  function advance(seconds: number): void {
    const settling = settle.peek();
    if (settling !== null) {
      easeSettle(settling, seconds);
      return;
    }
    if (!playing.peek() || !hasTrajectory.peek()) return;
    const range = frameWindow.peek();
    if (range !== null && (Math.floor(t.peek()) < range.first || Math.floor(t.peek()) >= range.last)) return;
    const frames = seconds * FRAMES_PER_SECOND * speed.peek();
    const current = supply.peek();
    if (current.reading || current.loaded < current.count) {
      stamp();
      t.value = Math.max(t.peek(), Math.min(t.peek() + frames, limit.peek()));
    } else {
      const next = played(t.peek(), frames, { count: current.count, mode: endMode.peek() });
      t.value = next.t;
      if (next.stopped) playing.value = false;
    }
    prioritize(Math.floor(t.peek()), false);
  }

  return {
    t,
    playing,
    speed,
    smoothPlayback,
    moving,
    settledFrame,
    drawTime,
    endMode,
    supply,
    exactRanges,
    setExactSource: (source) => {
      readSource.value = source;
    },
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
    setSmoothPlayback,
    press,
    release,
    setEndMode,
    advance,
    onMovedByHand,
  };
}

// The one DOM write of this module: the page's data-motion attribute follows the store. Returns the dispose.
export function mirrorToPage(store: Playback, root: HTMLElement): () => void {
  return effect(() => {
    root.dataset.motion = motionOf(store);
  });
}

// A decoded batch can fill any part of the file's time axis.
class DecodedTimesteps extends FrameStore {
  private readonly times: number[] = [];

  installTimesteps(from: number, timesteps: Float64Array): void {
    for (let i = 0; i < timesteps.length; i++) this.times[from + i] = timesteps[i];
  }

  override timestepAt(k: number): number | null {
    const time = this.times[k];
    return time === undefined ? super.timestepAt(k) : Number.isNaN(time) ? null : time;
  }

  override reset(): void {
    this.times.length = 0;
    super.reset();
  }
}

export const playbackFrames = new DecodedTimesteps();
export const playback = createPlayback(undefined, playbackFrames);
playback.setExactSource(() => exactSourceOf(loaded.value.publication?.store.frames));
