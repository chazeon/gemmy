// The message line's timed note (src/view/page/message.ts): its clock runs only while it is the line on show, only the note
// fades, and a standing error over it leaves it to come back. Time is fake: each wait advances the clock, so the timers
// fire in the order they would in real time, without the waits.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadNote } from "@/app/shell/load-note";
import {
  clearNote,
  countedNotes,
  fadingNote,
  line,
  type NoteInput,
  note,
  STAY,
  setStanding,
  standing,
  timed,
} from "@/view/page/message";

const wait = (ms: number) => vi.advanceTimersByTime(ms);
const undo = { label: "Undo", run() {} };

beforeEach(() => {
  // The clock reads performance.now() and schedules with setTimeout, so both are faked.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  clearNote();
  standing.value = {};
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the message line's timed note", () => {
  it("keeps an undo through a standing error longer than the note, and brings it back", () => {
    note({ title: "Used the saved map", ms: 300, action: undo });
    setStanding("error", { title: "reader failed", kind: "error" });
    wait(400);
    const result: Record<string, boolean> = {
      // The note's time ran out under the error, but the note is still there, with its Undo, and not fading.
      noteKept: timed.value !== null,
      errorOnTop: line.value?.kind === "error",
      errorNotFaded: fadingNote.value === null,
    };
    setStanding("error", null);
    result.undoBack = line.value?.action?.label === "Undo";
    wait(150);
    result.undoStill = line.value?.action?.label === "Undo" && fadingNote.value === null;
    wait(250);
    result.fadingNow = fadingNote.value !== null && fadingNote.value === line.value;
    wait(500);
    result.cleared = timed.value === null;
    expect(result).toEqual({
      noteKept: true,
      errorOnTop: true,
      errorNotFaded: true,
      undoBack: true,
      undoStill: true,
      fadingNow: true,
      cleared: true,
    });
  });

  it("never fades a standing message under the fading note", () => {
    note({ title: "Saved", ms: 50 });
    wait(150);
    const fadingBefore = fadingNote.value !== null;
    setStanding("error", { title: "reader failed", kind: "error" });
    const result = {
      fadingBefore,
      errorOnTop: line.value?.kind === "error",
      // The note is fading under the error, and the error is not the faded one.
      errorNotFaded: fadingNote.value !== line.value,
    };
    expect(result).toEqual({ fadingBefore: true, errorOnTop: true, errorNotFaded: true });
  });

  it("does not expire a stay note", () => {
    note({ title: "Rendering", ms: STAY });
    wait(120);
    const result = { shown: timed.value !== null, fading: fadingNote.value !== null };
    expect(result).toEqual({ shown: true, fading: false });
  });

  it("keeps a pending undo through a render progress update", () => {
    // The serve page reports render progress as the standing "render" message (app/shell/live.ts), so it does not replace a
    // note's Undo; the Undo is still on the line when the render is cleared, and the progress shows once the Undo goes.
    note({ title: "Used the saved map", ms: STAY, action: undo });
    setStanding("render", { title: "Rendering out.png…" });
    const during = line.value?.action?.label === "Undo";
    setStanding("render", null);
    const result = { during, after: timed.value?.action?.label === "Undo" };
    expect(result).toEqual({ during: true, after: true });
  });

  it("gives a note a title and a plain text detail", () => {
    // A detail given as a list is one line per entry; none is a detail; a title alone has no detail.
    note({ title: "Could not load a.pdb", detail: "atom count '2' needs <b>more</b> lines", kind: "error" });
    const reason = { title: timed.value?.title, detail: timed.value?.detail };
    note(countedNotes("Loaded", ["first", "second"]));
    const several = { title: timed.value?.title, detail: timed.value?.detail, kind: timed.value?.kind };
    note({ title: "Saved view.png" });
    const result = { reason, several, plain: timed.value?.detail };
    expect(result).toEqual({
      reason: { title: "Could not load a.pdb", detail: "atom count '2' needs <b>more</b> lines" },
      several: { title: "Loaded with 2 notes", detail: "first\nsecond", kind: "warning" },
      plain: null,
    });
  });

  it("gives an error note no timer and an info note one", () => {
    // docs/ui.md: info fades; errors stay until dismissed. The timers the clock starts are recorded, not waited for.
    const timers = vi.spyOn(globalThis, "setTimeout");
    note({ title: "The change was not applied", kind: "error" });
    const error = timers.mock.calls.length;
    note({ title: "Saved view.png" });
    const info = timers.mock.calls.length - error;
    timers.mockRestore();
    const result = { errorTimers: error, infoTimers: info, errorKept: true };
    expect(result).toEqual({ errorTimers: 0, infoTimers: 1, errorKept: true });
  });

  it("keeps both the saved type map and the warnings, with the undo", () => {
    const same = (n: NoteInput | null) =>
      n === null ? null : { title: n.title, detail: n.detail, kind: n.kind, undo: n.action?.label ?? null };
    const applied = { preset: "lj", fileName: "run.data" };
    const result = {
      none: loadNote(undefined, [], () => {}),
      warned: same(loadNote(undefined, ["a"], () => {})),
      mapOnly: same(loadNote(applied, [], () => {})),
      both: same(loadNote(applied, ["no neighbor"], () => {})),
    };
    expect(result).toEqual({
      none: null,
      warned: { title: "Loaded with a note", detail: ["a"], kind: "warning", undo: null },
      mapOnly: { title: 'Used the saved type map "lj"', detail: "For run.data.", undo: "Undo" },
      both: {
        title: "Loaded with 2 notes",
        detail: ['Used the saved type map "lj" for run.data.', "no neighbor"],
        kind: "warning",
        undo: "Undo",
      },
    });
  });
});
