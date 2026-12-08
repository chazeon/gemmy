// A click completes a double-click after another close in time and place (src/app/stage/click.ts).
import { describe, expect, it } from "vitest";
import { clickAfter } from "@/app/stage/click";

describe("double-clicks", () => {
  const click = (at: number, x = 0, y = 0) => ({ at, x, y });

  it("completes on a second click within 350 ms and 10 px, and a third click starts a new pair", () => {
    const first = clickAfter(null, click(1000));
    expect(first.double).toBe(false);
    const second = clickAfter(first.last, click(1200, 4, 3));
    expect(second.double).toBe(true);
    expect(second.last).toBeNull();
    const third = clickAfter(second.last, click(1300));
    expect(third.double).toBe(false);
    expect(clickAfter(third.last, click(1400)).double).toBe(true);
  });

  it("does not complete when the second click is late or far", () => {
    const first = clickAfter(null, click(1000));
    expect(clickAfter(first.last, click(1351)).double, "late").toBe(false);
    expect(clickAfter(first.last, click(1100, 11, 0)).double, "far").toBe(false);
  });
});
