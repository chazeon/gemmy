// Capture mode (?capture=1, web/src/app/shell/capture-api.ts) on a 480 x 320 stage: the page draws the stage alone, and window.gemmy
// sets the view and exports a picture. Ported from tests/test_view_capture.py and tests/browser/capture.mjs (deleted, git
// history). Each test opens a fresh capture page. The stishovite page is the run's view-closed page; the whole-cell page
// (a structure whose window is its unit cell, with no [cells] box) is built under this file's output folder and served from
// a local server that the file's afterAll stops.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { type AddressInfo } from "node:net";
import path from "node:path";
import { expect, type Page } from "@playwright/test";
import { pageUrl } from "./run-state";
import { execute, ROOT } from "./support/repo";
import { svgObjects } from "./support/svg";
import { test } from "./support/test";
import { type SvgExport, type TestWindow } from "./support/viewer-hooks";

const WIDTH = 480;
const HEIGHT = 320;
const PNG_SCALE = 2; // the PNG is twice the stage (app/shell/export.ts)
const WAIT = { timeout: 60_000 };

// The part of window.gemmy (web/src/app/shell/capture-api.ts) these tests read and drive.
interface State {
  atoms: boolean;
  unitCell: boolean;
  displayBox: boolean;
  axes: boolean;
  theme: string;
  transparent: boolean;
}
interface Gemmy {
  ready(): Promise<void>;
  rendered(): Promise<void>;
  state(): State;
  set(options: Record<string, unknown>): void;
  export(kind: "png", options?: { transparent?: boolean }): Promise<Blob>;
  export(kind: "svg"): Promise<string>;
}
interface CaptureWindow {
  gemmy?: Gemmy;
}

test.use({ viewport: { width: WIDTH, height: HEIGHT } });

let whole: Server;
let wholeBase = "";

// The whole-cell page: the stishovite POSCAR with no [cells] box, so its window is its unit cell. Built with the project's
// gemmy (`uv run gemmy`, as the global setup builds its pages) and served as one file.
test.beforeAll(async () => {
  const dir = test.info().outputPath("whole");
  mkdirSync(dir, { recursive: true });
  copyFileSync(path.join(ROOT, "examples", "stishovite", "POSCAR"), path.join(dir, "POSCAR"));
  writeFileSync(path.join(dir, "config.toml"), 'structure = "POSCAR"\n', "utf8");
  await execute(
    "uv",
    ["run", "gemmy", "compile", path.join(dir, "config.toml"), "--out", path.join(dir, "whole.json")],
    {
      cwd: ROOT,
    },
  );
  await execute(
    "uv",
    ["run", "gemmy", "view", path.join(dir, "whole.json"), "--out", path.join(dir, "view-whole.html")],
    {
      cwd: ROOT,
    },
  );
  const html = readFileSync(path.join(dir, "view-whole.html"));
  whole = createServer((_request, response) => {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(html);
  });
  await new Promise<void>((listening) => whole.listen(0, "127.0.0.1", listening));
  wholeBase = `http://127.0.0.1:${(whole.address() as AddressInfo).port}/`;
});

test.afterAll(async () => {
  whole.closeAllConnections();
  await new Promise<void>((closed) => whole.close(() => closed()));
});

// Opens a capture page and waits for window.gemmy and for the first tab to be ready.
async function openCapture(page: Page, url: string): Promise<void> {
  await page.addInitScript(() => {
    (window as TestWindow).__gemmyTest = true; // the SVG hook (svgObjects) is set on a test page
  });
  await page.goto(url);
  await page.waitForFunction(() => (window as CaptureWindow).gemmy !== undefined, undefined, WAIT);
  await page.evaluate(() => (window as CaptureWindow).gemmy?.ready());
}

// The stishovite page, in capture mode (the view page without its file island's open flag).
function stishovite(): string {
  return `${pageUrl("view-closed")}?capture=1`;
}

function state(page: Page): Promise<State> {
  return page.evaluate(() => (window as CaptureWindow).gemmy?.state() as State);
}

// Sets the capture page's options, waits for the frame they draw, and returns the SVG export the page would write now.
async function setAndExport(page: Page, options: Record<string, unknown>): Promise<SvgExport> {
  await page.evaluate(async (set) => {
    const gemmy = (window as CaptureWindow).gemmy as Gemmy;
    gemmy.set(set);
    await gemmy.rendered();
  }, options);
  return svgObjects(page);
}

// The Display box toggle reaches the SVG export: with the toggle on the export has the display box's path, and with it off
// the export has none. The box is a line, not an object, so the objects are the same. The page's window may equal its unit cell.
async function displayBoxExports(page: Page): Promise<{ off: SvgExport; on: SvgExport; displayBox: boolean }> {
  const off = await setAndExport(page, { unitCell: true, displayBox: false });
  const on = await setAndExport(page, { displayBox: true });
  return { off, on, displayBox: (await state(page)).displayBox };
}

test("the capture page has no UI, only its canvas", async ({ page }) => {
  await openCapture(page, stishovite());
  const ui = await page.evaluate(() => ({
    overlayChildren: document.getElementById("overlay")?.children.length ?? -1,
    controls: document.querySelectorAll("button, [role=toolbar], #inspector, #home").length,
    canvases: document.querySelectorAll("#stage canvas").length,
  }));
  expect(ui).toEqual({ overlayChildren: 0, controls: 0, canvases: 1 });
});

test("set changes the state", async ({ page }) => {
  await openCapture(page, stishovite());
  expect((await state(page)).unitCell).toBe(true);
  await page.evaluate(() => {
    const gemmy = (window as CaptureWindow).gemmy as Gemmy;
    gemmy.set({ unitCell: false, theme: "light", transparent: true });
    return gemmy.rendered();
  });
  const after = await state(page);
  expect(after.unitCell).toBe(false);
  expect(after.theme).toBe("light");
  expect(after.transparent).toBe(true);
});

test("the Axes toggle puts the triad in the SVG or leaves it out", async ({ page }) => {
  await openCapture(page, stishovite());
  expect((await state(page)).axes).toBe(true);
  // The triad is traced after the structure (view/trace/triad-trace.ts): it adds paths, and no object of the structure.
  const shown = await setAndExport(page, { axes: true });
  const hidden = await setAndExport(page, { axes: false });
  expect((await state(page)).axes).toBe(false);
  expect(shown.triad).toBe(true);
  expect(hidden.triad).toBe(false);
  expect(shown.objects).toEqual(hidden.objects);
});

test("the Display box toggle draws one solid lighter path in the SVG", async ({ page }) => {
  await openCapture(page, stishovite());
  const { off, on, displayBox } = await displayBoxExports(page);
  expect(displayBox).toBe(true);
  expect(off.displayBox).toBe(false);
  expect(on.displayBox).toBe(true);
  expect(on.objects).toEqual(off.objects);
});

test("a Display box equal to the unit cell is drawn in the SVG when the toggle is on", async ({ page }) => {
  await openCapture(page, `${wholeBase}?capture=1`);
  const { off, on, displayBox } = await displayBoxExports(page);
  expect(displayBox).toBe(true);
  expect(off.displayBox).toBe(false);
  expect(on.displayBox).toBe(true);
  expect(on.objects).toEqual(off.objects);
});

test("the PNG export has the stage size, at twice the stage", async ({ page }) => {
  await openCapture(page, stishovite());
  const png = await page.evaluate(async () => {
    const blob = await (window as CaptureWindow).gemmy?.export("png");
    if (blob === undefined) throw new Error("no gemmy export");
    const header = new DataView(await blob.slice(0, 24).arrayBuffer());
    return { type: blob.type, width: header.getUint32(16), height: header.getUint32(20) };
  });
  expect(png).toEqual({ type: "image/png", width: WIDTH * PNG_SCALE, height: HEIGHT * PNG_SCALE });
});
