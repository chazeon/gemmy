// The views that read point positions follow the frame (web/src/app/stage/picking.ts, readout.ts, export.ts; docs/plans/motion.md
// section 10.7d). On the hosted viewer a synthetic trajectory is dropped; an atom is picked with real mouse clicks; the
// highlight, the details card and the SVG export are read at frame 1 and at the last frame; Center brings the atom to the
// middle. Ported from tests/test_browser_followview.py and tests/browser/followview.mjs (deleted, git history). Each test
// opens a fresh page and does its own pick. The SVG export is a real download, saved under testInfo.outputPath().
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { dropFiles } from "./support/drop";
import { COUNTERS, settle } from "./support/gl-counters";
import { HIDDEN_CENTER_CONFIG, HIDDEN_CENTER_FRAMES, HIDDEN_CENTER_XYZ } from "./support/hidden-center";
import { mouseClick } from "./support/layout";
import { openDropPage } from "./support/open";
import { playerState } from "./support/player";
import { execute, ROOT } from "./support/repo";
import { svgObjects } from "./support/svg";
import { test } from "./support/test";
import { type TestWindow } from "./support/viewer-hooks";

const ATOMS = 30;
const FRAMES = 20;
// A displacement (in angstroms) above which a position counts as moved.
const MOVED_ABOVE = 1e-6;
// The Center button brings the atom to the middle of the screen: normalized device coordinates within this of 0, 0.
const CENTERED_WITHIN = 0.02;
// Each wait polls the state it reads; a pick or an export takes a while on a loaded machine, so the wait is long.
const WAIT = { timeout: 60_000 };
// A whole test (a trajectory's compile, the pick's grid of clicks, two exports) is longer than the default.
test.describe.configure({ timeout: 180_000 });

// A card whose title is an atom's: "<label> atom", the first words of the card.
const ATOM_CARD = /^\s*\S+ atom/;

interface Highlight {
  center: number[];
  ndc: number[];
}

// The synthetic trajectory (scripts/make_trajectory.py: 30 atoms, 20 frames, seeded), written under the test's output folder
// and read back as the text the page is dropped.
async function trajectoryText(testInfo: TestInfo): Promise<string> {
  const file = testInfo.outputPath("traj.xyz");
  await execute(
    "uv",
    [
      "run",
      "python",
      path.join(ROOT, "scripts", "make_trajectory.py"),
      file,
      "--atoms",
      String(ATOMS),
      "--frames",
      String(FRAMES),
    ],
    { cwd: ROOT },
  );
  return readFileSync(file, "utf8");
}

// Drops the trajectory on the window as the browser does, then waits for its player to show frame 1 of 20, paused.
async function dropTrajectory(page: Page, text: string): Promise<void> {
  await page.evaluate((text) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([text], "traj.xyz", { type: "text/plain" }));
    window.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
  }, text);
  await expect
    .poll(() => playerState(page), WAIT)
    .toEqual({ loaded: FRAMES, motion: "paused", readout: `1 / ${FRAMES}` });
  await settle(page);
}

// Shows the last frame and waits for the readout to say so, then settles.
async function showLastFrame(page: Page): Promise<void> {
  await page.evaluate((last) => (window as TestWindow).__gemmyPlayback?.seek(last), FRAMES - 1);
  await expect.poll(async () => (await playerState(page)).readout, WAIT).toBe(`${FRAMES} / ${FRAMES}`);
  await settle(page);
}

// A real click at a point, as a user makes it: a move, a press and a release.
async function clickAt(page: Page, x: number, y: number): Promise<void> {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.up();
}

// Clicks a grid over the stage until a click picks an atom; returns the details card's text.
async function pickAtom(page: Page): Promise<string> {
  const stage = await page.locator("#stage").boundingBox();
  if (stage === null) throw new Error("no stage on the page");
  for (const fy of [0.5, 0.4, 0.6, 0.3, 0.7]) {
    for (const fx of [0.5, 0.42, 0.58, 0.35, 0.65, 0.2, 0.8]) {
      await clickAt(page, stage.x + stage.width * fx, stage.y + stage.height * fy);
      await settle(page);
      const text = await card(page);
      if (ATOM_CARD.test(text)) return text;
    }
  }
  throw new Error("no click on the grid picked an atom");
}

// The details card's text now ("" when no card is shown). It is read without waiting: the grid's clicks look for it.
function card(page: Page): Promise<string> {
  return page.evaluate(() => document.querySelector('[aria-label="Selection details"]')?.textContent ?? "");
}

// The atom's highlight now, or null when none is on the scene.
function highlight(page: Page): Promise<Highlight | null> {
  return page.evaluate(() => (window as TestWindow).__gemmyHighlight?.() ?? null);
}

// Exports the SVG through the Export menu (a real click on Export, then on SVG) and returns the saved file's text.

test("the highlight moves with its atom", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openDropPage(page);
  await dropTrajectory(page, await trajectoryText(testInfo));
  await pickAtom(page);
  const first = await highlight(page);
  await showLastFrame(page);
  const last = await highlight(page);
  expect(first, "an atom is picked, so its highlight is on the scene").not.toBeNull();
  expect(last).not.toBeNull();
  const moved = Math.hypot(...first!.center.map((x, i) => x - last!.center[i]));
  expect(moved).toBeGreaterThan(MOVED_ABOVE);
  expect(errors).toEqual([]);
});

test("the highlight leaves a ligand a hidden center holds when the center leaves, and comes back with it", async ({
  page,
}) => {
  // support/hidden-center.ts: the O's are drawn only as ligands of a polyhedron around a hidden Fe, which spends frames 2 through 8 outside
  // the window (a selection that is not drawn has no highlight, and its card says so).
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openDropPage(page);
  await dropFiles(page, [
    { kind: "text", name: "hidden.xyz", text: HIDDEN_CENTER_XYZ },
    { kind: "text", name: "hidden.toml", text: HIDDEN_CENTER_CONFIG },
  ]);
  await expect
    .poll(() => playerState(page), WAIT)
    .toEqual({ loaded: HIDDEN_CENTER_FRAMES, motion: "paused", readout: `1 / ${HIDDEN_CENTER_FRAMES}` });
  await settle(page);
  await pickAtom(page);
  const first = await highlight(page);
  expect(first, "a ligand is picked, so its highlight is on the scene").not.toBeNull();
  await page.evaluate(() => (window as TestWindow).__gemmyPlayback?.seek(1));
  await expect.poll(async () => (await playerState(page)).readout, WAIT).toBe(`2 / ${HIDDEN_CENTER_FRAMES}`);
  await settle(page);
  expect(await highlight(page), "the ligand is not drawn on frame 2").toBeNull();
  expect(await card(page)).toContain("Not drawn on this frame");
  await page.evaluate(() => (window as TestWindow).__gemmyPlayback?.seek(0));
  await expect.poll(async () => (await playerState(page)).readout, WAIT).toBe(`1 / ${HIDDEN_CENTER_FRAMES}`);
  await settle(page);
  const back = await highlight(page);
  expect(back).not.toBeNull();
  expect(Math.hypot(...first!.center.map((x, i) => x - back!.center[i]))).toBeLessThan(MOVED_ABOVE);
  expect(errors).toEqual([]);
});

test("the details card shows the shown frame's coordinates", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openDropPage(page);
  await dropTrajectory(page, await trajectoryText(testInfo));
  const first = await pickAtom(page);
  await showLastFrame(page);
  const last = await card(page);
  // The card's text is its title, then its rows (Fractional, then Cartesian ...). The same atom is picked, so the title is
  // the same, and the rows (the coordinates) are the last frame's.
  // The title names the copy the atom stands on, which can be another image of it on the last frame ("8" then "8+0_1_0").
  const entity = (text: string): string => text.split("Fractional")[0].replace(/\+-?\d+_-?\d+_-?\d+$/, "");
  expect(entity(first)).toBe(entity(last));
  expect(first.split("Fractional")[1]).not.toBe(last.split("Fractional")[1]);
  expect(errors).toEqual([]);
});

test("Center brings the moved atom to the middle", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openDropPage(page);
  await dropTrajectory(page, await trajectoryText(testInfo));
  await pickAtom(page);
  await showLastFrame(page);
  await mouseClick(page, '[aria-label="Center and fit this object"]');
  await expect
    .poll(async () => {
      const reading = await highlight(page);
      return reading !== null && Math.hypot(reading.ndc[0], reading.ndc[1]) < 0.01;
    }, WAIT)
    .toBe(true);
  await settle(page);
  const centered = await highlight(page);
  expect(centered).not.toBeNull();
  expect(Math.abs(centered!.ndc[0])).toBeLessThan(CENTERED_WITHIN);
  expect(Math.abs(centered!.ndc[1])).toBeLessThan(CENTERED_WITHIN);
  expect(errors).toEqual([]);
});

test("an SVG export at the last frame differs from frame one", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openDropPage(page);
  await dropTrajectory(page, await trajectoryText(testInfo));
  await pickAtom(page);
  const frameOne = await svgObjects(page);
  await showLastFrame(page);
  const last = await svgObjects(page);
  // The objects' centers are where the frame puts them (a bond that breaks or re-forms changes the table's length too).
  expect(last.objects.map((object) => object.center)).not.toEqual(frameOne.objects.map((object) => object.center));
  expect(errors).toEqual([]);
});

// Opens the hosted nacl scene (GEMMY_SCENE_URL: a ?scene= address, so it has one) with an address hash, on a fresh page with
// the test hooks, and waits for the scene to be shown.
async function openAddress(page: Page, hash: string): Promise<void> {
  await page.addInitScript(() => {
    (window as TestWindow).__gemmyTest = true;
  });
  await page.addInitScript(COUNTERS);
  await page.goto(`${process.env.GEMMY_SCENE_URL ?? ""}${hash}`);
  await expect(page.locator("html")).toHaveAttribute("data-ready", "");
}

test("a pick is written to the address, and that address selects the atom on a fresh page", async ({
  page,
  context,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openAddress(page, "");
  const picked = await pickAtom(page);
  await expect.poll(() => page.evaluate(() => location.hash), WAIT).toContain("&sel=atom%20");
  const hash = await page.evaluate(() => location.hash);
  const again = await context.newPage();
  again.on("pageerror", (error) => errors.push(error.message));
  await openAddress(again, hash);
  await expect.poll(() => card(again), WAIT).toMatch(ATOM_CARD);
  expect(await card(again)).toBe(picked);
  expect(await highlight(again)).not.toBeNull();
  expect(errors).toEqual([]);
  await again.close();
});

test("a sel= key that no object has selects nothing, with no error", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openAddress(page, "#sel=atom%20no-such-atom");
  await settle(page);
  expect(await card(page)).not.toMatch(ATOM_CARD);
  expect(await highlight(page)).toBeNull();
  expect(errors).toEqual([]);
});
