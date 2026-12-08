// The moving quality (web/src/view/render/moving-quality.ts): the stage's drawing level while the view moves, one test per rule of
// docs/ui.md, Player bar, "Scrubbing a large structure". Each test runs a scripted sequence of calls on a MovingQuality and
// checks the levels it records.
import { describe, expect, it } from "vitest";
import { MovingQuality, type Quality } from "@/view/render/moving-quality";
import { drawFrame } from "../support/draw-frame";

type Step =
  | { op: "structure"; key: string }
  | { op: "press" | "release" | "moved" | "level" | "frame"; now: number }
  | { op: "draw"; now: number; level: Quality }
  | { op: "held" }
  | { op: "settles" };

// Runs the steps in order. "level" records level(now); "frame" records level(now) and draws that level; "held" records held();
// "settles" records settlesAt(); "draw" draws the given level without asking. Returns the recorded values, in order.
function script(...steps: Step[]): (Quality | number | boolean | null)[] {
  const quality = new MovingQuality();
  const recorded: (Quality | number | boolean | null)[] = [];
  for (const step of steps) {
    switch (step.op) {
      case "structure":
        quality.structure(step.key);
        break;
      case "press":
        quality.press(step.now);
        break;
      case "release":
        quality.release(step.now);
        break;
      case "moved":
        quality.moved(step.now);
        break;
      case "level":
        recorded.push(quality.level(step.now));
        break;
      case "frame": {
        const level = quality.level(step.now);
        drawFrame(quality, step.now, level);
        recorded.push(level);
        break;
      }
      case "draw":
        drawFrame(quality, step.now, step.level);
        break;
      case "held":
        recorded.push(quality.held());
        break;
      case "settles":
        recorded.push(quality.settlesAt());
        break;
    }
  }
  return recorded;
}

const press = (now: number): Step => ({ op: "press", now });
const release = (now: number): Step => ({ op: "release", now });
const moved = (now: number): Step => ({ op: "moved", now });
const level = (now: number): Step => ({ op: "level", now });
const frame = (now: number): Step => ({ op: "frame", now });
const held = (): Step => ({ op: "held" });
const draw = (now: number, levelName: Quality): Step => ({ op: "draw", now, level: levelName });
const structure = (key: string): Step => ({ op: "structure", key });
const frames = (...times: number[]): Step[] => times.map((t) => frame(t));

// Six full frames 60 ms apart: five slow full intervals, so the structure is known slow.
function knownSlow(start = 0): Step[] {
  return Array.from({ length: 6 }, (_, k) => draw(start + 60 * k, "full"));
}

describe("moving quality", () => {
  it("an unknown structure draws full until five slow full intervals are known", () => {
    // Four full intervals at frame 240 are not enough; the fifth (frame 300) makes the structure known slow, so the frames from
    // 360 on are moving, and five slow moving intervals after step it down.
    expect(
      script(
        press(0),
        ...frames(0, 60, 120, 180, 240, 300),
        ...frames(360, 420, 480, 540, 600, 660),
        frame(720),
        frame(780),
      ),
    ).toEqual([...Array(6).fill("full"), ...Array(6).fill("moving"), "moving-low", "moving-low"]);
  });

  it("press makes the view moving while held", () => {
    expect(script(...knownSlow(), press(400), level(400), level(1000))).toEqual(["moving", "moving"]);
  });

  it("release keeps the view moving for 150 ms, then full", () => {
    expect(script(...knownSlow(), press(400), release(500), level(500), level(649), level(650))).toEqual([
      "moving",
      "moving",
      "full",
    ]);
  });

  it("a seek keeps the view moving for 150 ms", () => {
    expect(script(...knownSlow(), moved(400), level(400), level(549), level(550))).toEqual([
      "moving",
      "moving",
      "full",
    ]);
  });

  it("a fast interval restarts the run of slow ones", () => {
    // Four slow intervals, a fast one, then four more: never five in a row, so the view stays at moving.
    expect(script(...knownSlow(), press(300), ...frames(300, 360, 420, 480, 540, 560, 620, 680, 740, 800))).toEqual(
      Array(10).fill("moving"),
    );
  });

  it("the same structure starts its next scrub at moving-low, and another does not", () => {
    const steps: Step[] = [structure("a"), ...knownSlow(), press(400), ...frames(400, 460, 520, 580, 640, 700)];
    steps.push(release(700), level(1000));
    steps.push(structure("b"), ...knownSlow(1100), press(1500), level(1500), release(1500), level(1800));
    steps.push(structure("a"), press(1900), level(1900));
    expect(script(...steps)).toEqual([...Array(6).fill("moving"), "full", "moving", "full", "moving-low"]);
  });

  it("full frames that draw fast never move", () => {
    // Six full frames 10 ms apart are five fast intervals: the median is under 16 ms, so the structure stays full.
    const steps: Step[] = [0, 10, 20, 30, 40, 50].map((t) => draw(t, "full"));
    steps.push(press(60), ...frames(60, 70, 80), moved(90), ...frames(100, 110, 120));
    expect(script(...steps)).toEqual(Array(6).fill("full"));
  });

  it("playing does not trigger the moving quality", () => {
    expect(script(...frames(0, 16, 32, 48), level(1000))).toEqual(Array(5).fill("full"));
  });

  it("settles at is the end of the settle window while moving, and null at full", () => {
    const steps: Step[] = [{ op: "settles" }, press(100), { op: "settles" }, release(300), { op: "settles" }];
    steps.push(level(460), { op: "settles" });
    expect(script(...steps)).toEqual([null, 250, 450, "full", null]);
  });

  it("held is true from press until release, and not by a move", () => {
    expect(script(held(), press(100), held(), release(200), held(), moved(300), held())).toEqual([
      false,
      true,
      false,
      false,
    ]);
  });
});

const FRAME_60HZ = 1000 / 60;
const FRAME_120HZ = 1000 / 120;

// At 60 Hz: a full frame every third tick, so 50 ms apart. Six full frames make five slow intervals, so the structure is
// known slow. Returns the time of the last full frame.
function slowAt60Hz(quality: MovingQuality): number {
  // Idle frames first, so the screen's pace is measured at 60 Hz; then full frames that each take 50 ms, so every animation
  // frame draws and comes 50 ms after the one before.
  let now = 0;
  for (let k = 0; k < 10; k++) {
    now += FRAME_60HZ;
    quality.tick(now);
  }
  for (let k = 0; k < 6; k++) {
    now += 50;
    drawFrame(quality, now, "full");
  }
  return now;
}

describe("moving quality: the screen's pace", () => {
  it.each([
    ["60 Hz", FRAME_60HZ],
    ["120 Hz", FRAME_120HZ],
  ])("at %s, a structure whose full frames keep the screen's pace stays full while moving", (_name, frameMs) => {
    // One tick and one full frame per screen frame: intervals at the pace, far under 16 ms at 120 Hz and 25 ms at 60 Hz.
    const quality = new MovingQuality();
    let now = 0;
    for (let k = 0; k < 40; k++) {
      now = k * frameMs;
      quality.tick(now);
      quality.drawn(now, "full");
    }
    quality.press(now);
    const levels: Quality[] = [];
    for (let k = 0; k < 30; k++) {
      now += frameMs;
      quality.tick(now);
      const level = quality.level(now);
      quality.drawn(now, level);
      levels.push(level);
    }
    expect(levels).toEqual(Array(30).fill("full"));
  });

  it("at 60 Hz, full frames that take 50 ms each make a structure slow, and moving quality applies", () => {
    const quality = new MovingQuality();
    const last = slowAt60Hz(quality);
    quality.press(last);
    expect(quality.level(last)).toBe("moving");
  });

  it("at 60 Hz, later full frames at the screen's pace make it full again", () => {
    const quality = new MovingQuality();
    let now = slowAt60Hz(quality);
    for (let k = 0; k < 6; k++) {
      now += FRAME_60HZ;
      quality.tick(now);
      quality.drawn(now, "full");
    }
    quality.press(now);
    expect(quality.level(now)).toBe("full");
  });

  it("full frames with idle frames between them are not measured: the page draws only when something changed", () => {
    // A small structure loading or playing slowly: a full frame every third animation frame at 60 Hz. The gaps are the
    // changes, not the drawing, so the structure stays full while moving.
    const quality = new MovingQuality();
    let now = 0;
    for (let k = 1; k <= 30; k++) {
      now = k * FRAME_60HZ;
      quality.tick(now);
      if (k % 3 === 0) quality.drawn(now, "full");
    }
    quality.press(now);
    expect(quality.level(now)).toBe("full");
  });

  it("a structure that stops being slow forgets its step-down", () => {
    // No ticks here: the pace is the 60 Hz default. Known slow from six full frames 60 ms apart.
    const quality = new MovingQuality();
    for (let k = 0; k < 6; k++) drawFrame(quality, 60 * k, "full");
    // A scrub from 360 steps down: five slow moving intervals, so the frame at 720 is moving-low.
    const scrub: Quality[] = [];
    quality.press(360);
    for (let t = 360; t <= 720; t += 60) {
      const level = quality.level(t);
      drawFrame(quality, t, level);
      scrub.push(level);
    }
    expect(scrub).toEqual([...Array(6).fill("moving"), "moving-low"]);
    // Released; full again 150 ms later. Then six full frames at the 60 Hz pace: the structure is no longer slow.
    quality.release(720);
    expect(quality.level(870)).toBe("full");
    let now = 870;
    for (let k = 0; k < 6; k++) {
      drawFrame(quality, now, "full");
      now += FRAME_60HZ;
    }
    // Six full frames 60 ms apart again: slow once more, and its next scrub starts at moving, not moving-low.
    now = now - FRAME_60HZ + 60;
    for (let k = 0; k < 6; k++) {
      drawFrame(quality, now, "full");
      now += 60;
    }
    quality.press(now);
    expect(quality.level(now)).toBe("moving");
  });
});
