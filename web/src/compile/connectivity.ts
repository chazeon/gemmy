// Bond intervals (docs/plans/motion.md §4 and §5.2): the frames in which each bond exists, read from the candidate pairs
// of every frame. This is pass 2 of the bake. It reads the pair trace only (pair-trace.ts), so the style panel re-runs it
// live when the hysteresis or the debounce moves. It is linear in the number of pairs times the number of frames.
import type { CanonicalPair } from "./pairs";
import type { PairTrace } from "./pair-trace";

// How a pair's bond forms and breaks (docs/plans/motion.md §4).
export interface ConnectivityOptions {
  // The share by which the break distance exceeds the form distance: a bond forms within r_on and breaks only above
  // r_on * (1 + hysteresis). The same share holds at the other end of a rule's window: a bond forms from r_min up and
  // breaks only below r_min / (1 + hysteresis).
  hysteresis: number;
  // A bond's state change that reverses within this many frames is dropped (0 turns debounce off).
  debounce: number;
}

// The largest hysteresis the style panel tunes live (motion/bake.ts retune): the candidates of a bake cover at least this
// band, so a retune up to it needs no second read of the file.
export const MAX_TUNED_HYSTERESIS = 0.2;

// A run of frames [start, end) in which a bond exists; end is exclusive.
export interface Interval {
  start: number;
  end: number;
}

// The form distance r_on of a pair of atoms, or null when no rule joins them: such a pair is ignored.
export type FormDistance = (i: number, j: number) => number | null;

// The shortest distance r_min a pair's bond forms at (0 for a rule with no lower end), for a pair a FormDistance names.
export type FloorDistance = (i: number, j: number) => number;

// One bond's state across the frames read so far.
interface BondTrack {
  readonly pair: CanonicalPair;
  // The bond forms from this distance (r_min) up to the next one (r_on), both included, as a rule's window is ...
  readonly formFloor: number;
  readonly formDistance: number;
  // ... and breaks below this one (r_min / (1 + hysteresis)) or above that one (r_on * (1 + hysteresis)). Between a
  // form distance and its break distance it keeps its state.
  readonly breakFloor: number;
  readonly breakDistance: number;
  // The raw state on the last frame it was set.
  alive: boolean;
  // The first frame of the current alive run (meaningful while alive).
  aliveFrom: number;
  // The last frame it was a candidate on (-1 before the first). A bond that is not a candidate on a frame is far there.
  lastSeenFrame: number;
  // The raw alive runs, in frame order, before debounce.
  runs: Interval[];
}

// The break distance of a bond: r_on * (1 + hysteresis), the form distance pushed out by the hysteresis band. The pass
// (trackOf) and the bond lengths before a bake (motion-rules.ts bondBreakLengths) read it. motion/bake.ts's search cutoff
// is the same product in another order (see kindCutoffs there).
export function breakDistanceOf(formDistance: number, hysteresis: number): number {
  return formDistance * (1 + hysteresis);
}

// Whether a bond is alive after a frame: it forms (or keeps its state) when near, is broken when far, and in the band
// between the two it keeps the state it had.
function stateAfter(near: boolean, far: boolean, wasAlive: boolean): boolean {
  return near || (!far && wasAlive);
}

// One bond with its alive runs after debounce: the pair in canonical order (pairs.ts), and its runs in frame order.
export interface BondRuns {
  pair: CanonicalPair;
  runs: Interval[];
}

// Each bond's alive runs, one entry per bond that a frame keeps (all its runs dropped by debounce means no entry), in the
// order the trace's pairs were first seen.
export function bondRuns(
  trace: PairTrace,
  formDistance: FormDistance,
  floorDistance: FloorDistance,
  options: ConnectivityOptions,
): BondRuns[] {
  const tracker = new BondTracker(trace, formDistance, floorDistance, options);
  for (let frame = 0; frame < trace.frameCount; frame++) {
    tracker.readFrame(frame);
    tracker.endAbsentBonds(frame);
  }
  // Every bond is absent from the frame after the last, so the runs still open end there.
  tracker.endAbsentBonds(trace.frameCount);
  return tracker.bonds(trace.frameCount);
}

// The state of every bond across the frames read so far, one frame at a time, in frame order.
class BondTracker {
  private readonly trace: PairTrace;
  private readonly options: ConnectivityOptions;
  // One entry per pair of the trace, in row order; null marks a pair no rule joins.
  private readonly tracks: (BondTrack | null)[];
  // The bonds alive on the frame read last. Every one of them was a candidate then, so the set is no larger than a frame.
  private readonly alive = new Set<BondTrack>();

  constructor(
    trace: PairTrace,
    formDistance: FormDistance,
    floorDistance: FloorDistance,
    options: ConnectivityOptions,
  ) {
    this.trace = trace;
    this.options = options;
    this.tracks = Array.from({ length: trace.pairCount }, (_, index) => {
      const pair = trace.pairAt(index);
      return trackOf(pair, formDistance(pair.i, pair.j), floorDistance(pair.i, pair.j), options);
    });
  }

  // Moves each pair's bond to its state on this frame. A pair with no distance on this frame is not a candidate on it.
  readFrame(frame: number): void {
    for (let index = 0; index < this.tracks.length; index++) {
      const track = this.tracks[index];
      if (track === null) continue;
      const distance = this.trace.distance(index, frame);
      if (Number.isNaN(distance)) continue;
      track.lastSeenFrame = frame;
      // Near forms (or keeps) the bond, far breaks it, and in the band between the previous state holds. A pair exactly at
      // an edge of the rule's window is near, as the static compile draws it.
      const near = track.formFloor <= distance && distance <= track.formDistance;
      const far = distance < track.breakFloor || distance > track.breakDistance;
      this.setState(track, frame, stateAfter(near, far, track.alive));
    }
  }

  // An alive bond that is not a candidate on this frame is far here, so its run ends. setState deletes the bond it ends
  // from the set being walked, which a Set allows, so no copy of the set is needed.
  endAbsentBonds(frame: number): void {
    for (const track of this.alive) {
      if (track.lastSeenFrame !== frame) this.setState(track, frame, false);
    }
  }

  // Each bond's alive runs after debounce (see debounceRuns). A bond with no kept run has no entry.
  bonds(frameCount: number): BondRuns[] {
    const bonds: BondRuns[] = [];
    for (const track of this.tracks) {
      if (track === null) continue;
      const kept = debounceRuns(track.runs, this.options.debounce, frameCount);
      if (kept.length > 0) bonds.push({ pair: track.pair, runs: kept });
    }
    return bonds;
  }

  // A run starts on the frame it turns alive and ends (exclusively) on the frame it turns far. A bond that is alive is
  // in the alive set, so the set can be walked to end the bonds a frame leaves.
  private setState(track: BondTrack, frame: number, state: boolean): void {
    if (state === track.alive) return;
    track.alive = state;
    if (state) {
      track.aliveFrom = frame;
      this.alive.add(track);
    } else {
      track.runs.push({ start: track.aliveFrom, end: frame });
      this.alive.delete(track);
    }
  }
}

// The track of a pair's bond, or null when no rule joins the pair. The form distance is asked for the pair in canonical
// order (the smaller atom first, as pairs.ts names it), so the answer does not depend on which atom came first.
function trackOf(
  pair: CanonicalPair,
  form: number | null,
  floor: number,
  options: ConnectivityOptions,
): BondTrack | null {
  if (form === null) return null;
  // The trace holds distances in float32, so the thresholds are rounded the same way. Rounding is monotone, so only a pair
  // within one float32 step of a threshold can compare differently from float64.
  return {
    pair,
    formFloor: Math.fround(floor),
    formDistance: Math.fround(form),
    breakFloor: Math.fround(floor / (1 + options.hysteresis)),
    breakDistance: Math.fround(breakDistanceOf(form, options.hysteresis)),
    alive: false,
    aliveFrom: 0,
    lastSeenFrame: -1,
    runs: [],
  };
}

// Debounce (docs/plans/motion.md §4), applied to one bond's raw runs in two steps, in this order:
//   1. fill: a gap between two runs shorter than `minFrames` is filled, which joins the two runs;
//   2. drop: a run shorter than `minFrames` is dropped, unless it touches the first or last frame, where the
//      trajectory may simply start or end.
// Filling comes first. A one-frame break inside a bond would otherwise leave two short runs, and both would be dropped
// where the bond should survive whole. Each step runs once; the result is not iterated until nothing changes.
// A gap or run of 0 frames never occurs, so minFrames 0 leaves the raw runs as they are.
export function debounceRuns(runs: Interval[], minFrames: number, frameCount: number): Interval[] {
  return dropShortRuns(fillShortGaps(runs, minFrames), minFrames, frameCount);
}

function fillShortGaps(runs: Interval[], minFrames: number): Interval[] {
  const joined: Interval[] = [];
  for (const run of runs) {
    const previous = joined[joined.length - 1];
    if (previous !== undefined && run.start - previous.end < minFrames) previous.end = run.end;
    else joined.push({ ...run });
  }
  return joined;
}

function dropShortRuns(runs: Interval[], minFrames: number, frameCount: number): Interval[] {
  return runs.filter((run) => run.end - run.start >= minFrames || run.start === 0 || run.end === frameCount);
}
