import { type Arrival } from "@/build/trajectory/store";
import { clamp } from "@/core/geom/numbers";
import { lastFrame } from "./head";

const MS_PER_SECOND = 1000;

// While the file streams, the head stays this many batches behind the frames the arrivals say are here. A batch is the
// frames that land at once, measured at run time (not a time, not a speed), so a slow machine or a big file gets the same
// few batches. BUFFER_FLOOR is the least, in frames, so a batch estimated under a frame still leaves a buffer.
const BUFFER_BATCHES = 2;
const BUFFER_FLOOR = 2;
// The rate is known once the arrivals span MIN_RATE_SPAN_MS (the arrivals are kept by the frame store, build/trajectory/store.ts).
const MIN_RATE_SPAN_MS = 500;
// What the kept arrivals say: the rate (frames a second), the frames a batch (the mean over the kept batches after the
// first), and the latest arrival. Null until the arrivals span MIN_RATE_SPAN_MS.
interface ArrivalStats {
  readonly rate: number;
  readonly batch: number;
  readonly last: Arrival;
}
function arrivalStats(arrivals: readonly Arrival[]): ArrivalStats | null {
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
export function streamingLimit(
  supply: { end: number; start: number; arrivals: readonly Arrival[] },
  now: number,
): number {
  const { start, end, arrivals } = supply;
  const known = arrivalStats(arrivals);
  if (known === null) return end;
  const buffer = Math.max(BUFFER_FLOOR, BUFFER_BATCHES * known.batch);
  const carried = known.last.count + ((now - known.last.at) * known.rate) / MS_PER_SECOND;
  return clamp(carried - buffer, start, end);
}

// Where the head is after playing `frames` frames from `t` over a run of `count` frames, once the file is read. Loop wraps with
// the period of the frame count (the last frame owns [N-1, N), so it is shown before the head comes round to the first; the
// display takes floor(t)). Once stops on the last frame.
interface Played {
  readonly t: number;
  readonly stopped: boolean;
}
export function played(t: number, frames: number, { count, mode }: { count: number; mode: "loop" | "once" }): Played {
  if (mode === "loop") return { t: (t + frames) % count, stopped: false };
  const reached = t + frames >= count;
  return { t: reached ? lastFrame(count) : t + frames, stopped: reached };
}
