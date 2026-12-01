// Runs of frames for the whole-run scene (docs/plans/motion.md §10.7h). A primitive's runs are sorted and merged when
// they overlap or touch, so the same set of frames always gives the same list, whatever order they were found in.
import type { Interval } from "./connectivity";

// The runs, sorted by start and merged. The result holds new objects: the input runs are not changed.
export function normalizeRuns(runs: readonly Interval[]): Interval[] {
  const sorted = [...runs].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Interval[] = [];
  for (const run of sorted) {
    const last = merged.at(-1);
    if (last !== undefined && run.start <= last.end) last.end = Math.max(last.end, run.end);
    else merged.push({ start: run.start, end: run.end });
  }
  return merged;
}

// Adds the frames [start, end) to a list of runs in frame order, extending the last run when it ends where this one
// starts.
export function extendRuns(runs: Interval[], start: number, end: number): void {
  const last = runs.at(-1);
  if (last !== undefined && last.end === start) last.end = end;
  else runs.push({ start, end });
}

// The frames both lists of runs hold. Each list is sorted and merged (normalizeRuns), and so is the result.
export function intersectRuns(a: readonly Interval[], b: readonly Interval[]): Interval[] {
  const out: Interval[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const start = Math.max(a[i].start, b[j].start);
    const end = Math.min(a[i].end, b[j].end);
    if (start < end) out.push({ start, end });
    if (a[i].end < b[j].end) i++;
    else j++;
  }
  return out;
}
