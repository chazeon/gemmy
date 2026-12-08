// The View section's two folders in the hosted viewer (docs/ui.md, "Style panel"): Visible boxes (Unit cell, Display box) and
// Visible objects (Atoms, Bonds, Shapes). Ported from the old tests/test_browser_show.py and tests/browser/show.mjs (deleted,
// git history); the rows are in web/e2e/MIGRATED.md. The page is the hosted viewer of stishovite (polyhedra, no bonds); the
// tests drop the c60 structure without its cage (bonds) and rocksalt (bonds and displacement arrows) on it. The SVG export's
// objects are read through the page's hook (support/svg.ts), not from the downloaded document.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import { dropPath } from "./run-state";
import { openDock, waitCompiled } from "./support/dock";
import { dropDiskFiles } from "./support/drop";
import { ROOT } from "./support/repo";
import { type Site, startSite } from "./support/site";
import { svgObjects } from "./support/svg";
import { test } from "./support/test";

const C60 = path.join(ROOT, "examples", "c60");
const ROCKSALT = path.join(ROOT, "tests", "fixtures", "rocksalt");

// The page's hooks (web/src/app/shell/test-hooks.ts and the stage and export modules), read through the page.
interface Outline {
  unitCell?: boolean;
  displayBox?: boolean;
  atoms?: boolean;
  bonds?: boolean;
  shapes?: boolean;
  arrows?: boolean;
}
interface Hooks {
  __gemmyTest?: boolean;
  __pageErrors?: string[];
  __gemmyPlayback?: unknown;
  __gemmyStage?: { reading(): { shown: Outline } };
  __gemmyConfig?: () => { polyhedra?: unknown[]; bonds?: unknown[] } | undefined;
}

// The hosted viewer of stishovite, with the c60 structure's config without its cage (the cage hull is a polyhedron that covers
// the bonds inside it). Built once per worker under the worker's output folder and served there on a free port.
let site: Site;

// The drop folder's file: the c60 structure's config without its cage.
function fillShowDrop(drop: string): void {
  mkdirSync(path.join(drop, "c60bonds"), { recursive: true });
  const config = readFileSync(path.join(C60, "config.toml"), "utf8");
  writeFileSync(path.join(drop, "c60bonds", "config.toml"), config.split("# One cage per molecule")[0] ?? "", "utf8");
}

// Playwright takes the fixtures from the first parameter's pattern; the worker's own folder is the second parameter.
// biome-ignore lint/correctness/noEmptyPattern: Playwright reads hook fixtures from this pattern (none are needed here)
test.beforeAll(async ({}, workerInfo) => {
  site = await startSite(workerInfo.outputPath("show-site"), fillShowDrop);
});

test.afterAll(async () => {
  site.server.closeAllConnections();
  await new Promise<void>((closed) => site.server.close(() => closed()));
});

// The viewer at the desktop width, light, with the page's hooks and its error record (set before the page loads).
async function openViewer(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const hooks = window as unknown as Hooks;
    hooks.__gemmyTest = true;
    hooks.__pageErrors = [];
    window.addEventListener("error", (event) => hooks.__pageErrors?.push(String(event.message)));
    window.addEventListener("unhandledrejection", (event) => hooks.__pageErrors?.push(`rejected: ${event.reason}`));
  });
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(site.base);
  await expect(page.locator("html")).toHaveAttribute("data-mode", "wide");
  await expect.poll(() => page.evaluate(() => !!(window as unknown as Hooks).__gemmyPlayback)).toBe(true);
  await expect(page.locator("body")).not.toHaveClass(/booting/);
  await waitCompiled(page);
}

// The stishovite structure (polyhedra, no bonds), dropped on the page, with the dock open.
async function openStishovite(page: Page): Promise<void> {
  await dropDiskFiles(page, [
    { file: dropPath("POSCAR"), name: "POSCAR" },
    { file: dropPath("config.toml"), name: "config.toml" },
  ]);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as Hooks).__gemmyConfig?.()?.polyhedra?.length ?? 0))
    .toBeGreaterThan(0);
  await waitCompiled(page);
  await openDock(page);
}

// The c60 structure without its cage: bonds, and its config's bond rule.
async function openC60Bonds(page: Page): Promise<void> {
  await dropDiskFiles(page, [
    { file: dropPath("c60/POSCAR"), name: "POSCAR" },
    { file: path.join(site.drop, "c60bonds", "config.toml"), name: "config.toml" },
  ]);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as Hooks).__gemmyConfig?.()?.bonds?.length ?? 0))
    .toBeGreaterThan(0);
  await waitCompiled(page);
  await openDock(page);
}

// Rocksalt: bonds and displacement arrows (the test fixture).
async function openRocksalt(page: Page): Promise<void> {
  await dropDiskFiles(page, [
    { file: path.join(ROCKSALT, "POSCAR"), name: "POSCAR" },
    { file: path.join(ROCKSALT, "config.json"), name: "config.json" },
    { file: path.join(ROCKSALT, "disp.json"), name: "disp.json" },
  ]);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as Hooks).__gemmyConfig?.()?.bonds?.length ?? 0))
    .toBeGreaterThan(0);
  await waitCompiled(page);
  await openDock(page);
}

// The stage's flag for one kind of object (or the outline), as the stage reads it now.
async function shownFlag(page: Page, key: keyof Outline): Promise<boolean | undefined> {
  return page.evaluate(
    (name) => (window as unknown as Hooks).__gemmyStage?.reading().shown[name as keyof Outline],
    key,
  );
}

async function shownAll(page: Page): Promise<Outline> {
  return page.evaluate(() => {
    const reading = (window as unknown as Hooks).__gemmyStage?.reading();
    if (reading === undefined) throw new Error("no stage reading");
    return reading.shown;
  });
}

// The folder of the View section by its title. Its header is its first button, which carries the summary as data-summary.
const folderOf = (page: Page, title: string): Locator =>
  page
    .locator("#inspector .tp-fldv")
    .filter({ has: page.locator(".tp-fldv_t", { hasText: new RegExp(`^${title}$`) }) })
    .first();

const folderHeader = (page: Page, title: string): Locator => folderOf(page, title).locator(".tp-fldv_b").first();

// A row of a folder by its label: the checkbox of that row.
const itemOf = (page: Page, title: string, label: string): Locator =>
  folderOf(page, title)
    .locator(".tp-lblv")
    .filter({ has: page.locator(".tp-lblv_l", { hasText: new RegExp(`^${label}$`) }) })
    .first()
    .locator('input[type="checkbox"]')
    .first();

// A checkbox is clicked as the user's own click (the input's click), and the folder's rows are read as their checked state.
async function clickItem(page: Page, title: string, label: string): Promise<void> {
  await itemOf(page, title, label).evaluate((el: HTMLInputElement) => el.click());
}

const OBJECTS = "Visible objects";
const BOXES = "Visible boxes";

// The folder's header: whether it is expanded, its summary, and its rows (labels and checks), read from the page.
interface FolderState {
  expanded: boolean;
  summary: string | null;
  rows: string[];
  checks: Record<string, boolean>;
}
async function folderState(page: Page, title: string): Promise<FolderState> {
  return page.evaluate((text) => {
    const folder = [...document.querySelectorAll<HTMLElement>("#inspector .tp-fldv")].find(
      (f) => f.querySelector(":scope > .tp-fldv_b > .tp-fldv_t")?.textContent?.trim() === text,
    );
    if (folder === undefined) throw new Error(`no folder ${text}`);
    const rows = [...folder.querySelectorAll<HTMLElement>(".tp-lblv")];
    const checks: Record<string, boolean> = {};
    for (const row of rows) {
      const label = row.querySelector(".tp-lblv_l")?.textContent?.trim() ?? "";
      checks[label] = row.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked ?? false;
    }
    return {
      expanded: folder.classList.contains("tp-fldv-expanded"),
      summary: folder.querySelector<HTMLElement>(":scope > .tp-fldv_b")?.dataset.summary ?? null,
      rows: Object.keys(checks),
      checks,
    };
  }, title);
}

// Whether the folder title comes after the Axes row, and the Visible boxes folder comes before Visible objects.
async function folderOrder(page: Page): Promise<{ afterAxes: boolean; beforeObjects: boolean }> {
  return page.evaluate(() => {
    const folders = [...document.querySelectorAll<HTMLElement>("#inspector .tp-fldv")];
    const find = (text: string) =>
      folders.find((f) => f.querySelector(":scope > .tp-fldv_b > .tp-fldv_t")?.textContent?.trim() === text);
    const axes = [...document.querySelectorAll<HTMLElement>("#inspector .tp-lblv")].find(
      (r) => r.querySelector(".tp-lblv_l")?.textContent?.trim() === "Axes",
    );
    const objects = find("Visible objects");
    const boxes = find("Visible boxes");
    if (axes === undefined || objects === undefined || boxes === undefined) throw new Error("missing Axes or folders");
    const follows = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    return {
      afterAxes: follows(axes, objects) && follows(axes, boxes),
      beforeObjects: follows(boxes, objects),
    };
  });
}

// Opens or shuts a folder by its title's click (the folder title is a Tweakpane button).
async function toggleFolder(page: Page, title: string): Promise<void> {
  await folderHeader(page, title).evaluate((el: HTMLElement) => el.click());
}

async function expectExpanded(page: Page, title: string, expanded: boolean): Promise<void> {
  await expect.poll(async () => (await folderState(page, title)).expanded).toBe(expanded);
}

// A folder's summary, once it reads the expected text (the summary follows the ticks).
async function expectSummary(page: Page, title: string, text: string): Promise<void> {
  await expect.poll(async () => (await folderState(page, title)).summary).toBe(text);
}

// The header's measures of a folder title (the fit test): its title on one line, the summary's room, and the gap between them.
interface HeaderFit {
  title: string;
  titleLines: number;
  titleClipped: boolean;
  summary: string | null;
  gap: number;
  fits: boolean;
  font: string;
  condensedLoaded: boolean;
}
async function measureHeader(page: Page, title: string): Promise<HeaderFit> {
  return page.evaluate((text) => {
    const folder = [...document.querySelectorAll<HTMLElement>("#inspector .tp-fldv")].find(
      (f) => f.querySelector(":scope > .tp-fldv_b > .tp-fldv_t")?.textContent?.trim() === text,
    );
    const button = folder?.querySelector<HTMLElement>(":scope > .tp-fldv_b");
    const titleEl = button?.querySelector<HTMLElement>(":scope > .tp-fldv_t");
    if (button === undefined || button === null || titleEl === undefined || titleEl === null) {
      throw new Error(`no header ${text}`);
    }
    const after = getComputedStyle(button, "::after");
    const style = getComputedStyle(button);
    const context = document.createElement("canvas").getContext("2d");
    if (context === null) throw new Error("no 2d canvas");
    context.font = `${after.fontWeight} ${after.fontSize} ${after.fontFamily}`;
    const summary = button.dataset.summary ?? "";
    const summaryWidth = context.measureText(summary).width;
    const range = document.createRange();
    range.selectNodeContents(titleEl);
    const titleRight = range.getBoundingClientRect().right;
    const contentRight =
      button.getBoundingClientRect().right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth);
    const gap = Math.round((contentRight - summaryWidth - titleRight) * 10) / 10;
    return {
      title: titleEl.textContent?.trim() ?? "",
      titleLines: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size,
      titleClipped: titleEl.scrollWidth > titleEl.clientWidth,
      summary: button.dataset.summary ?? null,
      gap,
      fits: gap >= 8,
      font: after.fontFamily,
      condensedLoaded: [...document.fonts].some((face) => /Condensed/.test(face.family) && face.status === "loaded"),
    };
  }, title);
}

// The Visible objects and Visible boxes ticks, set to a case's values (a tick is clicked only when it differs).
async function setTicks(page: Page, folder: string, want: Record<string, boolean>): Promise<void> {
  for (const [label, on] of Object.entries(want)) {
    const state = (await folderState(page, folder)).checks[label];
    if (state !== on) await clickItem(page, folder, label);
  }
}

// The cases of the Visible objects and Visible boxes summaries (the fit test measures every one of them).
const OBJECT_CASES: [string, Record<string, boolean>][] = [
  ["Atoms · Bonds · Shapes", { Atoms: true, Bonds: true, Shapes: true }],
  ["Bonds · Shapes", { Atoms: false, Bonds: true, Shapes: true }],
  ["Atoms · Shapes", { Atoms: true, Bonds: false, Shapes: true }],
  ["Atoms · Bonds", { Atoms: true, Bonds: true, Shapes: false }],
  ["Atoms", { Atoms: true, Bonds: false, Shapes: false }],
  ["Bonds", { Atoms: false, Bonds: true, Shapes: false }],
  ["Shapes", { Atoms: false, Bonds: false, Shapes: true }],
  ["None", { Atoms: false, Bonds: false, Shapes: false }],
];
const BOX_CASES: [string, Record<string, boolean>][] = [
  ["Unit cell", { "Unit cell": true, "Display box": false }],
  ["Unit cell · Display box", { "Unit cell": true, "Display box": true }],
  ["Display box", { "Unit cell": false, "Display box": true }],
  ["None", { "Unit cell": false, "Display box": false }],
];

test("the folders start collapsed, with their summaries and rows", async ({ page }) => {
  await openViewer(page);
  await openStishovite(page);
  const objects = await folderState(page, OBJECTS);
  expect(objects.expanded).toBe(false);
  expect(objects.summary).toBe("Atoms · Bonds · Shapes");
  expect(objects.checks).toEqual({ Atoms: true, Bonds: true, Shapes: true });
  expect(objects.rows).toEqual(["Atoms", "Bonds", "Shapes"]);
  const shown = await shownAll(page);
  expect(shown.bonds).toBe(true);
  expect(shown.shapes).toBe(true);
  const boxes = await folderState(page, BOXES);
  expect(boxes.expanded).toBe(false);
  // Display box is off by default (view state), so the summary names the unit cell alone.
  expect(boxes.checks).toEqual({ "Unit cell": true, "Display box": false });
  expect(boxes.summary).toBe("Unit cell");
  expect(boxes.rows).toEqual(["Unit cell", "Display box"]);
  const order = await folderOrder(page);
  expect(order.afterAxes, "the Visible boxes and Visible objects folders come after the Axes row").toBe(true);
  expect(order.beforeObjects, "Visible boxes comes before Visible objects").toBe(true);
});

test("the Visible objects summary follows its ticks, and reads the ticks when open", async ({ page }) => {
  await openViewer(page);
  await openC60Bonds(page);
  await toggleFolder(page, OBJECTS);
  await expectExpanded(page, OBJECTS, true);
  await clickItem(page, OBJECTS, "Bonds");
  await expect.poll(() => shownFlag(page, "bonds")).toBe(false);
  const off = await folderState(page, OBJECTS);
  expect(off.checks.Bonds).toBe(false);
  expect(off.checks.Atoms).toBe(true);
  expect(off.expanded).toBe(true);
  expect(off.summary).toBe("Atoms · Shapes");
  await clickItem(page, OBJECTS, "Bonds");
  await expectSummary(page, OBJECTS, "Atoms · Bonds · Shapes");
});

// The header fit of every summary at 1280 by 800, both folders shut, in one theme. Each case sets its ticks and waits for the
// header's text, then measures the header: the title on one line and not cut; the summary at least 8 px from the title.
async function expectHeadersFit(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => true));
  for (const [text, ticks] of OBJECT_CASES) {
    await setTicks(page, OBJECTS, ticks);
    await expectSummary(page, OBJECTS, text);
    const fit = await measureHeader(page, OBJECTS);
    expect(fit.title, text).toBe(OBJECTS);
    expect(fit.titleLines, text).toBe(1);
    expect(fit.titleClipped, text).toBe(false);
    expect(fit.fits, `${text}: gap ${fit.gap}`).toBe(true);
    expect(fit.gap).toBeGreaterThanOrEqual(8);
    expect(fit.font, text).toContain("Condensed");
    expect(fit.condensedLoaded, text).toBe(true);
  }
  for (const [text, ticks] of BOX_CASES) {
    await setTicks(page, BOXES, ticks);
    await expectSummary(page, BOXES, text);
    const fit = await measureHeader(page, BOXES);
    expect(fit.title, text).toBe(BOXES);
    expect(fit.titleLines, text).toBe(1);
    expect(fit.titleClipped, text).toBe(false);
    expect(fit.fits, `${text}: gap ${fit.gap}`).toBe(true);
    expect(fit.gap).toBeGreaterThanOrEqual(8);
    expect(fit.font, text).toContain("Condensed");
    expect(fit.condensedLoaded, text).toBe(true);
  }
}

test("every summary fits its collapsed header at 1280 by 800, in the light theme", async ({ page }) => {
  await openViewer(page);
  await openStishovite(page);
  await expectHeadersFit(page);
});

test("every summary fits its collapsed header at 1280 by 800, in the dark theme", async ({ page }) => {
  await openViewer(page);
  await openStishovite(page);
  const before = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.locator("#theme-button").evaluate((button: HTMLElement) => {
    button.click();
    button.click();
  });
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe(before);
  await expectHeadersFit(page);
});

test("Bonds off hides the bonds on the stage and in the SVG export", async ({ page }) => {
  await openViewer(page);
  await openC60Bonds(page);
  expect(await shownFlag(page, "bonds")).toBe(true);
  const on = await svgObjects(page);
  await toggleFolder(page, OBJECTS);
  await expectExpanded(page, OBJECTS, true);
  await clickItem(page, OBJECTS, "Bonds");
  await expect.poll(() => shownFlag(page, "bonds")).toBe(false);
  expect((await folderState(page, OBJECTS)).checks.Bonds).toBe(false);
  expect((await folderState(page, OBJECTS)).checks.Atoms, "Atoms stays on").toBe(true);
  const off = await svgObjects(page);
  expect(off.paths).toBeLessThan(on.paths);
});

test("ticking Bonds back restores the bonds exactly", async ({ page }) => {
  await openViewer(page);
  await openC60Bonds(page);
  await toggleFolder(page, OBJECTS);
  await expectExpanded(page, OBJECTS, true);
  const on = await svgObjects(page);
  await clickItem(page, OBJECTS, "Bonds");
  await expect.poll(() => shownFlag(page, "bonds")).toBe(false);
  await clickItem(page, OBJECTS, "Bonds");
  await expect.poll(() => shownFlag(page, "bonds")).toBe(true);
  expect(await shownFlag(page, "bonds")).toBe(true);
  expect(await svgObjects(page)).toEqual(on);
});

test("Bonds off keeps the displacement arrows on the stage and in the SVG export", async ({ page }) => {
  await openViewer(page);
  await openRocksalt(page);
  await toggleFolder(page, OBJECTS);
  await expectExpanded(page, OBJECTS, true);
  const bondsOn = await svgObjects(page);
  await clickItem(page, OBJECTS, "Bonds");
  await expect.poll(() => shownFlag(page, "bonds")).toBe(false);
  const bondsOffShown = await shownAll(page);
  const bondsOff = await svgObjects(page);
  expect(bondsOffShown.bonds).toBe(false);
  expect(bondsOffShown.arrows).toBe(true);
  expect(bondsOff.paths).toBeGreaterThan(0);
  expect(bondsOff.paths).toBeLessThan(bondsOn.paths);
  // The arrows alone: Atoms and Shapes off as well, so the export holds the bonds (on) or only the arrows (bonds off).
  await clickItem(page, OBJECTS, "Bonds");
  await expect.poll(() => shownFlag(page, "bonds")).toBe(true);
  await clickItem(page, OBJECTS, "Atoms");
  await clickItem(page, OBJECTS, "Shapes");
  await expect.poll(() => shownFlag(page, "shapes")).toBe(false);
  const aloneBondsOn = await svgObjects(page);
  await clickItem(page, OBJECTS, "Bonds");
  await expect.poll(() => shownFlag(page, "bonds")).toBe(false);
  const aloneBondsOff = await svgObjects(page);
  const aloneShown = await shownAll(page);
  expect(aloneShown.bonds).toBe(false);
  expect(aloneShown.arrows).toBe(true);
  // Only the arrows are drawn with the bonds off: fewer paths than the bonds and the arrows together.
  expect(aloneBondsOff.paths).toBeGreaterThan(0);
  expect(aloneBondsOff.paths).toBeLessThan(aloneBondsOn.paths);
});

// The polyhedron readout: the info card of a polyhedron has a Mean row.
const polyReadout = (page: Page): Promise<boolean> =>
  page.evaluate(() => /Mean/.test(document.getElementById("info-body")?.textContent ?? ""));

// Two animation frames: the page has drawn the press's result (a state wait, not a timer).
async function afterPress(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))),
  );
}

test("a click on a polyhedron picks it only while the shapes are shown", async ({ page }) => {
  await openViewer(page);
  await openStishovite(page);
  // The stage points tried, as fractions of its width and height; the first press that picks a polyhedron decides the point.
  const stageBox = await page.locator("#stage").boundingBox();
  if (stageBox === null) throw new Error("no stage");
  let polyPoint: [number, number] | null = null;
  for (const fx of [0.5, 0.4, 0.6, 0.3, 0.7]) {
    for (const fy of [0.5, 0.4, 0.6]) {
      await page.mouse.click(stageBox.x + stageBox.width * fx, stageBox.y + stageBox.height * fy);
      await afterPress(page);
      if (await polyReadout(page)) {
        polyPoint = [fx, fy];
        break;
      }
    }
    if (polyPoint !== null) break;
  }
  expect(polyPoint, "no click on the stage picked a polyhedron").not.toBeNull();
  expect(await polyReadout(page)).toBe(true);
  await toggleFolder(page, OBJECTS);
  await expectExpanded(page, OBJECTS, true);
  await clickItem(page, OBJECTS, "Shapes");
  await expect.poll(() => shownFlag(page, "shapes")).toBe(false);
  if (polyPoint === null) throw new Error("unreachable");
  await page.mouse.click(stageBox.x + stageBox.width * polyPoint[0], stageBox.y + stageBox.height * polyPoint[1]);
  await afterPress(page);
  expect(await polyReadout(page)).toBe(false);
});

test("Shapes off hides the polyhedra on the stage and in the SVG export", async ({ page }) => {
  await openViewer(page);
  await openStishovite(page);
  await toggleFolder(page, OBJECTS);
  await expectExpanded(page, OBJECTS, true);
  const on = await svgObjects(page);
  await clickItem(page, OBJECTS, "Shapes");
  await expect.poll(() => shownFlag(page, "shapes")).toBe(false);
  expect((await shownAll(page)).shapes).toBe(false);
  const off = await svgObjects(page);
  expect(off.paths).toBeLessThan(on.paths);
});

test("ticking Shapes back restores them exactly", async ({ page }) => {
  await openViewer(page);
  await openStishovite(page);
  await toggleFolder(page, OBJECTS);
  await expectExpanded(page, OBJECTS, true);
  const on = await svgObjects(page);
  await clickItem(page, OBJECTS, "Shapes");
  await expect.poll(() => shownFlag(page, "shapes")).toBe(false);
  await clickItem(page, OBJECTS, "Shapes");
  await expect.poll(() => shownFlag(page, "shapes")).toBe(true);
  expect((await folderState(page, OBJECTS)).checks.Shapes).toBe(true);
  expect(await svgObjects(page)).toEqual(on);
});

test("the page raises no errors through the stishovite, the c60 bonds and the rocksalt structures", async ({
  page,
}) => {
  await openViewer(page);
  await openStishovite(page);
  await openC60Bonds(page);
  await openRocksalt(page);
  expect(await page.evaluate(() => (window as unknown as Hooks).__pageErrors ?? [])).toEqual([]);
});
