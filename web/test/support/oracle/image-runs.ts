import { windowedHold } from "@/build/engine/machines/hysteresis";
import { preferredImage, type ShiftTest, type UnitRun } from "@/build/engine/window";
import { type Vec3 } from "@/core/model/ids";

function compareShifts(a: Vec3, b: Vec3): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

// The lexicographic key of a shift, for grouping.
function shiftKey(shift: Vec3): string {
  return shift.join(",");
}

// The retained runs of one unit (§2, "Debounce of images"). frames[k] lists the candidates of frame k (from atomShiftTests or
// centerShiftTests), and noPosition[k] is true on a frame where the unit has no position (a far frame, §3). Each image's raw
// run is drawn from its start on and holds while its hold test passes. Then gaps shorter than debounce between two raw runs
// of the same image are filled (R53), except a gap holding a noPosition frame: the unit has no position there to place an
// image at. Drop short internal runs, recovering coverage per frame from the latest-start filled
// image when no retained run covers it. Returns the runs ordered by shift and start.
export function imageRuns(
  frames: readonly (readonly ShiftTest[])[],
  { debounce, window }: { debounce: number; window: number },
  noPosition: readonly boolean[],
): UnitRun[] {
  const frameCount = frames.length;
  const testsByFrame = frames.map((tests) => new Map(tests.map((test) => [shiftKey(test.shift), test])));
  const shiftOf = new Map<string, Vec3>();
  for (const tests of frames) for (const test of tests) shiftOf.set(shiftKey(test.shift), test.shift);

  const retained: UnitRun[] = [];
  for (const [key, shift] of shiftOf) {
    retained.push(...fillShortGaps(rawRuns({ key, shift }, testsByFrame, window), debounce, noPosition));
  }

  const cover = new Uint8Array(frameCount);
  const short: (UnitRun | undefined)[] = [];
  const kept: UnitRun[] = [];
  for (const run of retained) {
    if (run.end - run.start >= debounce || run.start === 0 || run.end === frameCount) {
      kept.push(run);
      cover.fill(1, run.start, run.end);
    } else {
      for (let k = run.start; k < run.end; k++) {
        const before = short[k];
        if (before === undefined || preferredImage(run, before)) short[k] = run;
      }
    }
  }
  let open: UnitRun | undefined;
  for (let k = 0; k < frameCount; k++) {
    const run = cover[k] === 0 ? short[k] : undefined;
    if (run === undefined) open = undefined;
    else if (open !== undefined && compareShifts(open.shift, run.shift) === 0) open.end = k + 1;
    else {
      open = { shift: run.shift, start: k, end: k + 1 };
      kept.push(open);
    }
  }
  return kept.sort((a, b) => compareShifts(a.shift, b.shift) || a.start - b.start);
}

// Joins two consecutive runs of one image when the gap between them, next.start - previous.end, is shorter than debounce
// (R53; release-1's fillShortGaps), and the gap holds no frame where the unit has no position (noPosition). The runs are in
// frame order and disjoint, so the joined run ends where the later one does.
function fillShortGaps(runs: readonly UnitRun[], debounce: number, noPosition: readonly boolean[]): UnitRun[] {
  const joined: UnitRun[] = [];
  for (const run of runs) {
    const previous = joined[joined.length - 1];
    const gapHoldsNoPosition = previous !== undefined && noPosition.slice(previous.end, run.start).some(Boolean);
    if (previous && run.start - previous.end < debounce && !gapHoldsNoPosition) {
      joined[joined.length - 1] = { ...previous, end: run.end };
    } else {
      joined.push(run);
    }
  }
  return joined;
}

// One image's raw runs: it starts where its start test passes, and holds on the frames after while its hold test passes.
function rawRuns(
  { key, shift }: { key: string; shift: Vec3 },
  testsByFrame: ReadonlyMap<string, ShiftTest>[],
  window: number,
): UnitRun[] {
  const runs: UnitRun[] = [];
  let runStart: number | null = null;
  let lastStart = -Infinity;
  const frameCount = testsByFrame.length;
  for (let frame = 0; frame < frameCount; frame++) {
    const test = testsByFrame[frame].get(key);
    if (test?.starts) lastStart = frame;
    const age = test?.holds && runStart !== null ? frame - lastStart : Infinity;
    const on = windowedHold(test?.starts === true, age, window);
    if (on && runStart === null) runStart = frame;
    if (!on && runStart !== null) {
      runs.push({ shift, start: runStart, end: frame });
      runStart = null;
    }
  }
  if (runStart !== null) runs.push({ shift, start: runStart, end: frameCount });
  return runs;
}
