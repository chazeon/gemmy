// Time the built viewer from the native file input through PageRun installation.
import { execFileSync } from "node:child_process";
import { type AddressInfo } from "node:net";
import { freemem } from "node:os";
import { resolve } from "node:path";
import { chromium, type Page } from "@playwright/test";
import { chromeLaunchOptions } from "../e2e/chrome";
import { CONTENT_TYPES, serve } from "../e2e/support/serve";
import { type TestWindow } from "../e2e/support/viewer-hooks";

interface Marks {
  start: number;
  read?: number;
  exact?: number;
  edit?: number;
  shown?: number;
  edited?: number;
  eyeHideMs?: number;
  eyeShowMs?: number;
  gap: number;
  editGap: number;
  eyeGap: number;
}

type BenchWindow = TestWindow & { bench: Marks; beginEdit: (revision: number, frame: number) => void };

function installSampler({ cores, frames }: { cores: number; frames: number }) {
  const hooks = window as BenchWindow;
  Object.defineProperty(navigator, "hardwareConcurrency", { get: () => cores });
  hooks.__gemmyTest = true;
  const marks: Marks = { start: 0, gap: 0, editGap: 0, eyeGap: 0 };
  hooks.bench = marks;
  let target: { revision: number; frame: number } | undefined;
  hooks.beginEdit = (revision, frame) => {
    target = { revision, frame };
    marks.edit = performance.now();
    hooks.__gemmyMotion!.windowEdit();
  };
  let previous = performance.now();
  let reported = previous;
  const sample = (now: number) => {
    if (marks.start !== 0) {
      const previousMarks = [marks.read, marks.exact, marks.shown, marks.edited];
      const supply = hooks.__gemmyPlaybackState?.();
      if (supply?.loadedFrames === frames) marks.read ??= now;
      if (hooks.__gemmyMotion?.runSettled()) marks.exact ??= now;
      if (target !== undefined) {
        const state = hooks.__gemmyMotion!.installedRun();
        if (state.drawnFrame === target.frame && state.drawnRevision === target.revision) marks.shown ??= now;
        if (state.revision === target.revision && state.covered === frames) marks.edited ??= now;
        if (marks.edited === undefined) marks.editGap = Math.max(marks.editGap, now - previous);
      } else marks.gap = Math.max(marks.gap, now - previous);
      if (
        now - reported >= 1000 ||
        [marks.read, marks.exact, marks.shown, marks.edited].some((mark, i) => mark !== previousMarks[i])
      ) {
        console.debug("gemmy-bench", JSON.stringify(marks));
        reported = now;
      }
    }
    previous = now;
    requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
}

function freeBytes(): number {
  if (process.platform !== "darwin") return freemem();
  const stats = execFileSync("vm_stat", { encoding: "utf8" });
  return Number(/page size of (\d+)/.exec(stats)![1]) * Number(/Pages free:\s+(\d+)/.exec(stats)![1]);
}

function rendererRss(root: number): number {
  const rows = execFileSync("ps", ["-axo", "pid=,ppid=,rss=,command="], { encoding: "utf8" })
    .trim()
    .split("\n")
    .map((row) => {
      const [pid, parent, rss] = row.trim().split(/\s+/, 3).map(Number);
      return { pid, parent, rss, renderer: row.includes("--type=renderer") };
    });
  const parents = new Map(rows.map(({ pid, parent }) => [pid, parent]));
  return rows.reduce((sum, { pid, rss, renderer }) => {
    if (!renderer) return sum;
    for (let ancestor = pid; ancestor > 1; ancestor = parents.get(ancestor) ?? 0) {
      if (ancestor === root) return sum + rss * 1024;
    }
    return sum;
  }, 0);
}

async function measure(page: Page, base: string, files: string[], cores: number, frames: number, timeout: number) {
  await page.addInitScript(installSampler, { cores, frames });
  // Use the repository's pinned Three.js so startup needs no CDN connection.
  await page.route("https://cdn.jsdelivr.net/npm/three@0.160.0/**", (route) => {
    const relative = route.request().url().split("three@0.160.0/")[1];
    return route.fulfill({ path: resolve("web/node_modules/three", relative), contentType: "text/javascript" });
  });
  await page.goto(base, { timeout: 30_000 });
  await page.waitForFunction(() => typeof (window as BenchWindow).__gemmyPlaybackState === "function");
  await page.evaluate(() => {
    document.querySelector("#scene-file")!.addEventListener(
      "change",
      () => {
        (window as BenchWindow).bench.start = performance.now();
      },
      { capture: true, once: true },
    );
  });
  const start = Date.now();
  await page.locator("#scene-file").setInputFiles(files);
  const left = () => Math.max(1, timeout - (Date.now() - start));
  await page.waitForFunction(() => (window as BenchWindow).bench.exact !== undefined, undefined, { timeout: left() });
  const frame = Math.min(3985, frames - 1);
  await page.evaluate((k) => {
    const hooks = window as BenchWindow;
    hooks.__gemmyPlayback!.pause();
    hooks.__gemmyPlayback!.seek(k);
  }, frame);
  await page.waitForFunction((k) => (window as BenchWindow).__gemmyMotion!.installedRun().drawnFrame === k, frame, {
    timeout: left(),
  });
  for (const visible of [false, true]) await measureEye(page, visible);
  await page.evaluate((k) => {
    const hooks = window as BenchWindow;
    hooks.beginEdit(hooks.__gemmyMotion!.installedRun().revision! + 1, k);
  }, frame);
  await page.waitForFunction(() => (window as BenchWindow).bench.edited !== undefined, undefined, { timeout: left() });
}

function measureEye(page: Page, visible: boolean) {
  return page.evaluate((show) => {
    const hooks = window as BenchWindow;
    const before = hooks.__gemmyFrames!();
    const started = performance.now();
    let previous = started;
    hooks.__gemmyMotion!.hullEye(show);
    return new Promise<void>((resolve) => {
      const afterFrame = () => {
        const now = performance.now();
        hooks.bench.eyeGap = Math.max(hooks.bench.eyeGap, now - previous);
        previous = now;
        if (hooks.__gemmyFrames!() === before || hooks.__gemmyMotion!.visibilityPending()) {
          requestAnimationFrame(afterFrame);
        } else {
          hooks.bench[show ? "eyeShowMs" : "eyeHideMs"] = now - started;
          resolve();
        }
      };
      requestAnimationFrame(afterFrame);
    });
  }, visible);
}

async function trial(base: string, files: string[], cores: number, frames: number, timeout: number) {
  const floor = 8_000_000_000;
  if (process.platform === "darwin" && freeBytes() < floor) throw new Error("Mac has under 8 GB free");
  const launch = chromeLaunchOptions();
  const server = await chromium.launchServer({ ...launch, headless: true });
  let peakRendererBytes = 0;
  let memoryStop = false;
  const wall = setTimeout(() => void server.kill(), timeout + 30_000);
  const sampler = setInterval(() => {
    if (process.platform === "darwin" && freeBytes() < floor) {
      memoryStop = true;
      clearInterval(sampler);
      void server.kill();
    } else peakRendererBytes = Math.max(peakRendererBytes, rendererRss(server.process().pid!));
  }, 200);
  try {
    const browser = await chromium.connect(server.wsEndpoint());
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on("pageerror", (error) => console.error(error.message));
    let latest: Marks | undefined;
    page.on("console", (message) => {
      if (message.text().startsWith("gemmy-bench ")) latest = JSON.parse(message.text().slice(12));
    });
    let error: string | undefined;
    try {
      await measure(page, base, files, cores, frames, timeout);
    } catch (failure) {
      error = memoryStop ? "Mac fell under 8 GB free" : String(failure);
    }
    const marks = error === undefined ? await page.evaluate(() => (window as BenchWindow).bench) : latest;
    console.log(JSON.stringify({ cores, frames, marks, peakRendererBytes, error }));
    if (memoryStop) throw new Error(error);
    return error === undefined;
  } finally {
    clearInterval(sampler);
    clearTimeout(wall);
    await server.close();
  }
}

const [site, dump, types, count, concurrency, repetitions] = process.argv.slice(2);
const server = serve(resolve(site), CONTENT_TYPES);
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
try {
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  for (let run = 0; run < Number(repetitions); run++) {
    const complete = await trial(
      base,
      [resolve(dump), resolve(types)],
      Number(concurrency),
      Number(count),
      Number(process.env.BENCH_TIMEOUT_MS ?? 600_000),
    );
    if (!complete) process.exitCode = 1;
  }
} finally {
  server.close();
}
