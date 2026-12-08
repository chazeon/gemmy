// The load progress (web/src/view/page/load-progress.ts, docs/ui.md "Load progress"): the stage order, the 150 ms threshold, the
// elapsed seconds after 2 s in one stage, the byte count of a read, and the words the indicator shows. A fake clock stands
// for the browser's (the module takes its clock as a parameter), so no case waits on real time; the numbers are worked out
// beside each case. Moved from tests/test_ts_load_progress.py.
import { describe, expect, it } from "vitest";
import { openSource } from "@/read/gzip/source";
import {
  atomsText,
  type Clock,
  createLoadProgress,
  DRAWING,
  ELAPSED_AFTER_MS,
  FINDING_NEIGHBORS,
  type LoadView,
  percentRead,
  placementOf,
  progressText,
  READING_ATOMS,
  READING_FILE,
  READING_SCENE,
  SHOW_AFTER_MS,
  sizeText,
} from "@/view/page/load-progress";

// A fake clock: `advance(ms)` runs the timers due by then, in time order, at their own times; `frame()` runs the frame
// callbacks queued so far.
function fakeClock() {
  let t = 0;
  let timers: { at: number; fn: () => void; done: boolean }[] = [];
  let frames: { fn: () => void; done: boolean }[] = [];
  const clock: Clock = {
    now: () => t,
    after(ms, fn) {
      const item = { at: t + ms, fn, done: false };
      timers.push(item);
      return () => {
        item.done = true;
      };
    },
    nextFrame(fn) {
      const item = { fn, done: false };
      frames.push(item);
      return () => {
        item.done = true;
      };
    },
  };
  return {
    clock,
    advance(ms: number) {
      const end = t + ms;
      for (;;) {
        const due = timers.filter((x) => !x.done && x.at <= end).sort((a, b) => a.at - b.at)[0];
        if (due === undefined) break;
        t = Math.max(t, due.at);
        due.done = true;
        due.fn();
      }
      timers = timers.filter((x) => !x.done);
      t = end;
    },
    frame() {
      const batch = frames;
      frames = [];
      for (const item of batch) if (!item.done) item.fn();
    },
  };
}

const job = new AbortController().signal;
const stale = AbortSignal.abort();

// The view as the cases compare it: its fields and the words the indicator shows.
function snap(view: LoadView | null) {
  if (view === null) return null;
  const { stage, placement, elapsedS, atoms, bytes } = view;
  return { stage, placement, elapsedS, atoms, bytes, text: progressText(view) };
}

describe("the load progress", () => {
  it("shows nothing before 150 ms, then the card's stage, with no size and no count", () => {
    const fake = fakeClock();
    const lp = createLoadProgress(fake.clock);
    lp.begin({ placement: "card", stage: READING_SCENE, file: null });
    const early = snap(lp.view.value);
    fake.advance(149);
    const before = snap(lp.view.value);
    fake.advance(1);
    expect(SHOW_AFTER_MS).toBe(150);
    expect(early).toBeNull();
    expect(before).toBeNull();
    expect(snap(lp.view.value)).toEqual({
      stage: "Reading the scene",
      placement: "card",
      elapsedS: null,
      atoms: null,
      bytes: null,
      text: "Reading the scene",
    });
  });

  it("moves stages forward only, and a stale job is ignored", () => {
    const fake = fakeClock();
    const lp = createLoadProgress(fake.clock);
    lp.begin({ placement: "card", stage: READING_FILE, file: null });
    fake.advance(150);
    lp.stage(job, READING_ATOMS);
    lp.stage(job, READING_FILE); // earlier: ignored
    lp.stage(stale, FINDING_NEIGHBORS); // stale job: ignored
    const afterStale = snap(lp.view.value)?.stage;
    lp.stage(job, FINDING_NEIGHBORS);
    lp.atoms(job, 1200000);
    expect(afterStale).toBe("Reading atoms");
    expect(snap(lp.view.value)).toEqual({
      stage: "Finding neighbors",
      placement: "card",
      elapsedS: null,
      atoms: 1200000,
      bytes: null,
      text: "Finding neighbors · 1.2 M atoms",
    });
  });

  it("shows elapsed seconds only after 2 s in one stage", () => {
    const fake = fakeClock();
    const lp = createLoadProgress(fake.clock);
    lp.begin({ placement: "message", stage: READING_FILE, file: null });
    fake.advance(150);
    lp.stage(job, FINDING_NEIGHBORS); // at 150 ms
    fake.advance(ELAPSED_AFTER_MS - 1); // 1999 ms in the stage
    const justUnder = snap(lp.view.value)?.elapsedS;
    fake.advance(1); // 2000 ms in the stage
    const at2s = snap(lp.view.value)?.text;
    fake.advance(2000); // 4000 ms in the stage
    const at4s = snap(lp.view.value)?.text;
    expect(justUnder).toBeNull();
    expect(at2s).toBe("Finding neighbors… 2 s");
    expect(at4s).toBe("Finding neighbors… 4 s");
  });

  it("restarts the elapsed clock when a stage changes", () => {
    const fake = fakeClock();
    const lp = createLoadProgress(fake.clock);
    lp.begin({ placement: "card", stage: READING_FILE, file: null });
    fake.advance(150);
    fake.advance(3000); // Reading the file: 3 s in
    lp.stage(job, READING_ATOMS); // at 3150 ms: the count restarts here
    fake.advance(1000);
    expect(snap(lp.view.value)?.elapsedS).toBeNull();
  });

  it("ends the drawing stage at the first frame", () => {
    const fake = fakeClock();
    let drawn = 0;
    const lp = createLoadProgress(fake.clock);
    lp.begin({ placement: "card", stage: READING_ATOMS, file: null });
    fake.advance(150);
    lp.drawing(job, () => drawn);
    const waiting = snap(lp.view.value)?.stage;
    fake.frame(); // no frame drawn yet
    const stillWaiting = snap(lp.view.value) !== null;
    drawn = 1;
    fake.frame(); // the first frame is drawn
    expect(waiting).toBe(DRAWING);
    expect(stillWaiting).toBe(true);
    expect(snap(lp.view.value)).toBeNull();
  });

  it("is ended by a failed load", () => {
    const fake = fakeClock();
    const lp = createLoadProgress(fake.clock);
    lp.begin({ placement: "card", stage: READING_FILE, file: null });
    fake.advance(150);
    lp.end();
    expect(snap(lp.view.value)).toBeNull();
  });

  it("counts the file's read in bytes and shows the size", async () => {
    const fake = fakeClock();
    const lp = createLoadProgress(fake.clock);
    const file = new Blob([new Uint8Array(2000)]);
    lp.begin({ placement: "card", stage: READING_FILE, file });
    fake.advance(150);
    const before = snap(lp.view.value)?.bytes;
    for await (const chunk of (await openSource(file)).stream()) void chunk; // each chunk reports its bytes
    // The read of a 2000-byte file reports 2000 bytes read: the bar is 2000 of 2000, and the size shows as "2 KB".
    expect(before).toBeNull();
    expect(snap(lp.view.value)).toEqual({
      stage: "Reading the file",
      placement: "card",
      elapsedS: null,
      atoms: null,
      bytes: { read: 2000, size: 2000 },
      text: "Reading the file · 2 KB",
    });
  });

  it("the bar's value is the percent read, 0 to 100, and 0 for an empty file", () => {
    // 2 MB of an 8 MB file is 25; the value never passes 100, and an empty file has no read to show.
    expect([percentRead(2097152, 8388608), percentRead(8388608, 8388608), percentRead(0, 0)]).toEqual([25, 100, 0]);
    expect(percentRead(9, 8)).toBe(100);
  });

  it("a load shows under the toolbar when its tab is on the stage, else in the card", () => {
    // The tab on the stage reloads; another tab, or any tab with nothing on the stage (a first load, or the start screen), is
    // a new load in the card.
    const shown = { name: "shown" };
    const other = { name: "other" };
    expect([placementOf(shown, shown), placementOf(shown, other), placementOf(null, other)]).toEqual([
      "message",
      "card",
      "card",
    ]);
  });

  it("words for counts and sizes", () => {
    expect([atomsText(1200000), atomsText(5300), atomsText(12)]).toEqual(["1.2 M atoms", "5.3 k atoms", "12 atoms"]);
    expect([sizeText(1536), sizeText(1.2 * 1048576), sizeText(1048576 * 3)]).toEqual(["2 KB", "1.2 MB", "3.0 MB"]);
  });
});
