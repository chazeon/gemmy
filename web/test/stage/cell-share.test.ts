// The Copy link's clipboard write and the note it leaves (src/app/stage/copy-link-note.ts writeLink, which share.ts copyLink calls):
// a refused clipboard shows the warning, and the warning stays on the message line with the clock running on (no timer of
// its own). A write the browser takes shows the copied note for five seconds, then fades. Time is fake.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeLink } from "@/app/stage/copy-link-note";
import { clearNote, line, standing } from "@/view/page/message";

const LINK = "https://example.test/scene#view=abc";
const SAID = { title: "Copied the link", detail: "This scene, at this view." };

// The clipboard is stubbed: a write either succeeds or is refused, as the browser does without permission.
function clipboard(outcome: "refused" | "taken"): void {
  const writeText = () => (outcome === "refused" ? Promise.reject(new Error("refused")) : Promise.resolve());
  vi.stubGlobal("navigator", { clipboard: { writeText } });
}

// The write's handler runs on a microtask after the call.
async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) await Promise.resolve();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  clearNote();
  standing.value = {};
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Copy link's clipboard note", () => {
  it("shows the warning when the browser refuses the clipboard", async () => {
    clipboard("refused");
    writeLink(LINK, SAID);
    await settle();
    expect({ title: line.value?.title, kind: line.value?.kind }).toEqual({
      title: "Could not copy the link",
      kind: "warning",
    });
  });

  it("keeps the warning on the message line past five seconds", async () => {
    clipboard("refused");
    writeLink(LINK, SAID);
    await settle();
    vi.advanceTimersByTime(6000);
    expect(line.value?.title).toBe("Could not copy the link");
    vi.advanceTimersByTime(60_000);
    expect(line.value?.title).toBe("Could not copy the link");
  });

  it("shows the copied note, and clears it after its five seconds", async () => {
    clipboard("taken");
    writeLink(LINK, SAID);
    await settle();
    expect(line.value?.title).toBe("Copied the link");
    vi.advanceTimersByTime(4000);
    expect(line.value?.title).toBe("Copied the link");
    vi.advanceTimersByTime(1000 + 400);
    expect(line.value).toBeNull();
  });
});
