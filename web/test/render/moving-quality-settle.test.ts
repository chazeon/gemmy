// The moving quality's release rule as the browser suite read it (web/e2e/moving-quality.spec.ts, audit wave 2): a scrub's
// release, a held fly key's release, a trackball drag's release, and playing with a slow structure. The stage drives
// MovingQuality (web/src/view/render/moving-quality.ts) from its input: press and release around the slider and the trackball
// drag (app/stage/stage.ts, app/react/player-bar.tsx), moved() on each held fly frame (view/render/loop.ts), and drawn() for each frame.
// The same values as the browser tests: a 1 s drag over 60 paced moves, a 400 ms held W, and the 150 ms settle.
import { describe, expect, it } from "vitest";
import { MovingQuality, type Quality } from "@/view/render/moving-quality";
import { drawFrame } from "../support/draw-frame";

// The settle window (QUALITY_TUNING.settleMs): the view is moving until this long after its last move or release.
const SETTLE_MS = 150;
// The drag's clock as the browser test paced it: 60 moves over 1000 ms.
const DRAG_STEPS = 60;
const DRAG_MS = 1000;
// A full frame every 60 ms, six of them: five slow full intervals, so the structure is known slow (the browser test's
// `openSlow` marked it with the test hook; here the real rule learns it from full frames).
function knownSlow(quality: MovingQuality): void {
  for (let k = 0; k < 6; k++) drawFrame(quality, 60 * k, "full");
}

describe("moving quality: releases and playing, as the browser suite checks them", () => {
  it("a scrub's release draws moving for 150 ms, then full", () => {
    const quality = new MovingQuality();
    knownSlow(quality);
    const start = 1000;
    quality.press(start);
    let lastMove = start;
    const levels: Quality[] = [];
    for (let step = 1; step <= DRAG_STEPS; step++) {
      lastMove = start + (step * DRAG_MS) / DRAG_STEPS;
      quality.moved(lastMove);
      levels.push(quality.level(lastMove));
    }
    expect(
      levels.every((level) => level === "moving"),
      "every move of the drag draws moving",
    ).toBe(true);
    quality.release(lastMove);
    expect(quality.level(lastMove + SETTLE_MS - 1)).toBe("moving");
    expect(quality.level(lastMove + SETTLE_MS)).toBe("full");
  });

  it("a trackball drag's release draws moving for 150 ms, then full", () => {
    const quality = new MovingQuality();
    knownSlow(quality);
    const start = 1000;
    quality.press(start);
    let lastMove = start;
    for (let step = 1; step <= DRAG_STEPS; step++) {
      lastMove = start + (step * DRAG_MS) / DRAG_STEPS;
      quality.moved(lastMove);
      expect(quality.level(lastMove)).toBe("moving");
    }
    quality.release(lastMove);
    expect(quality.level(lastMove + SETTLE_MS - 1)).toBe("moving");
    expect(quality.level(lastMove + SETTLE_MS)).toBe("full");
  });

  it("a held fly key draws moving, and its release returns to full 150 ms after the last held frame", () => {
    const quality = new MovingQuality();
    knownSlow(quality);
    // W is held from 1000 to 1400 ms: the loop calls moved() on each frame it flies (view/render/loop.ts).
    let lastFly = 0;
    for (let now = 1000; now <= 1400; now += 20) {
      quality.moved(now);
      expect(quality.level(now)).toBe("moving");
      lastFly = now;
    }
    expect(quality.level(lastFly + SETTLE_MS - 1)).toBe("moving");
    expect(quality.level(lastFly + SETTLE_MS)).toBe("full");
  });

  it("playing a slow structure draws full throughout", () => {
    const quality = new MovingQuality();
    knownSlow(quality);
    // The head plays at 16 ms a frame for 1.5 s: no move or press reaches the quality, so every frame is full.
    const levels: Quality[] = [];
    for (let now = 1000; now <= 2500; now += 16) {
      const level = quality.level(now);
      drawFrame(quality, now, level);
      levels.push(level);
    }
    expect(levels.length).toBeGreaterThan(0);
    expect(new Set(levels)).toEqual(new Set(["full"]));
  });
});
