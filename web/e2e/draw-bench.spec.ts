// What a drawn frame costs the page's main thread and the GPU link (phase-4 contract R48), on a large trajectory: the page plays
// one, and the spec reads the main thread's task time (Chrome's Performance metrics, over the CDP) and the bytes the page sends to
// the GPU (the WebGL calls that carry data, counted by an init script), per frame the page draws (window.__gemmyFrames). It uses
// only the hooks every version of the page has, so the same file measures an older tree for a comparison (the contract's table).
// It runs on demand, not in the suite: GEMMY_BENCH=<atoms> picks the structure (cells per side, five atoms in a cell), and the
// result is printed as one line. Desktop only: never on the Mac.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type CDPSession, expect, type Page } from "@playwright/test";
import { pageUrl } from "./run-state";
import { FRAMES, srtio3Extxyz } from "./support/srtio3";
import { test as base } from "./support/test";
import { type TestWindow } from "./support/viewer-hooks";

const ATOMS = Number(process.env.GEMMY_BENCH ?? 0);
const ATOMS_PER_CELL = 5;
const SEED = 1;
const SPEED = 0.25; // the head plays 7.5 frames a second: each page tick draws a share between two frames
const MEASURE_MS = 2500;
const WARM_MS = 1500;
const LIMIT_MS = 300_000;
const FILE = "bench.xyz";

// Installed before the page loads: window.__gpuBytes counts the bytes the page's WebGL calls carry to the GPU.
const BYTE_COUNTERS = `(() => {
  window.__gpuBytes = 0;
  window.__gpuBy = {};
  const proto = WebGL2RenderingContext.prototype;
  const size = (view) => (view && view.byteLength) || 0;
  const wrap = (name, bytesOf) => {
    const original = proto[name];
    proto[name] = function (...args) {
      const bytes = bytesOf(args);
      window.__gpuBytes += bytes;
      window.__gpuBy[name] = (window.__gpuBy[name] || 0) + bytes;
      return original.apply(this, args);
    };
  };
  wrap("bufferData", (a) => (typeof a[1] === "number" ? 0 : size(a[1])));
  wrap("bufferSubData", (a) => (a.length >= 5 ? a[4] * a[2].BYTES_PER_ELEMENT : size(a[2])));
  wrap("texImage2D", (a) => size(a[a.length - 1]));
  wrap("texSubImage2D", (a) => size(a[a.length - 1]));
})();`;

const test = base.extend<{ page: Page }>({
  page: async ({ page }, use, testInfo) => {
    const cells = Math.round((ATOMS / ATOMS_PER_CELL) ** (1 / 3));
    const folder = path.join(testInfo.project.outputDir, "draw-bench");
    mkdirSync(folder, { recursive: true });
    const file = path.join(folder, `bench-${cells}.xyz`);
    writeFileSync(file, srtio3Extxyz(SEED, cells), "utf8");
    await page.addInitScript(() => {
      (window as TestWindow).__gemmyTest = true;
    });
    await page.addInitScript(BYTE_COUNTERS);
    await page.route(urlOf(), (route) => route.fulfill({ path: file, contentType: "text/plain" }));
    await page.goto(pageUrl("site-drop"));
    await expect(page.locator("body")).not.toHaveClass(/booting/);
    await use(page);
  },
});
test.use({ viewport: { width: 1280, height: 800 }, colorScheme: "light" });

function urlOf(): string {
  return new URL(`draw-bench/${FILE}`, pageUrl("site-drop")).href;
}

async function taskSeconds(session: CDPSession) {
  const { metrics } = await session.send("Performance.getMetrics");
  const get = (name: string) => metrics.find((metric) => metric.name === name)?.value ?? 0;
  return { task: get("TaskDuration"), script: get("ScriptDuration") };
}

test.skip(ATOMS === 0, "GEMMY_BENCH names the atom count");

test(`a drawn frame at ${ATOMS} atoms`, async ({ page }) => {
  test.setTimeout(LIMIT_MS);
  await page.evaluate(
    async ({ url, name }) => {
      const transfer = new DataTransfer();
      const bytes = await (await fetch(url)).arrayBuffer();
      transfer.items.add(new File([bytes], name, { type: "application/octet-stream" }));
      window.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
    },
    { url: urlOf(), name: FILE },
  );
  await expect
    .poll(() => page.evaluate(() => (window as TestWindow).__gemmyPlaybackState?.().loadedFrames), {
      timeout: LIMIT_MS,
    })
    .toBe(FRAMES);
  await expect
    .poll(() => page.evaluate(() => (window as TestWindow).__gemmyMotion?.runSettled?.() ?? true), {
      timeout: LIMIT_MS,
    })
    .toBe(true);
  await page.evaluate((speed) => {
    const playback = (window as TestWindow).__gemmyPlayback;
    playback?.setSpeed(speed);
    playback?.seek(0);
    playback?.play();
  }, SPEED);
  // GEMMY_BENCH_CLEAR=1 clears the selection the page opens with, whose card is sampled from the frame's document each frame.
  if (process.env.GEMMY_BENCH_CLEAR === "1") await page.keyboard.press("Escape");
  await page.waitForTimeout(WARM_MS);

  const session = await page.context().newCDPSession(page);
  await session.send("Performance.enable");
  const reads = () =>
    page.evaluate(() => ({
      frames: (window as TestWindow).__gemmyFrames?.() ?? 0,
      bytes: (window as unknown as { __gpuBytes: number }).__gpuBytes,
      drawMs: (window as unknown as { __drawMs?: number }).__drawMs ?? 0,
      renderMs: (window as unknown as { __renderMs?: number }).__renderMs ?? 0,
      by: { ...(window as unknown as { __gpuBy: Record<string, number> }).__gpuBy },
    }));
  const before = { ...(await taskSeconds(session)), ...(await reads()) };
  await page.waitForTimeout(MEASURE_MS);
  const after = { ...(await taskSeconds(session)), ...(await reads()) };

  const frames = after.frames - before.frames;
  expect(frames, "frames drawn while measuring").toBeGreaterThan(0);
  const line = {
    atoms: ATOMS,
    frames,
    taskMsPerFrame: (1000 * (after.task - before.task)) / frames,
    scriptMsPerFrame: (1000 * (after.script - before.script)) / frames,
    drawMsPerFrame: (after.drawMs - before.drawMs) / frames,
    renderMsPerFrame: (after.renderMs - before.renderMs) / frames,
    uploadBytesPerFrame: Math.round((after.bytes - before.bytes) / frames),
    uploadBytesPerFrameBy: Object.fromEntries(
      Object.keys(after.by).map((name) => [name, Math.round((after.by[name] - (before.by[name] ?? 0)) / frames)]),
    ),
  };
  console.log(`DRAWBENCH ${JSON.stringify(line)}`);
});
