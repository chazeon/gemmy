// Dropped trajectories in headless Chrome (app/tab/trajectory-load.ts, docs/plans/motion.md section 10.7a), ported from
// tests/test_browser_trajectory.py and its driver tests/browser/trajectory.mjs (deleted, git history). The player shows the
// frames, paused on frame 1; a step moves the drawn points; playing advances the head; a recompile keeps the head; a
// revisited file starts again; two drops back to back show the shown tab's own count; a gzip trajectory, a LAMMPS dump and
// a VASP XDATCAR play; a big trajectory played while it streams never wraps before the read ends; a bond breaks and
// re-forms; a single-frame POSCAR takes the player away.
//
// Each test opens a fresh page of the hosted site (the start page, as followview.spec.ts does), drops its own files and
// reaches its starting state through its own steps. The generated files are written under testInfo.outputPath() and
// dropped from there. Waits are state waits (expect.poll and the test hooks), except the few sleeps that are the test's
// own clock (a play window, a pick probe, a sample count); each one says why where it is. Only the three tests whose
// assertions depend on frame arrival or elapsed play time are tagged @timing (they run one at a time in the timing
// project); the rest are state checks in the parallel default project. Desktop only (1280 x 800, light).
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { expect, type Locator, type Page, type TestInfo } from "@playwright/test";
import { type DroppedFile, dropFiles } from "./support/drop";
import { settle } from "./support/gl-counters";
import { HIDDEN_CENTER_CONFIG, HIDDEN_CENTER_FRAMES, HIDDEN_CENTER_XYZ } from "./support/hidden-center";
import { openDropPage } from "./support/open";
import { execute, POSCAR, ROOT } from "./support/repo";
import { test as base } from "./support/test";
import { type TestWindow } from "./support/viewer-hooks";

// The sizes the old driver used: about thirty atoms and twenty frames, a second and a quick file, a LAMMPS dump, a big
// file that streams in, and a streaming file for the click past its end.
const ATOMS = 30;
const FRAMES = 20;
const SECOND_FRAMES = 8;
const QUICK_FRAMES = 5;
const DUMP_FRAMES = 6;
const BIG_FRAMES = 6000;
const STREAM_FRAMES = 400;
const STREAM_ATOMS = 100;
const XDATCAR_FRAMES = 6;
const PAIR_FRAMES = 15;
// The late frame: the head is on the last frame but one (readout 19 / 20).
const LATE = FRAMES - 2;
const CELL = 6.0;
const CELL_TEXT = "6.0";
// Displacements (angstroms): above MOVED_ABOVE a point counts as moved; MOVED_FAR is the size a moved atom must show.
const MOVED_ABOVE = 1e-6;
const MOVED_FAR = 1e-3;
// Every wait for the page to reach a state: a pick, an export or a read takes a while on a loaded machine.
const WAIT = { timeout: 60_000 };
// The sampling cadence of the streaming checks (a poll interval, and the spacing of the held samples).
const SAMPLE_MS = 20;

// The dumps' types and the pair's bond rule, in the config dropped with the file (named after it, so it is picked for it).
const DUMP_TYPES = '[types]\n1 = "Fe1"\n2 = "O1"\n';
// What a card says of a selection the shown frame does not draw (app/stage/readout.ts ABSENT_NOTE).
const NOT_DRAWN = "Not drawn on this frame";
// Frames a held read has published when it is past its opening (a first publication holds the opening frame alone).
const HELD_FRAMES = 20;
const PAIR_CONFIG = '[[bonds]]\na = "Si"\nb = "O"\nmin = 1.0\nmax = 2.0\nradius = 0.1\nmaterial = "covalent"\n';

// A pair whose bond holds on frames 1-4 and 11-15 and breaks on 5-10: 1.8 A is within the cutoff, 2.3 A is beyond it by
// more than the 5 % hysteresis, and the break is longer than the debounce (3).
const PAIR_BROKEN = [4, 5, 6, 7, 8, 9];

// The three phases of the pair's head positions: frames 1, 7 and 13 of 15.
const PAIR_PHASES = [0, 6, 12];

// A seeded generator (the values are not checked, only that the walks move and the frames are counted).
interface Rng {
  next(): number;
  gauss(sd: number): number;
}

function rng(seed: number): Rng {
  let state = seed;
  const next = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  const gauss = (sd: number): number =>
    sd * Math.sqrt(-2 * Math.log(Math.max(next(), 1e-12))) * Math.cos(2 * Math.PI * next());
  return { next, gauss };
}

// A value wrapped into [0, period).
const wrap = (x: number, period: number): number => ((x % period) + period) % period;

// A cubic extended XYZ trajectory: Si and O atoms walking at random, wrapped into the cell (as MD output is).
function extxyzWalk(frames: number, atoms: number, seed: number): string {
  const random = rng(seed);
  const position = Array.from({ length: atoms }, () => [0, 1, 2].map(() => random.next() * CELL));
  let text = "";
  for (let frame = 0; frame < frames; frame++) {
    for (const atom of position) {
      for (let axis = 0; axis < 3; axis++) atom[axis] = wrap(atom[axis] + random.gauss(0.02), CELL);
    }
    const rows = position
      .map((atom, index) => `${index % 3 === 0 ? "O" : "Si"} ${atom.map((v) => v.toFixed(6)).join(" ")}`)
      .join("\n");
    text += `${atoms}\nLattice="${CELL_TEXT} 0 0 0 ${CELL_TEXT} 0 0 0 ${CELL_TEXT}" Properties=species:S:1:pos:R:3 pbc="T T T"\n${rows}\n`;
  }
  return text;
}

// A LAMMPS dump of four atoms of types 1 and 2, scaled coordinates, wrapped into the box.
function lammpsDump(frames: number, seed: number): string {
  const random = rng(seed);
  const position = Array.from({ length: 4 }, () => [0, 1, 2].map(() => random.next()));
  let text = "";
  for (let step = 0; step < frames; step++) {
    for (const atom of position) {
      for (let axis = 0; axis < 3; axis++) atom[axis] = wrap(atom[axis] + random.gauss(0.01), 1);
    }
    const rows = position
      .map((atom, index) => `${index + 1} ${index % 2 === 0 ? 1 : 2} ${atom.map((v) => v.toFixed(6)).join(" ")}`)
      .join("\n");
    text +=
      `ITEM: TIMESTEP\n${step * 10}\nITEM: NUMBER OF ATOMS\n4\nITEM: BOX BOUNDS pp pp pp\n` +
      `0.0 ${CELL_TEXT}\n0.0 ${CELL_TEXT}\n0.0 ${CELL_TEXT}\nITEM: ATOMS id type xs ys zs\n${rows}\n`;
  }
  return text;
}

// A VASP XDATCAR of a fixed cell: one Fe that crosses the x face (its raw fraction wraps) and one O that stays.
function xdatcarWalk(frames: number): string {
  let text = "Fe O\n1.0\n  6.0 0.0 0.0\n  0.0 6.0 0.0\n  0.0 0.0 6.0\nFe O\n1 1\n";
  for (let k = 0; k < frames; k++) {
    const x = Math.round(wrap(0.9 + 0.1 * k, 1) * 1e6) / 1e6;
    text += `Direct configuration=${String(k + 1).padStart(6)}\n${x} 0.5 0.5\n0.5 0.5 0.5\n`;
  }
  return text;
}

// Si and O, 1.8 A apart along x, and 2.3 A apart on the frames the bond is broken, in a 10 A cubic cell.
function pairWalk(): string {
  let text = "";
  for (let frame = 0; frame < PAIR_FRAMES; frame++) {
    const gap = PAIR_BROKEN.includes(frame) ? 2.3 : 1.8;
    text += cartesianFrame("10 0 0 0 10 0 0 0 10", [
      ["Si", 4.0, 5.0, 5.0],
      ["O", 4.0 + gap, 5.0, 5.0],
    ]);
  }
  return text;
}

// Si walks +x by 0.2 A a frame across the right edge of a 10 A cell (from 9.0 A), O waits behind.
function walkerWalk(): string {
  let text = "";
  for (let frame = 0; frame < PAIR_FRAMES; frame++) {
    text += cartesianFrame("10 0 0 0 10 0 0 0 10", [
      ["Si", 9.0 + 0.2 * frame, 5.0, 5.0],
      ["O", 7.5, 5.0, 5.0],
    ]);
  }
  return text;
}

// One extended XYZ frame with Cartesian positions (angstroms).
function cartesianFrame(lattice: string, rows: [string, number, number, number][]): string {
  const body = rows.map(([element, x, y, z]) => `${element} ${x} ${y} ${z}`).join("\n");
  return `${rows.length}\nLattice="${lattice}" Properties=species:S:1:pos:R:3 pbc="T T T"\n${body}\n`;
}

// A file the test writes under its output folder and drops: its name and its bytes.
interface Drop {
  name: string;
  bytes: Buffer;
}

function stage(testInfo: TestInfo, name: string, content: string | Buffer): Drop {
  const file = testInfo.outputPath(name);
  writeFileSync(file, content);
  return { name, bytes: readFileSync(file) };
}

// The synthetic trajectory (scripts/make_trajectory.py: 30 atoms, 20 frames, seeded), as traj.xyz.
async function trajectoryDrop(testInfo: TestInfo): Promise<Drop> {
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
  return { name: "traj.xyz", bytes: readFileSync(file) };
}

// The page, opened fresh for each test. A test fails when the page threw an error.
const test = base.extend({
  page: async ({ page }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await openDropPage(page);
    await use(page);
    expect(errors, "page errors").toEqual([]);
  },
});
test.use({ viewport: { width: 1280, height: 800 }, colorScheme: "light" });

// Drops files written under the test's output folder: their bytes go as base64, so a gzip file keeps its bytes.
const dropStaged = (page: Page, files: Drop[]): Promise<void> =>
  dropFiles(
    page,
    files.map((file): DroppedFile => ({ kind: "bytes", name: file.name, base64: file.bytes.toString("base64") })),
  );

// A key pressed with the focus on the page (not in a field), as a keyboard sends it.
async function pressKey(page: Page, key: "." | " "): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press(key === " " ? "Space" : ".");
}

interface Player {
  frameCount: number;
  loadedFrames: number;
  t: number;
  playing: boolean;
  reading: boolean;
}

function player(page: Page): Promise<Player> {
  return page.evaluate(() => {
    const { frameCount, loadedFrames, t, playing, reading } = (window as TestWindow).__gemmyPlaybackState!();
    return { frameCount, loadedFrames, t, playing, reading };
  });
}

// The readout without its zero padding ("0123 / 4001" reads as "123 / 4001"): the frame, not the padding, is checked.
function readout(page: Page): Promise<string | null> {
  return page.evaluate(
    () =>
      (document.querySelector('#player-bar [data-player="readout"]')?.textContent ?? null)?.replace(/^0+(?=\d)/, "") ??
      null,
  );
}

function motion(page: Page): Promise<string | null> {
  return page.evaluate(() => document.documentElement.dataset.motion ?? null);
}

function barShown(page: Page): Promise<boolean> {
  return page.evaluate(() => (document.querySelector("#player-bar")?.getClientRects().length ?? 0) > 0);
}

// Every drawn scene point, in scene order, as [x, y, z] (empty when no trajectory is on show).
function drawnPositions(page: Page): Promise<number[][]> {
  return page.evaluate(() => {
    const out: number[][] = [];
    const motionHooks = (window as TestWindow).__gemmyMotion!;
    for (let k = 0; ; k++) {
      const position = motionHooks.positionOf(k);
      if (position === null) break;
      out.push([...position]);
    }
    return out;
  });
}

// The picked atom's highlight center (world coordinates), or null with no atom selected.
function highlightCenter(page: Page): Promise<number[] | null> {
  return page.evaluate(() => (window as TestWindow).__gemmyHighlight?.()?.center ?? null);
}

function card(page: Page): Promise<string> {
  return page.evaluate(() => document.getElementById("info-body")?.textContent ?? "");
}

function attachments(page: Page): Promise<number> {
  return page.evaluate(() => (window as TestWindow).__gemmyMotion?.attachments() ?? 0);
}

function runSettled(page: Page): Promise<boolean> {
  return page.evaluate(() => (window as TestWindow).__gemmyMotion?.runSettled() ?? false);
}

function drawnBondCount(page: Page): Promise<number | null> {
  return page.evaluate(() => (window as TestWindow).__gemmyMotion?.drawnBondCount() ?? null);
}

function setReadHold(page: Page, hold: "none" | "first" | "after"): Promise<void> {
  return page.evaluate((mode) => (window as TestWindow).__gemmyMotion?.setReadHold(mode), hold);
}

function releaseRead(page: Page): Promise<void> {
  return page.evaluate(() => (window as TestWindow).__gemmyMotion?.releaseRead());
}

function seekTo(page: Page, t: number): Promise<void> {
  return page.evaluate((target) => (window as TestWindow).__gemmyPlayback?.seek(target), t);
}

function setSpeed(page: Page, speed: number): Promise<void> {
  return page.evaluate((next) => (window as TestWindow).__gemmyPlayback?.setSpeed(next), speed);
}

// The head's time, once it is at t (the seek and the play are the page's own; the test waits on the head).
async function headAt(page: Page, t: number): Promise<void> {
  await expect.poll(async () => (await player(page)).t, WAIT).toBe(t);
}

// A trajectory on show as the first frame, paused, with every frame loaded and the readout "1 / n".
async function shownAt(page: Page, frames: number): Promise<void> {
  await expect
    .poll(
      async () => ({
        loadedFrames: (await player(page)).loadedFrames,
        motion: await motion(page),
        readout: await readout(page),
      }),
      WAIT,
    )
    .toMatchObject({ loadedFrames: frames, motion: "paused", readout: `1 / ${frames}` });
}

// The loading bar: its box, and the play button and the slider as the loading state shows them.
interface LoadingBar {
  box: number[];
  busy: string | null;
  disabled: boolean;
  sliderDisabled: boolean;
  loaded: string;
  readout: string;
}

function loadingBar(page: Page): Promise<LoadingBar> {
  return page.evaluate(() => {
    const bar = document.querySelector("#player-bar") as HTMLElement;
    const play = bar.querySelector('[data-player="play"]') as HTMLButtonElement;
    const slider = bar.querySelector('[data-player="slider"]') as HTMLElement;
    const r = bar.getBoundingClientRect();
    return {
      box: [r.x, r.y, r.width, r.height],
      busy: play.getAttribute("aria-busy"),
      disabled: play.disabled,
      sliderDisabled: slider.hasAttribute("data-disabled"),
      loaded: slider.style.getPropertyValue("--window-end"),
      readout: bar.querySelector('[data-player="readout"]')?.textContent ?? "",
    };
  });
}

// A real press at the center of an element, as a user makes it (scrolled into view first).
async function pressAt(page: Page, target: Locator): Promise<void> {
  await target.waitFor({ state: "visible", ...WAIT });
  await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const box = await target.boundingBox();
  if (box === null) throw new Error("the element has no box to press");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

// Waits until the element's box holds still over two polls (a fold or a slide on the page has ended).
async function untilStill(target: Locator): Promise<void> {
  let last: string | null = null;
  await expect
    .poll(async () => {
      const box = JSON.stringify(await target.boundingBox());
      const same = box === last;
      last = box;
      return same;
    }, WAIT)
    .toBe(true);
}

// Opens the dock and waits for its slide before callers measure click coordinates.
async function openDock(page: Page): Promise<void> {
  const root = page.locator("html");
  if ((await root.getAttribute("data-dock")) !== "open") await page.locator("#inspector-tab").click();
  await expect(root).toHaveAttribute("data-dock", "open", WAIT);
  await page.locator("#inspector").evaluate(async (dock) => {
    const slides = dock.getAnimations().filter((animation) => animation instanceof CSSTransition);
    await Promise.all(slides.map((slide) => slide.finished));
  });
}

// A dock row's input (or checkbox), by the row's label: the first matching input of the first row with that label.
function rowInput(page: Page, scope: Locator, label: string, selector = "input"): Locator {
  const row = scope
    .locator(".tp-lblv")
    .filter({ has: page.locator(".tp-lblv_l", { hasText: new RegExp(`^\\s*${label}\\s*$`) }) });
  return row.locator(selector).first();
}

// The O folder of the Atoms section, opened as a user opens it (a press on its title) and still once it has opened.
async function openOFolder(page: Page): Promise<Locator> {
  const title = page.locator('#inspector .tp-fldv_b[title="O"]').first();
  const folder = title.locator("xpath=..");
  if (!(await folder.evaluate((el) => el.classList.contains("tp-fldv-expanded")))) {
    await title.click();
    await expect(folder).toHaveClass(/tp-fldv-expanded/, WAIT);
    await untilStill(folder);
  }
  return folder;
}

// Types a value into a field as a user does: a press focuses it, its text is selected and replaced, and Enter commits.
async function typeInto(page: Page, field: Locator, text: string): Promise<void> {
  await pressAt(page, field);
  await field.evaluate((el) => (el as HTMLInputElement).select());
  await page.keyboard.insertText(text);
  await page.keyboard.press("Enter");
}

// Shows a file from the file island's menu, as a user chooses a tab (a pointer press on the trigger, then the item).
async function chooseFile(page: Page, label: string): Promise<void> {
  await page.evaluate(() =>
    document
      .querySelector('[data-testid="file-trigger"]')
      ?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" })),
  );
  await expect(page.locator("#file-panel")).toBeAttached(WAIT);
  await page.locator(`[data-testid="file-item"][data-label="${label}"]`).click();
}

// Clicks a grid over the stage until a click picks an atom (its highlight is on the scene), and returns that click's point.
// The 120 ms after each click is the pick probe of the old driver: the highlight is read after it, so it is the test's
// own clock and is kept.
async function pickAtom(page: Page): Promise<{ x: number; y: number }> {
  const stage = await page.locator("#stage").boundingBox();
  if (stage === null) throw new Error("no stage on the page");
  for (let fy = 0.3; fy < 0.75; fy += 0.04) {
    for (let fx = 0.25; fx < 0.75; fx += 0.04) {
      const at = { x: stage.x + stage.width * fx, y: stage.y + stage.height * fy };
      await page.mouse.click(at.x, at.y);
      await page.waitForTimeout(120);
      if (await page.evaluate(() => (window as TestWindow).__gemmyHighlight?.() != null)) return at;
    }
  }
  throw new Error("no atom under the stage's grid to pick");
}

function dist(a: number[], b: number[]): number {
  return Math.hypot(...a.map((value, axis) => value - b[axis]));
}

// How many points moved between two readings of their drawn positions.
function movedCount(before: number[][], after: number[][]): number {
  return before.filter((point, k) => dist(point, after[k]) > MOVED_ABOVE).length;
}

// The largest displacement between two readings (angstroms): zero when a recompile left the drawn positions as they were.
function largestDifference(before: number[][], after: number[][]): number {
  return Math.max(0, ...before.map((point, k) => dist(point, after[k])));
}

// Every number in a nested list, in order.
function flat(value: unknown): number[] {
  if (Array.isArray(value)) return value.flatMap(flat);
  return value === null || value === undefined ? [] : [Number(value)];
}

interface Swap {
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

function lastSwap(page: Page): Promise<Swap> {
  return page.evaluate((): Swap => JSON.parse(JSON.stringify((window as TestWindow).__gemmyStage?.lastSwap ?? null)));
}

// Changes the Atoms section's O radius (a config value): the recompile the recompile tests make.
async function recompileRadius(page: Page, value: string): Promise<void> {
  const folder = await openOFolder(page);
  await typeInto(page, rowInput(page, folder, "Radius"), value);
}

// Changes the Motion section's Ignore blips: the bake (a rebake) the rebake tests make.
async function retuneBlips(page: Page, value: string): Promise<void> {
  await typeInto(page, rowInput(page, page.locator("#inspector"), "Ignore blips"), value);
}

// The dock row with this label, pressed as a whole: the checkbox input itself is not visible to a user.
function labelRow(page: Page, label: string): Locator {
  return page
    .locator("#inspector .tp-lblv")
    .filter({ has: page.locator(".tp-lblv_l", { hasText: new RegExp(`^\\s*${label}\\s*$`) }) })
    .first();
}

// The Loop box, the end mode's checkbox in the Motion section.
function loopBox(page: Page): Locator {
  return rowInput(page, page.locator("#inspector"), "Loop", 'input[type="checkbox"]');
}

test.describe("trajectories on the player", () => {
  // A whole test (a trajectory's compile, a pick's grid of clicks, a streamed file) is longer than the default.
  test.describe.configure({ timeout: 180_000 });

  test("the player appears with every frame, paused on frame one", async ({ page }, testInfo) => {
    await dropStaged(page, [await trajectoryDrop(testInfo)]);
    await shownAt(page, FRAMES);
    expect(await player(page)).toEqual({
      frameCount: FRAMES,
      loadedFrames: FRAMES,
      t: 0,
      playing: false,
      reading: false,
    });
    expect(await barShown(page)).toBe(true);
    await settle(page);
    expect((await drawnPositions(page)).length, "the drawn scene has points the motion moves").toBeGreaterThan(0);
    await testInfo.attach("frame-1.png", { body: await page.screenshot(), contentType: "image/png" });
  });

  test("the period key steps a frame and the points move", async ({ page }, testInfo) => {
    await dropStaged(page, [await trajectoryDrop(testInfo)]);
    await shownAt(page, FRAMES);
    await settle(page);
    const atFrameOne = await drawnPositions(page);
    await pressKey(page, ".");
    await headAt(page, 1);
    await settle(page);
    const stepped = await player(page);
    expect(stepped.t).toBe(1);
    expect(stepped.playing).toBe(false);
    expect(await readout(page)).toBe(`2 / ${FRAMES}`);
    expect(
      movedCount(atFrameOne, await drawnPositions(page)),
      "no drawn point moved between frame 1 and frame 2",
    ).toBeGreaterThan(0);
  });

  test("playing advances the head and space pauses it", async ({ page }, testInfo) => {
    await dropStaged(page, [await trajectoryDrop(testInfo)]);
    await shownAt(page, FRAMES);
    await pressKey(page, " ");
    await expect.poll(async () => (await player(page)).t, WAIT).toBeGreaterThan(2);
    const playing = await player(page);
    expect(playing.playing).toBe(true);
    expect(playing.t).toBeGreaterThan(2);
    await pressKey(page, " ");
    await expect.poll(async () => (await player(page)).playing, WAIT).toBe(false);
    expect((await player(page)).playing).toBe(false);
  });

  test("a recompile mid-play keeps the head and the points", async ({ page }, testInfo) => {
    await dropStaged(page, [await trajectoryDrop(testInfo)]);
    await shownAt(page, FRAMES);
    await openDock(page);
    await seekTo(page, 5);
    await headAt(page, 5);
    await settle(page);
    const before = await drawnPositions(page);
    const attachedBefore = await attachments(page);
    await recompileRadius(page, "0.73");
    await expect.poll(() => attachments(page), WAIT).toBeGreaterThan(attachedBefore);
    await settle(page);
    expect((await player(page)).t, "the recompile moved the head").toBeCloseTo(5, 6);
    expect(await readout(page)).toBe(`6 / ${FRAMES}`);
    expect(
      largestDifference(before, await drawnPositions(page)),
      "the drawn points moved on the recompile",
    ).toBeLessThan(MOVED_ABOVE);
  });

  test("a rebake while paused keeps the selection on the head", async ({ page }, testInfo) => {
    // The same check on the rebake path: Ignore blips goes to 7 in the Motion section, the bake replaces the scene, and
    // the highlight and the card stay on the head (audit 3 item 3).
    await dropStaged(page, [await trajectoryDrop(testInfo)]);
    await shownAt(page, FRAMES);
    await openDock(page);
    await pickAtom(page);
    await seekTo(page, 5);
    await headAt(page, 5);
    await settle(page);
    const hBefore = await highlightCenter(page);
    const cBefore = await card(page);
    const attachedBefore = await attachments(page);
    await retuneBlips(page, "7");
    await expect.poll(() => attachments(page), WAIT).toBeGreaterThan(attachedBefore);
    await settle(page);
    expect(await readout(page)).toBe(`6 / ${FRAMES}`);
    expect(dist((await highlightCenter(page))!, hBefore!)).toBeLessThan(MOVED_ABOVE);
    expect(await card(page), "the card changed on the rebake").toBe(cBefore);
  });

  // A ligand held only by a hidden center's polyhedron (support/hidden-center.ts): drawn on frames 1 and 9 and absent during the seven-frame gap. Selected on
  // frame 1 and paused on frame 2, it keeps its card (which says it is not drawn) and has no highlight; the change `edit` makes goes
  // through, the head and the card stay, and the highlight is back on frame 1.
  async function heldLigandThrough(page: Page, testInfo: TestInfo, edit: () => Promise<void>): Promise<void> {
    await dropStaged(page, [
      stage(testInfo, "hidden.xyz", HIDDEN_CENTER_XYZ),
      stage(testInfo, "hidden.toml", HIDDEN_CENTER_CONFIG),
    ]);
    await shownAt(page, HIDDEN_CENTER_FRAMES);
    await openDock(page);
    await pickAtom(page);
    const onFrameOne = await highlightCenter(page);
    expect(onFrameOne, "a ligand is picked on frame 1").not.toBeNull();
    const picked = await card(page);
    await seekTo(page, 1);
    await headAt(page, 1);
    await settle(page);
    expect(await highlightCenter(page), "the center is out of the window, so the ligand is not drawn").toBeNull();
    expect(await card(page)).toContain(NOT_DRAWN);
    await edit();
    await settle(page);
    expect((await player(page)).t, "the edit moved the head").toBe(1);
    expect(await readout(page)).toBe(`2 / ${HIDDEN_CENTER_FRAMES}`);
    expect(await highlightCenter(page), "the edit lit a ligand that is not drawn").toBeNull();
    expect(await card(page)).toContain(NOT_DRAWN);
    await seekTo(page, 0);
    await headAt(page, 0);
    await settle(page);
    const back = await highlightCenter(page);
    expect(back, "the selection is lit again where its ligand is drawn").not.toBeNull();
    expect(await card(page), "the card reads the same ligand again").toBe(picked);
    expect(dist(back!, onFrameOne!)).toBeLessThan(MOVED_ABOVE);
  }

  test("a recompile while paused keeps the selection of a ligand a hidden center holds", async ({ page }, testInfo) => {
    await heldLigandThrough(page, testInfo, () => recompileRadius(page, "0.73"));
  });

  test("a retune while paused keeps the selection of a ligand a hidden center holds", async ({ page }, testInfo) => {
    await heldLigandThrough(page, testInfo, () => retuneBlips(page, "7"));
  });

  test("a cutoff preview reaches the page directly and exact coverage still settles", async ({ page }, testInfo) => {
    await dropStaged(page, [
      stage(testInfo, "hidden.xyz", HIDDEN_CENTER_XYZ),
      stage(testInfo, "hidden.toml", HIDDEN_CENTER_CONFIG),
    ]);
    await shownAt(page, HIDDEN_CENTER_FRAMES);
    await expect.poll(() => runSettled(page), WAIT).toBe(true);
    const readRun = () => page.evaluate(() => (window as TestWindow).__gemmyMotion!.installedRun());
    const { revision } = await readRun();
    const phases: string[] = [];
    page.on("console", (message) => {
      const text = message.text();
      if (text.startsWith("GEMMY_FOCUS_EDIT ")) phases.push(JSON.parse(text.slice("GEMMY_FOCUS_EDIT ".length)).phase);
    });
    await page.evaluate(() => (window as TestWindow).__gemmyMotion!.windowEdit());
    await expect
      .poll(() => phases, WAIT)
      .toEqual(expect.arrayContaining(["provisional-direct-post", "provisional-receipt"]));
    await expect.poll(readRun, WAIT).toMatchObject({ revision: revision! + 1, covered: HIDDEN_CENTER_FRAMES });
    expect(phases).not.toContain("provisional-compile-and-relay");
  });

  test("a failed read on a late frame puts the highlight back on frame one", async ({ page }, testInfo) => {
    // The read fails with the head on the late frame and the atom picked: the scene is drawn at frame 1's rest positions,
    // and the highlight goes there too (app/stage/presenter.ts copies it when the motion stops), not left on the late frame.
    await dropStaged(page, [await trajectoryDrop(testInfo)]);
    await shownAt(page, FRAMES);
    await openDock(page);
    await pickAtom(page);
    await seekTo(page, 0);
    await headAt(page, 0);
    await settle(page);
    const frameOne = await highlightCenter(page);
    await seekTo(page, LATE);
    await headAt(page, LATE);
    await settle(page);
    const late = await highlightCenter(page);
    await page.evaluate(() => (window as TestWindow).__gemmyMotion?.failRead());
    await expect.poll(() => motion(page), WAIT).toBe("none");
    await settle(page);
    const stopped = await highlightCenter(page);
    expect(frameOne).not.toBeNull();
    expect(late).not.toBeNull();
    expect(stopped).not.toBeNull();
    expect(dist(frameOne!, late!), "the late frame does not move the atom").toBeGreaterThan(MOVED_FAR);
    expect(dist(frameOne!, stopped!), "the highlight stayed on the late frame after the read stopped").toBeLessThan(
      MOVED_ABOVE,
    );
  });

  test("a read that fails after accepted frames keeps them playable and says so beside them (R25.2, R26.3)", async ({
    page,
  }, testInfo) => {
    // The last frame has one atom fewer than the first: the worker accepts the frames before it, then reports the error through the
    // client. The prefix stays loaded and seekable, the head and the drawn frame agree, and the notice names the file.
    const bad = `3\nLattice="${CELL_TEXT} 0 0 0 ${CELL_TEXT} 0 0 0 ${CELL_TEXT}" Properties=species:S:1:pos:R:3 pbc="T T T"\nO 1 1 1\nSi 2 2 2\nSi 3 3 3\n`;
    await dropStaged(page, [stage(testInfo, "cut.xyz", extxyzWalk(FRAMES, 12, 1) + bad)]);
    await shownAt(page, FRAMES);
    await expect(page.locator("#message")).toContainText("Could not read all of cut.xyz");
    await seekTo(page, LATE);
    await headAt(page, LATE);
    await settle(page);
    expect(await readout(page)).toBe(`${LATE + 1} / ${FRAMES}`);
    expect(await motion(page)).toBe("paused");
  });

  test("a second file shows its own count", async ({ page }, testInfo) => {
    await dropStaged(page, [await trajectoryDrop(testInfo)]);
    await shownAt(page, FRAMES);
    await dropStaged(page, [stage(testInfo, "traj8.xyz", extxyzWalk(SECOND_FRAMES, 12, 1))]);
    await shownAt(page, SECOND_FRAMES);
    expect((await player(page)).frameCount).toBe(SECOND_FRAMES);
  });

  test("a revisited file starts again from its first frame", async ({ page }, testInfo) => {
    await dropStaged(page, [await trajectoryDrop(testInfo)]);
    await shownAt(page, FRAMES);
    await dropStaged(page, [stage(testInfo, "traj8.xyz", extxyzWalk(SECOND_FRAMES, 12, 1))]);
    await shownAt(page, SECOND_FRAMES);
    await chooseFile(page, "traj.xyz");
    await shownAt(page, FRAMES);
    const revisited = await player(page);
    expect(revisited.t).toBe(0);
    expect(revisited.frameCount).toBe(FRAMES);
  });

  test("two drops back to back show the last file's count", async ({ page }, testInfo) => {
    await dropStaged(page, [stage(testInfo, "quick.xyz", extxyzWalk(QUICK_FRAMES, 12, 2))]);
    // No wait between the two drops: the shown tab is the last one, with its own frame count.
    await dropStaged(page, [
      stage(testInfo, "dump.dump", lammpsDump(DUMP_FRAMES, 4)),
      stage(testInfo, "dump.toml", DUMP_TYPES),
    ]);
    await shownAt(page, DUMP_FRAMES);
    expect((await player(page)).frameCount, "the shown tab is the dump, with its own frame count").toBe(DUMP_FRAMES);
  });

  test("a gzip trajectory plays", async ({ page }, testInfo) => {
    const traj = await trajectoryDrop(testInfo);
    await dropStaged(page, [stage(testInfo, "traj.xyz.gz", gzipSync(traj.bytes))]);
    await shownAt(page, FRAMES);
    expect((await player(page)).frameCount).toBe(FRAMES);
  });

  test("a trajectory shows the loading bar until its first frames arrive", async ({ page }, testInfo) => {
    // The read is held before its first frames are published: the bar shows the loading state (the play button disabled
    // and busy, the slider disabled, the readout "1 / …") and Space does nothing. Released, the frames arrive and the bar
    // goes on to paused in the same box.
    await setReadHold(page, "first");
    await dropStaged(page, [stage(testInfo, "five.xyz", extxyzWalk(QUICK_FRAMES, 12, 3))]);
    await expect.poll(() => motion(page), WAIT).toBe("loading");
    await settle(page);
    const held = await loadingBar(page);
    expect(held.busy).toBe("true");
    expect(held.disabled).toBe(true);
    expect(held.sliderDisabled).toBe(true);
    expect(held.loaded).toBe("0%");
    expect(held.readout).toBe("1 / …");
    await pressKey(page, " ");
    expect((await player(page)).playing, "Space is ignored while loading").toBe(false);
    expect(await motion(page)).toBe("loading");
    await releaseRead(page);
    await expect.poll(() => motion(page), WAIT).toBe("paused");
    await settle(page);
    const after = await loadingBar(page);
    expect(after.box, "the bar must not move when the frames arrive").toEqual(held.box);
    await setReadHold(page, "none");
  });

  test("an element eye changes the static head while the worker opening is held", async ({ page }, testInfo) => {
    await setReadHold(page, "first");
    await dropStaged(page, [stage(testInfo, "five.xyz", extxyzWalk(QUICK_FRAMES, 12, 3))]);
    try {
      await expect.poll(() => motion(page), WAIT).toBe("loading");
      await openDock(page);
      const eye = (await openOFolder(page)).locator(".dock-eye");
      const oxygenCount = () =>
        page.evaluate(() => (window as TestWindow).__gemmyAtomElements!().filter((element) => element === "O").length);
      const before = await oxygenCount();
      expect(before).toBeGreaterThan(0);
      await eye.click();
      await expect.poll(oxygenCount, WAIT).toBe(0);
      expect(await motion(page)).toBe("loading");
      await eye.click();
      await expect.poll(oxygenCount, WAIT).toBe(before);
    } finally {
      await releaseRead(page);
    }
    await shownAt(page, QUICK_FRAMES);
    await setReadHold(page, "none");
  });

  test("a VASP XDATCAR plays with its frame count and no timestep", async ({ page }, testInfo) => {
    await dropStaged(page, [stage(testInfo, "XDATCAR", xdatcarWalk(XDATCAR_FRAMES))]);
    await shownAt(page, XDATCAR_FRAMES);
    await pressKey(page, " ");
    await expect.poll(async () => (await player(page)).t, WAIT).toBeGreaterThan(1);
    await pressKey(page, " ");
    await expect.poll(async () => (await player(page)).playing, WAIT).toBe(false);
    const xdatcar = await player(page);
    expect(xdatcar.frameCount).toBe(XDATCAR_FRAMES);
    expect(xdatcar.loadedFrames).toBe(XDATCAR_FRAMES);
    expect(xdatcar.t).toBeGreaterThan(1);
    // The readout counts frames. The configuration number is no time, so the title has no timestep (R23).
    expect(await readout(page)).toMatch(new RegExp(`^\\d+ / ${XDATCAR_FRAMES}$`));
    const title = await page.evaluate(
      () => document.querySelector('#player-bar [data-player="readout"]')?.getAttribute("title") ?? null,
    );
    expect(title).toMatch(new RegExp(`^Frame \\d+ of ${XDATCAR_FRAMES}$`));
  });

  test(
    "a paused head draws the frame the layout installed while the file streams (R26.3)",
    { tag: "@timing" },
    async ({ page }, testInfo) => {
      // The read is held after its first frames. The frame drawn at a paused head on a streaming file is the frame the read's end draws at
      // the same head: the provisional layout and the settled one agree on the frames they share.
      const positions = (): Promise<number[][]> =>
        page.evaluate(
          () => (window as unknown as { __gemmyAtomPositions?: () => number[][] }).__gemmyAtomPositions?.() ?? [],
        );
      await setReadHold(page, "after");
      await dropStaged(page, [stage(testInfo, "big.xyz", extxyzWalk(BIG_FRAMES, 30, 3))]);
      // The first publication holds the opening frame alone; the run is held after its first batches (some hundred frames).
      await expect.poll(async () => (await player(page)).loadedFrames, WAIT).toBeGreaterThan(HELD_FRAMES);
      // A run that restarts (its layout is replaced as the first batches arrive) puts the head back at the start, so the seek is
      // repeated until the head holds at 1.
      await expect
        .poll(async () => {
          await seekTo(page, 1);
          return (await player(page)).t;
        }, WAIT)
        .toBe(1);
      await settle(page);
      expect((await player(page)).reading, "the read is held, so the file is still streaming").toBe(true);
      const streaming = await positions();
      await releaseRead(page);
      await expect
        .poll(async () => (await player(page)).loadedFrames, { ...WAIT, intervals: [SAMPLE_MS] })
        .toBe(BIG_FRAMES);
      await seekTo(page, 1);
      await headAt(page, 1);
      await settle(page);
      const settled = await positions();
      expect(streaming.length).toBeGreaterThan(0);
      expect(settled).toHaveLength(streaming.length);
      for (let i = 0; i < streaming.length; i++) {
        expect(dist(streaming[i], settled[i]), `atom ${i} is drawn where the settled layout draws it`).toBeLessThan(
          MOVED_ABOVE,
        );
      }
      await setReadHold(page, "none");
    },
  );

  test("a streaming trajectory never wraps before its read ends", { tag: "@timing" }, async ({ page }, testInfo) => {
    // The read is held once its first frames are posted, so the page plays while the read has certainly not ended, whatever
    // the machine's speed. Once the play state has been seen with the read held, the read is released and sampled to its end.
    await setReadHold(page, "after");
    await dropStaged(page, [stage(testInfo, "big.xyz", extxyzWalk(BIG_FRAMES, 30, 3))]);
    await expect.poll(async () => (await player(page)).loadedFrames, WAIT).toBeGreaterThan(HELD_FRAMES);
    await expect.poll(() => motion(page), WAIT).toBe("paused");
    await pressKey(page, " ");
    const samples: Player[] = [];
    const sample = async (): Promise<Player> => {
      const now = await player(page);
      samples.push(now);
      return now;
    };
    await expect.poll(async () => (await sample()).playing, { ...WAIT, intervals: [SAMPLE_MS] }).toBe(true);
    // Ten samples of the held read, as the head plays on: SAMPLE_MS apart, the test's own clock (kept).
    for (let k = 0; k < 10; k++) {
      await page.waitForTimeout(SAMPLE_MS);
      await sample();
    }
    await releaseRead(page);
    await expect
      .poll(
        async () => {
          const now = await sample();
          return !now.reading && now.loadedFrames === BIG_FRAMES;
        },
        { ...WAIT, intervals: [SAMPLE_MS] },
      )
      .toBe(true);
    const streaming = samples.filter((s) => s.reading);
    let wrapped = false;
    for (let k = 1; k < streaming.length; k++) {
      if (streaming[k].playing && streaming[k].t < streaming[k - 1].t - 1e-9) wrapped = true;
    }
    expect(streaming.length, "the play state was never seen while the file was being read").toBeGreaterThan(0);
    expect(wrapped, "the head moved back while the file was still being read").toBe(false);
    expect(
      streaming.some((s) => s.t > s.loadedFrames - 1 + 1e-9),
      "the head passed the frames read so far",
    ).toBe(false);
    const final = samples[samples.length - 1];
    expect(final.reading).toBe(false);
    expect(final.frameCount).toBe(BIG_FRAMES);
    expect(final.loadedFrames).toBe(BIG_FRAMES);
    await setReadHold(page, "none");
  });

  test(
    "a paused click past the end of a streaming file lands on the limit and stays",
    { tag: "@timing" },
    async ({ page }, testInfo) => {
      // The head lands on the hold limit (short of the frame clicked, while the file is still read), and the frames that
      // arrive after it move neither the head nor the readout.
      await setReadHold(page, "after");
      await dropStaged(page, [stage(testInfo, "stream.xyz", extxyzWalk(STREAM_FRAMES, STREAM_ATOMS, 5))]);
      await expect
        .poll(async () => {
          const now = await player(page);
          return now.loadedFrames >= 30 && now.reading;
        }, WAIT)
        .toBe(true);
      await page.evaluate(() => (window as TestWindow).__gemmyPlayback?.pause());
      const track = await page.locator("#player-bar [data-slot=slider-track]").boundingBox();
      if (track === null) throw new Error("no slider track on the player bar");
      await page.mouse.click(track.x + track.width * 0.9, track.y + track.height / 2);
      // The click eases the head to the nearest frame over SETTLE_MS: it has landed once its time is a whole frame.
      await expect
        .poll(async () => {
          const { t } = await player(page);
          return t > 0 && Number.isInteger(t);
        }, WAIT)
        .toBe(true);
      const landed = await player(page);
      const limit = await page.evaluate(() => (window as TestWindow).__gemmyPlayback!.limit.peek());
      expect(landed.t).toBe(Math.floor(limit));
      // The frame number only: the total is the run's estimate while the file streams, and it grows as the file does.
      const frameNumber = (): Promise<number> =>
        page.evaluate(() => parseInt(document.querySelector("[data-player=readout]")?.textContent ?? "", 10));
      // The readout is drawn a frame after the click (app/stage/presenter.ts): wait until it shows the landed frame.
      await expect.poll(() => frameNumber(), WAIT).toBe(Math.floor(landed.t) + 1);
      const seenT = new Set<number>([landed.t]);
      const seenReadout = new Set<number>([await frameNumber()]);
      let finished = landed;
      await releaseRead(page);
      await expect
        .poll(
          async () => {
            finished = await player(page);
            seenT.add(finished.t);
            seenReadout.add(await frameNumber());
            return !finished.reading;
          },
          { ...WAIT, intervals: [SAMPLE_MS] },
        )
        .toBe(true);
      expect(landed.reading, "the file was read before the click: the test is not about a streaming file").toBe(true);
      expect(landed.t, "the click should be past the hold limit").toBeLessThan(0.9 * finished.frameCount);
      expect(finished.t, "the head moved as the rest of the file arrived").toBe(landed.t);
      expect(seenT.size).toBe(1);
      expect(seenReadout.size, "the readout changed while the frames arrived").toBe(1);
      expect(finished.playing).toBe(false);
      expect(finished.loadedFrames).toBe(finished.frameCount);
    },
  );

  test("a pause shows the head frame and its card at once", async ({ page }, testInfo) => {
    // The readout holds a frame for up to 160 ms while playing; a pause must show the paused head's frame at once, with the
    // card on that frame (app/stage/presenter.ts draws the snapshot each frame).
    await dropStaged(page, [await trajectoryDrop(testInfo)]);
    await shownAt(page, FRAMES);
    for (const playMs of [300, 420, 540]) {
      await pressKey(page, " ");
      // The head plays for this long before the pause: the test's own clock (kept).
      await page.waitForTimeout(playMs);
      await pressKey(page, " ");
      await settle(page);
      const head = (await player(page)).t;
      const headFrame = Math.min(Math.floor(head), FRAMES - 1);
      const paused = { readout: await readout(page), card: await card(page) };
      // The frame is drawn again after a seek away and back: the paused readout and card must equal those.
      await seekTo(page, headFrame === 0 ? 1 : headFrame - 1);
      await settle(page);
      await seekTo(page, head);
      await settle(page);
      const redrawn = { readout: await readout(page), card: await card(page) };
      expect(paused.readout).toBe(`${headFrame + 1} / ${FRAMES}`);
      expect(redrawn.readout).toBe(paused.readout);
      expect(redrawn.card).toBe(paused.card);
    }
  });

  test(
    "a pick flashes its folder, and playback leaves the dock and the card on the frame",
    { tag: "@timing" },
    async ({ page }, testInfo) => {
      // A second click on the picked object flashes its folder again. Two seconds of playback with the selection on show
      // flash nothing and touch no dock node: the dock follows picks, not the readout (app/stage/picking.ts, inspector.tsx).
      await dropStaged(page, [await trajectoryDrop(testInfo)]);
      await shownAt(page, FRAMES);
      await openDock(page);
      const picked = await pickAtom(page);
      await expect(page.locator("#inspector .dock-flash")).toHaveCount(0, WAIT);
      await page.evaluate(() => {
        // A flash is one animation start of the folder's title row (style.css, .dock-flash): a restarted flash counts again.
        const hooks = window as unknown as { __dock: { flashes: number; mutations: number } };
        hooks.__dock = { flashes: 0, mutations: 0 };
        const dock = document.getElementById("inspector") as HTMLElement;
        dock.addEventListener("animationstart", (event) => {
          if (event.animationName === "dock-flash") hooks.__dock.flashes += 1;
        });
        new MutationObserver((records) => {
          hooks.__dock.mutations += records.length;
        }).observe(dock, { subtree: true, childList: true, characterData: true, attributes: true });
      });
      await page.mouse.click(picked.x, picked.y);
      await expect
        .poll(() => page.evaluate(() => (window as unknown as { __dock: { flashes: number } }).__dock.flashes), WAIT)
        .toBeGreaterThan(0);
      await expect(page.locator("#inspector .dock-flash")).toHaveCount(0, WAIT);
      // The dock's late updates after the flash: the baseline for the mutations is taken once they have passed (kept).
      await page.waitForTimeout(400);
      const dockAtPlay = await page.evaluate(() => {
        const { __dock } = window as unknown as { __dock: { flashes: number; mutations: number } };
        return { ...__dock };
      });
      await page.evaluate(() => {
        // The card and the readout are sampled each frame: they change on the same frames.
        const hooks = window as unknown as {
          __card: { on: boolean; samples: [string, string][] };
        };
        hooks.__card = { on: true, samples: [] };
        const bar = () => document.querySelector('#player-bar [data-player="readout"]')?.textContent ?? "";
        const cardText = () => document.getElementById("info-body")?.textContent ?? "";
        const tick = () => {
          if (hooks.__card.on) {
            hooks.__card.samples.push([bar(), cardText()]);
            requestAnimationFrame(tick);
          }
        };
        requestAnimationFrame(tick);
      });
      await pressKey(page, " ");
      // Two seconds of play: the test's own clock, over which the changes are counted (kept).
      await page.waitForTimeout(2000);
      await pressKey(page, " ");
      const samples = await page.evaluate(() => {
        const hooks = window as unknown as { __card: { on: boolean; samples: [string, string][] } };
        hooks.__card.on = false;
        return hooks.__card.samples;
      });
      const dockAfterPlay = await page.evaluate(() => {
        const { __dock } = window as unknown as { __dock: { flashes: number; mutations: number } };
        return { ...__dock };
      });
      const changes = (column: 0 | 1): number =>
        samples.reduce((n, sample, i) => n + (i > 0 && sample[column] !== samples[i - 1][column] ? 1 : 0), 0);
      const readoutChanges = changes(0);
      const cardChanges = changes(1);
      expect(dockAtPlay.flashes, "the folder flashes on a second click of the same object").toBe(1);
      expect(dockAfterPlay.flashes - dockAtPlay.flashes, "playback flashed a folder").toBe(0);
      expect(dockAfterPlay.mutations - dockAtPlay.mutations, "playback changed the dock").toBe(0);
      expect(
        readoutChanges,
        "the head should have played: the readout changed too little to judge",
      ).toBeGreaterThanOrEqual(3);
      expect(Math.abs(cardChanges - readoutChanges), "the card changes when the frame number does").toBeLessThanOrEqual(
        1,
      );
      expect(cardChanges, "the readout is throttled to 13 changes in 2 s").toBeLessThanOrEqual(13);
    },
  );

  test("the whole-run scene moves nothing the eye sees", async ({ page }, testInfo) => {
    // Bonds and shapes arriving keep the camera, zoom, frustum, structure place and cell box where they were.
    await dropStaged(page, [stage(testInfo, "walker.xyz", walkerWalk()), stage(testInfo, "pair.toml", PAIR_CONFIG)]);
    await shownAt(page, PAIR_FRAMES);
    await expect.poll(() => runSettled(page), WAIT).toBe(true);
    const walkerSwap = await lastSwap(page);
    await dropStaged(page, [stage(testInfo, "pair.xyz", pairWalk()), stage(testInfo, "pair.toml", PAIR_CONFIG)]);
    await shownAt(page, PAIR_FRAMES);
    await expect.poll(() => runSettled(page), WAIT).toBe(true);
    const pairSwap = await lastSwap(page);
    for (const [label, swap] of [
      ["walker", walkerSwap],
      ["pair", pairSwap],
    ] as const) {
      expect(swap.before, `${label}: the whole-run scene never replaced frame 0's`).not.toBeNull();
      expect(swap.after, `${label}: the whole-run scene never replaced frame 0's`).not.toBeNull();
      for (const name of ["position", "target", "zoom", "frustum", "root", "box", "extent"]) {
        const before = flat(swap.before![name]);
        const after = flat(swap.after![name]);
        expect(after.length, `${label} ${name}`).toBe(before.length);
        const worst = Math.max(0, ...before.map((value, i) => Math.abs(value - after[i])));
        expect(worst, `${label} ${name} moved across the whole-run swap`).toBeLessThan(1e-6);
      }
    }
  });

  test("a bond breaks and re-forms in the player", async ({ page }, testInfo) => {
    await dropStaged(page, [stage(testInfo, "pair.xyz", pairWalk()), stage(testInfo, "pair.toml", PAIR_CONFIG)]);
    await shownAt(page, PAIR_FRAMES);
    await expect.poll(() => runSettled(page), WAIT).toBe(true);
    const aliveBonds: (number | null)[] = [];
    for (const t of PAIR_PHASES) {
      await seekTo(page, t);
      await headAt(page, t);
      await settle(page);
      aliveBonds.push(await drawnBondCount(page));
    }
    // The bonds alive on a frame of each phase: the pair is within the cutoff, beyond it, and within it again.
    expect(aliveBonds).toEqual([1, 0, 1]);
  });

  test("ignore blips in the motion section rebakes without a read", async ({ page }, testInfo) => {
    await dropStaged(page, [stage(testInfo, "pair.xyz", pairWalk()), stage(testInfo, "pair.toml", PAIR_CONFIG)]);
    await shownAt(page, PAIR_FRAMES);
    await expect.poll(() => runSettled(page), WAIT).toBe(true);
    await openDock(page);
    await seekTo(page, PAIR_PHASES[1]);
    await headAt(page, PAIR_PHASES[1]);
    const readsBefore = await page.evaluate(() => (window as TestWindow).__gemmyMotion?.fileReads() ?? 0);
    await retuneBlips(page, "7");
    // Ignoring blips shorter than 7 frames fills the bond's six-frame gap.
    await expect.poll(() => drawnBondCount(page), WAIT).toBe(1);
    const readsAfter = await page.evaluate(() => (window as TestWindow).__gemmyMotion?.fileReads() ?? 0);
    expect(readsAfter - readsBefore, "a debounce change read the file again instead of re-running pass 2").toBe(0);
  });

  test("a rebake whose worker cannot start keeps the frames and the player", async ({ page }, testInfo) => {
    await dropStaged(page, [stage(testInfo, "pair.xyz", pairWalk()), stage(testInfo, "pair.toml", PAIR_CONFIG)]);
    await shownAt(page, PAIR_FRAMES);
    await openDock(page);
    // The motion worker's meta is taken out, then the first Periodic tick box is unticked: that changes a rule the retune
    // cannot change, so the file is read again, and the read cannot start.
    await page.evaluate(() => document.querySelector('meta[name="gemmy-motion"]')?.remove());
    await pressAt(page, labelRow(page, "Periodic"));
    await expect(page.locator("body")).toContainText("has no motion worker", WAIT);
    // The page keeps the frames and the player, and says the bake failed.
    const kept = await player(page);
    expect(kept.loadedFrames).toBe(PAIR_FRAMES);
    expect(kept.frameCount).toBe(PAIR_FRAMES);
    expect(await motion(page)).not.toBe("none");
    expect(await barShown(page)).toBe(true);
  });

  test("a single frame dropped after it has no player", async ({ page }, testInfo) => {
    await dropStaged(page, [await trajectoryDrop(testInfo)]);
    await shownAt(page, FRAMES);
    await dropStaged(page, [{ name: "POSCAR", bytes: readFileSync(POSCAR) }]);
    // The single frame takes the trajectory away: its player goes, and the structure stays (no motion on show).
    await expect.poll(() => motion(page), WAIT).toBe("none");
    expect(await barShown(page)).toBe(false);
    // The structure is drawn as a static scene (the POSCAR's atoms), not by a run.
    expect((await drawnPositions(page)).length).toBeGreaterThan(0);
    expect(await runSettled(page)).toBe(false);
  });

  test("the loop box starts ticked, and a click unticks it", async ({ page }, testInfo) => {
    await dropStaged(page, [stage(testInfo, "five.xyz", extxyzWalk(QUICK_FRAMES, 12, 3))]);
    await shownAt(page, QUICK_FRAMES);
    await openDock(page);
    await setSpeed(page, 4);
    const loop = loopBox(page);
    await expect(loop).toBeChecked(WAIT);
    await pressAt(page, labelRow(page, "Loop"));
    await expect(loop).not.toBeChecked();
    await setSpeed(page, 1);
  });

  test("Smooth playback starts ticked, and a second page of the browser keeps an untick", async ({
    page,
  }, testInfo) => {
    await dropStaged(page, [stage(testInfo, "five.xyz", extxyzWalk(QUICK_FRAMES, 12, 3))]);
    await shownAt(page, QUICK_FRAMES);
    await openDock(page);
    const smooth = rowInput(page, page.locator("#inspector"), "Smooth playback", 'input[type="checkbox"]');
    await expect(smooth).toBeChecked(WAIT);
    await pressAt(page, labelRow(page, "Smooth playback"));
    await expect(smooth).not.toBeChecked();
    const second = await page.context().newPage();
    await openDropPage(second);
    await expect
      .poll(() => second.evaluate(() => (window as TestWindow).__gemmyPlayback?.smoothPlayback.value ?? null), WAIT)
      .toBe(false);
    await second.close();
  });

  test("the end mode is kept by a second page of the browser", async ({ page }, testInfo) => {
    await dropStaged(page, [stage(testInfo, "five.xyz", extxyzWalk(QUICK_FRAMES, 12, 3))]);
    await shownAt(page, QUICK_FRAMES);
    await openDock(page);
    await pressAt(page, labelRow(page, "Loop"));
    await expect(loopBox(page)).not.toBeChecked();
    // The unticked box is kept per browser: a second page of the same origin opens with Loop off.
    const second = await page.context().newPage();
    await openDropPage(second);
    await expect
      .poll(() => second.evaluate(() => (window as TestWindow).__gemmyPlayback?.endMode.value ?? null), WAIT)
      .toBe("once");
    await second.close();
  });
});
