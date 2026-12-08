// The tab runtime's shows (web/src/app/tab/tab-runtime.ts): closing the tab makes its shows stale, and only the latest show presents.
// The read's own tests are in tab-read.test.ts, and an edit's in tab-edit.test.ts.
import { describe, expect, it } from "vitest";
import { TabRuntime } from "@/app/tab/tab-runtime";
import { noRead } from "../support/no-read";

const HOME = { kind: "home" } as const;

describe("tab runtime shows", () => {
  it("two shows back to back present the last", () => {
    const runtime = new TabRuntime(HOME, noRead);
    const first = runtime.startShow();
    const second = runtime.startShow();
    expect([first.isCurrent(), second.isCurrent()]).toEqual([false, true]);
    const third = runtime.startShow();
    expect([first.isCurrent(), second.isCurrent(), third.isCurrent()]).toEqual([false, false, true]);
  });

  it("a closed tab's show presents nothing", () => {
    const runtime = new TabRuntime(HOME, noRead);
    const show = runtime.startShow();
    runtime.close();
    expect(show.isCurrent()).toBe(false);
  });
});
