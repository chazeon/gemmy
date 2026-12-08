const MIN_GAIN = 1.05;
const MIN_FRAMES = 32;
const SAMPLE_MS = 900;

// Trial one extra lane at a time and keep it only for a clear throughput gain.
export function tuneWorkerCount(
  { initial, limit, windowMs = SAMPLE_MS }: { initial: number; limit: number; windowMs?: number },
  resize: (lanes: number) => void,
) {
  let lanes = initial;
  let reference: number | undefined;
  let done = initial >= limit;
  let start: number | undefined;
  let frames = 0;
  return (added: number, now: number): void => {
    if (done) return;
    if (start === undefined) {
      start = now;
      return;
    }
    frames += added;
    const elapsed = now - start;
    if (elapsed < windowMs || frames < MIN_FRAMES) return;
    const rate = frames / elapsed;
    start = now;
    frames = 0;
    const gained = reference === undefined || rate >= reference * MIN_GAIN;
    done = !gained || lanes === limit;
    if (gained && done) return;
    reference = rate;
    lanes += gained ? 1 : -1;
    resize(lanes);
  };
}
