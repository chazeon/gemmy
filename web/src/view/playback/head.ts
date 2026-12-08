// Where the play head is, in frames: the head is a time t on the run's frame axis, [0, lastFrame]. Pure: no state, no DOM.
import { clamp } from "@/core/geom/numbers";

// The frame the play head is on (k), and the share alpha of the way to the next one. At the last frame there is no next
// frame, so alpha is 0 and the head rests on it.
export interface Playhead {
  k: number;
  alpha: number;
}

// The index of the last frame of a run. A run with no frames is treated as one frame, so it still has a frame 1.
export function lastFrame(frameCount: number): number {
  return Math.max(frameCount - 1, 0);
}

// Writes the play head's frame and share into `out`, so a tick that asks every frame allocates nothing. A time outside the run
// clamps to it; NaN has no place in the run, so it is an error.
export function playheadInto(out: Playhead, t: number, frameCount: number): void {
  if (Number.isNaN(t)) throw new Error("playback: play head time is NaN");
  const last = lastFrame(frameCount);
  const time = clamp(t, 0, last);
  const k = Math.floor(time);
  if (k >= last) {
    out.k = last;
    out.alpha = 0;
    return;
  }
  out.k = k;
  out.alpha = time - k;
}
