// A large structure seen in perspective from inside: the camera zoomed in until it sits among the atoms, so thousands of them
// are behind it. Their impostors are culled in the vertex shader (view/render/impostor.ts); before 0.2.1 each one behind the
// eye covered the whole screen, and a frame took seconds of GPU time until Chrome reset the context. The spec times the
// frames the page draws there and checks the context stays. Desktop only (1280 x 800 at
// twice the pixel density); the specs run on the desktop machine.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page } from "@playwright/test";
import { pageUrl } from "./run-state";
import { srtio3Extxyz } from "./support/srtio3";
import { test as base } from "./support/test";
import { type TestWindow } from "./support/viewer-hooks";

const SEED = 5;
const CELLS = 20; // 20^3 cells of five atoms: 40,000 atoms, 78 Å a side
const ATOMS = 5 * CELLS ** 3;
const HEADER_LINES = 2;
const FILE = "close-perspective.xyz";
const WHEEL_TICKS = 80; // enough to put the camera among the atoms
const WHEEL_DELTA = -400;
const FRAMES_TIMED = 8;
// A frame inside the structure. On the desktop's GPU, culled, it takes the screen's 17 ms; uncut (0.2.0) it took 107 ms,
// and seconds on a laptop's GPU.
const MAX_FRAME_MS = 50;
const LOAD_MS = 120_000;

function urlOf(): string {
  return new URL(`close-perspective/${FILE}`, pageUrl("site-drop")).href;
}

const test = base.extend<{ page: Page }>({
  page: async ({ page }, use, testInfo) => {
    const folder = path.join(testInfo.project.outputDir, "close-perspective");
    mkdirSync(folder, { recursive: true });
    const file = path.join(folder, `worker-${testInfo.parallelIndex}-${FILE}`);
    const firstFrame = srtio3Extxyz(SEED, CELLS)
      .split("\n")
      .slice(0, ATOMS + HEADER_LINES)
      .join("\n");
    writeFileSync(file, `${firstFrame}\n`, "utf8");
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => {
      (window as TestWindow).__gemmyTest = true;
      window.addEventListener(
        "webglcontextlost",
        () => document.documentElement.setAttribute("data-context-lost", ""),
        true,
      );
    });
    await page.route(urlOf(), (route) => route.fulfill({ path: file, contentType: "text/plain" }));
    await page.goto(pageUrl("site-drop"));
    await expect(page.locator("html")).toHaveAttribute("data-mode", "wide");
    await expect(page.locator("body")).not.toHaveClass(/booting/);
    await use(page);
    expect(errors, "page errors").toEqual([]);
  },
});
// Twice the pixels on a side, as on a laptop screen, where the bug was found.
test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, colorScheme: "light" });

test("a frame from inside a large structure in perspective stays fast @timing", async ({ page }) => {
  test.setTimeout(LOAD_MS * 2);
  await page.evaluate(
    async ({ url, name }) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([await (await fetch(url)).arrayBuffer()], name, { type: "text/plain" }));
      window.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
    },
    { url: urlOf(), name: FILE },
  );
  const lens = page.locator('#lens-group [data-lens="24"]');
  await expect(lens).toBeVisible({ timeout: LOAD_MS });
  await lens.click();
  const stage = await page.locator("#stage").boundingBox();
  if (stage === null) throw new Error("no stage");
  await page.mouse.move(stage.x + stage.width / 2, stage.y + stage.height / 2);
  for (let tick = 0; tick < WHEEL_TICKS; tick++) await page.mouse.wheel(0, WHEEL_DELTA);

  const frames = await page.evaluate(async (count) => {
    const quality = (window as TestWindow).__gemmyQuality;
    if (quality === undefined) throw new Error("the quality hook is not on the page");
    await quality.nextFrame(); // the zoom's last frame
    const times: number[] = [];
    for (let i = 0; i < count; i++) {
      const start = performance.now();
      await quality.nextFrame();
      times.push(performance.now() - start);
    }
    return times;
  }, FRAMES_TIMED);
  const median = [...frames].sort((a, b) => a - b)[frames.length >> 1];
  expect(median, `frame times ${frames.map((ms) => ms.toFixed(1)).join(", ")} ms`).toBeLessThan(MAX_FRAME_MS);
  await expect(page.locator("html")).not.toHaveAttribute("data-context-lost", "");
});
