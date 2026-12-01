// How big a read's batches are (design §4): the full size, and the ramp that the first batches grow along to it. Shared by the
// read job, which cuts the batches, and the pool, which sizes itself by them.

// A batch's frames are about this many bytes (motion.md §11.7 step 3: 4 MB was the best or tied on both files). A memory and
// latency unit, not a speed setting.
export const BATCH_BYTES = 4 * 1024 * 1024;

// The size of batch number `k` (from 0), in bytes, when a full batch is `full`: batches start small and grow by one step
// (full / RAMP_START) each, up to `full`. The batches are applied in file order, so nothing plays before the first one is
// parsed and checked; a first batch of a full 4 MB (about 390 frames of an XTC) kept the first frames waiting for seconds.
// A first batch of one step lands at once. The parse workers take the batches in order and decode at about the same rate,
// so batches that grow evenly land evenly: the frames keep arriving (doubling sizes left a 6 s gap on a 100 MB XTC, as the
// batches of the full size all landed together), and the lanes stay busy, so the read ends no later than with full batches.
export const RAMP_START = 16;
export function batchSizeAt(k: number, full: number): number {
  return Math.min(full, (full / RAMP_START) * (k + 1));
}
