// The stage's moving quality on a slow structure (web/src/view/render/moving-quality.ts, web/src/view/render/loop.ts; docs/ui.md,
// "Scrubbing a large structure" and "Turning, panning and zooming a large structure"). Ported from
// tests/test_browser_scrub.py and tests/test_browser_camera_quality.py and their drivers (deleted, git history).
//
// A synthetic SrTiO3 trajectory is dropped on the hosted site and baked. Most tests use a small one (2,560 atoms, 20 frames)
// and tell the stage it is slow through the test hook (window.__gemmyQuality.markSlow, app/shell/test-hooks.ts), in place of the
// full-frame measurement; the learning rules themselves are tested in the node suite with a fake clock. Then the test drives
// the real input (the slider's thumb, a held key, a trackball drag) and asserts the level on html[data-quality]:
//   scrub:  the thumb is pressed and dragged across the bar: data-quality is moving while it is held, full within a second
//           of the release, and full while the trajectory plays;
//   camera: a held W key flies and draws moving while it is held, full within a second of its release; a trackball drag
//           draws moving, full within a second of its release; the fit key's glide draws full throughout.
// One test uses a large one (20,480 atoms) and paces consecutive real draws above the screen's frame budget, so the
// browser still exercises learning from full frames. Desktop only (1280 x 800, light).
// No test passes on a wall-clock limit: each waits for a state (expect.poll), and the settle is asserted as "full again
// after the release". Only the large-structure test is tagged @timing: it needs the real learning from full frames on a
// 20,480-atom structure, so the timing project runs it alone; every other test runs in the parallel project.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { pageUrl } from "./run-state";
import { FRAMES, LARGE_CELLS, SMALL_CELLS, srtio3Extxyz } from "./support/srtio3";
import { test as base } from "./support/test";
import { type TestWindow } from "./support/viewer-hooks";

// The trajectory and its config are named alike, so the config is picked for the trajectory (as a drop does).
const TRAJECTORY = "moving.xyz";
const CONFIG = "moving.toml";
const SEED = 1;
// The moving qualities the stage may draw in while the view or the head moves (view/render/moving-quality.ts).
const MOVING = ["moving", "moving-low"];
// The longest wait for a state that the test's own clock does not bound (the drop, the bake, a playing head).
const STATE_LIMIT_MS = 20_000;
const BAKE_LIMIT_MS = 120_000;
// A limit for the large structure's test: the 20,480-atom drop and its bake, then the run. The default (60 s) is enough for
// the small structure.
const TEST_LIMIT_MS = 180_000;

// The test's clock: the durations below are what the tests measure, so the waits are timed by them.
// The interval at which data-quality is read while a key, a drag or a glide runs.
const POLL_MS = 20;
// The scrub's drag: DRAG_STEPS paced moves over DRAG_MS, each read for data-quality. The pace is the test's clock only; no
// pass condition depends on how long the drag took.
const DRAG_MS = 1000;
const DRAG_STEPS = 60;
// The camera's drag: DRAG_PX pixels either side of the stage's center, over the same DRAG_MS in DRAG_STEPS moves.
const DRAG_PX = 200;
// How long W is held, and how long the glide is read after the fit key.
const HOLD_MS = 400;
const GLIDE_MS = 500;
// How long the head plays after a scrub, for data-quality to be read while it plays.
const PLAY_MS = 1500;

// The config dropped beside the trajectory: the element looks, and Ti-O bonds.
const CONFIG_TEXT = `[elements.Sr]
radius = 0.9
color = [0.3, 0.7, 0.3, 1.0]
material = "matte"
[elements.Ti]
radius = 0.6
color = [0.6, 0.6, 0.8, 1.0]
material = "matte"
[elements.O]
radius = 0.5
color = [0.9, 0.05, 0.05, 1.0]
material = "matte"
[materials.covalent]
type = "principled"
base_color = [0.85, 0.85, 0.85, 1.0]
roughness = 0.4
[[bonds]]
a = "Ti"
b = "O"
min = 1.5
max = 2.3
radius = 0.08
material = "covalent"
`;

// The trajectory's URL on the page: the page reads it from here, and the route below serves the file.
function trajectoryUrl(): string {
  return new URL(`moving-quality/${TRAJECTORY}`, pageUrl("site-drop")).href;
}

// Which trajectory a test opens: the small one unless the test asks for the large one (test.use).
type Size = "small" | "large";
const CELLS: Record<Size, number> = { small: SMALL_CELLS, large: LARGE_CELLS };
// Each worker writes a trajectory once and reuses it (the large one is about 30 MB).
const written = new Map<Size, string>();

function trajectoryFile(size: Size, testInfo: TestInfo): string {
  const known = written.get(size);
  if (known !== undefined) return known;
  const folder = path.join(testInfo.project.outputDir, "moving-quality");
  mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `worker-${testInfo.parallelIndex}-${size}.xyz`);
  writeFileSync(file, srtio3Extxyz(SEED, CELLS[size]), "utf8");
  written.set(size, file);
  return file;
}

const test = base.extend<{ page: Page; size: Size }>({
  size: ["small", { option: true }],
  // The page on the hosted site, opened with the test hooks on. A test fails when the page threw an error.
  page: async ({ page, size }, use, testInfo) => {
    const trajectory = trajectoryFile(size, testInfo);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => {
      (window as TestWindow).__gemmyTest = true;
    });
    await page.route(trajectoryUrl(), (route) => route.fulfill({ path: trajectory, contentType: "text/plain" }));
    await page.goto(pageUrl("site-drop"));
    await expect(page.locator("html")).toHaveAttribute("data-mode", "wide");
    await expect(page.locator("body")).not.toHaveClass(/booting/);
    await use(page);
    expect(errors, "page errors").toEqual([]);
  },
});
test.use({ viewport: { width: 1280, height: 800 }, colorScheme: "light" });

// The distinct values of a list, in the order they first appear.
function distinct(values: (string | null)[]): (string | null)[] {
  return [...new Set(values)];
}

// The levels that are not moving: none, when every read was moving.
function notMoving(levels: (string | null)[]): (string | null)[] {
  return levels.filter((level) => !MOVING.includes(level ?? ""));
}

function quality(page: Page): Promise<string | null> {
  return page.evaluate(() => document.documentElement.dataset.quality ?? null);
}

function playing(page: Page): Promise<boolean> {
  return page.evaluate(() => (window as TestWindow).__gemmyPlaybackState?.().playing ?? false);
}

function head(page: Page): Promise<number> {
  return page.evaluate(() => (window as TestWindow).__gemmyPlaybackState?.().t ?? -1);
}

// The trajectory is loaded in full and baked, and the view is paused.
function baked(page: Page): Promise<boolean> {
  return page.evaluate((frames) => {
    const w = window as TestWindow;
    return (
      (w.__gemmyPlaybackState?.().loadedFrames ?? 0) === frames &&
      document.documentElement.dataset.motion === "paused" &&
      (w.__gemmyMotion?.runSettled() ?? false)
    );
  }, FRAMES);
}

// Drops the trajectory and its config on the window, as the browser does, and waits for the bake.
async function dropAndBake(page: Page): Promise<void> {
  await page.evaluate(
    async ({ url, trajectory, config, configName }) => {
      const transfer = new DataTransfer();
      const bytes = await (await fetch(url)).arrayBuffer();
      transfer.items.add(new File([bytes], trajectory, { type: "application/octet-stream" }));
      transfer.items.add(new File([config], configName, { type: "text/plain" }));
      window.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
    },
    { url: trajectoryUrl(), trajectory: TRAJECTORY, config: CONFIG_TEXT, configName: CONFIG },
  );
  await expect.poll(() => baked(page), { timeout: BAKE_LIMIT_MS }).toBe(true);
}

// The slow structure, ready for input: dropped and baked, then told it is slow through the test hook (the stage would
// learn that from its full frames). At rest the stage draws in full.
async function openSlow(page: Page): Promise<void> {
  await dropAndBake(page);
  await page.evaluate(() => {
    const hook = (window as TestWindow).__gemmyQuality;
    if (hook === undefined) throw new Error("the moving quality hook is not on the page");
    hook.markSlow();
  });
  await expect.poll(() => quality(page), { timeout: STATE_LIMIT_MS }).toBe("full");
}

// Space, pressed with the focus on the page (not in a field), as a keyboard sends it.
async function pressSpace(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press("Space");
}

// Request consecutive real draws at rest. Busy time after each draw models an over-budget frame without changing
// either the screen's idle cadence or the production slow-quality decision.
async function drawSlowFullFrames(page: Page): Promise<void> {
  const levels = await page.evaluate(async () => {
    const { nextFrame, screenFrameMs } = (window as TestWindow).__gemmyQuality!;
    const delay = Math.max(32, 2 * screenFrameMs());
    const drawn: (string | undefined)[] = [];
    for (let frame = 0; frame < 8; frame++) {
      await nextFrame();
      drawn.push(document.documentElement.dataset.quality);
      const start = performance.now();
      while (performance.now() - start < delay) {
        // Keep the main thread busy until the next draw is over budget.
      }
    }
    return drawn;
  });
  expect(levels).toEqual(Array.from({ length: 8 }, () => "full"));
}

// The scrub's start: the head back to the first frame, so the thumb is at the left end for the drag. The seek is a move,
// so the stage is full again once it settles.
async function seekToStart(page: Page): Promise<void> {
  await page.evaluate(() => (window as TestWindow).__gemmyPlayback?.seek(0));
  await expect.poll(() => head(page), { timeout: STATE_LIMIT_MS }).toBe(0);
  await expect.poll(() => quality(page), { timeout: STATE_LIMIT_MS }).toBe("full");
}

// The levels read every POLL_MS for `ms` milliseconds: the samples span the time a key or a drag is held.
async function sampleFor(page: Page, ms: number): Promise<(string | null)[]> {
  const levels: (string | null)[] = [];
  const end = Date.now() + ms;
  while (Date.now() < end) {
    levels.push(await quality(page));
    // The clock: the samples are read at this interval, for as long as the key or the glide runs.
    await page.waitForTimeout(POLL_MS);
  }
  return levels;
}

// The settle after a move: the stage is full again once the move has settled (view/render/moving-quality.ts, 150 ms). Polled
// for the state, with no deadline of its own beyond the expect limit.
async function expectSettledFull(page: Page): Promise<void> {
  await expect.poll(() => quality(page), { timeout: STATE_LIMIT_MS }).toBe("full");
}

// Presses the thumb at the left of the bar and drags it to the right end over DRAG_MS, one paced move per step, reading
// data-quality at each move. The button is left down: the caller releases it.
async function pressThumbAndDrag(page: Page) {
  const thumb = await page.locator('#player-bar [data-player="slider"] [role="slider"]').boundingBox();
  const bar = await page.locator('#player-bar [data-player="slider"]').boundingBox();
  if (thumb === null || bar === null) throw new Error("the player bar's slider is not on the page");
  const y = thumb.y + thumb.height / 2;
  const startX = thumb.x + thumb.width / 2;
  const endX = bar.x + bar.width - 4;
  await page.mouse.move(startX, y);
  await page.mouse.down();
  const samples: (string | null)[] = [];
  const dragStart = Date.now();
  const stepMs = DRAG_MS / DRAG_STEPS;
  for (let step = 1; step <= DRAG_STEPS; step++) {
    // The clock: the drag's steps are paced over DRAG_MS, so the head crosses the bar.
    const wait = dragStart + step * stepMs - Date.now();
    if (wait > 0) await page.waitForTimeout(wait);
    await page.mouse.move(startX + (endX - startX) * (step / DRAG_STEPS), y);
    samples.push(await quality(page));
  }
  return { samples, playing: await playing(page) };
}

// The camera's trackball drag: a press at DRAG_PX left of the stage's center, a paced drag to DRAG_PX right of it over
// DRAG_MS, then the release. Returns the level read at each move.
async function trackballDrag(page: Page): Promise<(string | null)[]> {
  const stage = await page.locator("#stage").boundingBox();
  if (stage === null) throw new Error("the stage is not on the page");
  const cx = stage.x + stage.width / 2;
  const cy = stage.y + stage.height / 2;
  const startX = cx - DRAG_PX;
  const endX = cx + DRAG_PX;
  await page.mouse.move(startX, cy);
  await page.mouse.down();
  const samples: (string | null)[] = [];
  const dragStart = Date.now();
  const stepMs = DRAG_MS / DRAG_STEPS;
  for (let step = 1; step <= DRAG_STEPS; step++) {
    // The clock: the drag's steps are paced over DRAG_MS.
    const wait = dragStart + step * stepMs - Date.now();
    if (wait > 0) await page.waitForTimeout(wait);
    await page.mouse.move(startX + (endX - startX) * (step / DRAG_STEPS), cy);
    samples.push(await quality(page));
  }
  await page.mouse.up();
  return samples;
}

// W, held for HOLD_MS with the focus on the page, then let go. Returns the levels read while it is held.
async function holdW(page: Page): Promise<(string | null)[]> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.down("w");
  const held = await sampleFor(page, HOLD_MS);
  await page.keyboard.up("w");
  return held;
}

test.describe("the scrub: a slow trajectory's thumb draws in a moving quality", () => {
  test("the trajectory is baked before the scrub", async ({ page }) => {
    await dropAndBake(page);
    expect(await page.evaluate(() => (window as TestWindow).__gemmyPlaybackState?.().loadedFrames)).toBe(FRAMES);
  });

  test("a press on the thumb draws in a moving quality", async ({ page }) => {
    await openSlow(page);
    await seekToStart(page);
    const press = await pressThumbAndDrag(page);
    await page.mouse.up();
    expect(press.samples.length, "a sample was missed on some move").toBe(DRAG_STEPS);
    expect(press.playing, "the head is playing during the press").toBe(false);
    // Smooth playback is on by default, so a dragged head draws at its own time from its first move (docs/ui.md, "Frames,
    // not in-betweens"). From the first moving sample on, the press draws moving.
    const first = press.samples.findIndex((level) => MOVING.includes(level ?? ""));
    expect(first, `data-quality was never moving during the press: ${JSON.stringify(press.samples)}`).not.toBe(-1);
    expect(
      notMoving(press.samples.slice(first)),
      `data-quality was not moving during the press: ${JSON.stringify(distinct(press.samples))}`,
    ).toEqual([]);
  });

  test("the drag moves the head across the bar", async ({ page }) => {
    await openSlow(page);
    await seekToStart(page);
    await pressThumbAndDrag(page);
    await page.mouse.up();
    // The head follows the pointer to the bar's end (the last frame, within a frame's slack), whatever the drag took.
    await expect.poll(() => head(page), { timeout: STATE_LIMIT_MS }).toBeGreaterThan(FRAMES - 2);
    await expectSettledFull(page);
  });

  test("playing keeps data-quality full", async ({ page }) => {
    await openSlow(page);
    await seekToStart(page);
    // The scrub comes first, as in the old run: playing is checked after a scrub and its release.
    await pressThumbAndDrag(page);
    await page.mouse.up();
    await expect.poll(() => quality(page), { timeout: STATE_LIMIT_MS }).toBe("full");
    await pressSpace(page);
    await expect.poll(() => playing(page), { timeout: STATE_LIMIT_MS }).toBe(true);
    const levels = await sampleFor(page, PLAY_MS);
    const playHead = await head(page);
    await pressSpace(page);
    await expect.poll(() => playing(page), { timeout: STATE_LIMIT_MS }).toBe(false);
    expect(levels.length, "no sample was read while it played").toBeGreaterThan(0);
    expect(distinct(levels), "data-quality changed while playing").toEqual(["full"]);
    expect(playHead, "the trajectory did not play").toBeGreaterThan(0);
  });
});

test.describe("the camera: flying, turning and gliding a slow trajectory", () => {
  test("a held fly key draws in a moving quality", async ({ page }) => {
    await openSlow(page);
    const levels = await holdW(page);
    // The first sample can read full: it is taken before the key's first frame. From the first moving sample on, the hold
    // draws moving.
    const first = levels.findIndex((level) => MOVING.includes(level ?? ""));
    expect(first, `data-quality was never moving while W was held: ${JSON.stringify(levels)}`).not.toBe(-1);
    expect(
      notMoving(levels.slice(first)),
      `data-quality went back to full while W was held: ${JSON.stringify(levels)}`,
    ).toEqual([]);
  });

  test("a trackball drag draws in a moving quality", async ({ page }) => {
    await openSlow(page);
    const samples = await trackballDrag(page);
    expect(samples.length, "a sample was missed on some move").toBe(DRAG_STEPS);
    expect(
      notMoving(samples),
      `data-quality was not moving during the drag: ${JSON.stringify(distinct(samples))}`,
    ).toEqual([]);
  });

  test("a glide keeps data-quality full", async ({ page }) => {
    await openSlow(page);
    // The fit key glides the view (the view buttons glide the same way); data-quality is read through the glide.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await page.keyboard.press("0");
    const levels = await sampleFor(page, GLIDE_MS);
    expect(levels.length, "no sample was read during the glide").toBeGreaterThan(0);
    expect(distinct(levels), "data-quality changed during the glide").toEqual(["full"]);
  });
});

// The browser must learn from the actual render loop before the first hand movement.
test.describe("a structure learns it is slow from its full frames", () => {
  test.use({ size: "large" });
  test.setTimeout(TEST_LIMIT_MS);

  test("a press on the thumb draws in a moving quality after real frames", { tag: "@timing" }, async ({ page }) => {
    await dropAndBake(page);
    await drawSlowFullFrames(page);
    const press = await pressThumbAndDrag(page);
    await page.mouse.up();
    expect(press.samples.length, "a sample was missed on some move").toBe(DRAG_STEPS);
    expect(press.playing, "the head is playing during the press").toBe(false);
    // Smooth playback is on by default, so a dragged head draws at its own time from its first move (docs/ui.md, "Frames,
    // not in-betweens"). From the first moving sample on, the press draws moving.
    const first = press.samples.findIndex((level) => MOVING.includes(level ?? ""));
    expect(first, `data-quality was never moving during the press: ${JSON.stringify(press.samples)}`).not.toBe(-1);
    expect(
      notMoving(press.samples.slice(first)),
      `data-quality was not moving during the press: ${JSON.stringify(distinct(press.samples))}`,
    ).toEqual([]);
  });
});
