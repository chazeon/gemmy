// The Cell section and the two outlines in the hosted viewer (docs/ui.md, "Style panel: the window model" and "Condensed type
// in the style panel"). Ported from the old tests/test_browser_cell.py and tests/browser/cell.mjs (deleted, git history); the
// rows are in web/e2e/MIGRATED.md. A crystal with a display box of a = [0, 2]; a PDB with no cell; a water across a face of a
// PDB's cell; a three-frame trajectory. Each test opens a fresh page of the hosted site and reaches its start by these helpers.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import { dropPath } from "./run-state";
import { openDock, waitCompiled } from "./support/dock";
import { dropDiskFiles } from "./support/drop";
import { type Site, startSite } from "./support/site";
import { test } from "./support/test";

// The crystal's window: two periods along a.
const WINDOW_CONFIG = "[cells]\nbox = { a = [0, 2] }\n";

// A water residue across the x = 0 face of a 30 A cell: its oxygen at 0.5 A, one hydrogen at 29.7 A (0.3 A on the other
// side of the face) and the other at 1.3 A.
const WATER_PDB = `CRYST1   30.000   30.000   30.000  90.00  90.00  90.00 P 1           1
ATOM      1  OW  SOL     1       0.500  15.000  15.000  1.00  0.00
ATOM      2  HW1 SOL     1      29.700  15.000  15.000  1.00  0.00
ATOM      3  HW2 SOL     1       1.300  15.000  15.000  1.00  0.00
END
`;

// A PDB with no CRYST1 line: the page makes up a box around its atoms.
const NO_CELL_PDB = `ATOM      1  OW  SOL     1       1.000   2.000   3.000  1.00  0.00
ATOM      2  HW1 SOL     1       1.900   2.000   3.000  1.00  0.00
ATOM      3  HW2 SOL     1       0.700   2.900   3.000  1.00  0.00
END
`;

// Three frames of two atoms in a 10 A cell, for a trajectory: the Motion section is on the dock while one is on show.
const TRAJECTORY = [2.0, 2.1, 2.2]
  .map(
    (x) => `2\nLattice="10 0 0 0 10 0 0 0 10" Properties=species:S:1:pos:R:3 pbc="T T T"\nO ${x} 5 5\nH ${x + 1} 5 5\n`,
  )
  .join("");

const PANEL_ORDER = ["View", "Cell", "Atoms", "Bonds", "Shapes"];

// The page's hooks (web/src/app/shell/test-hooks.ts and the stage and message modules), read through the page.
interface Outline {
  unitCell: boolean;
  displayBox: boolean;
}
interface Stage {
  shown: Outline;
  box: number[][] | null;
  displayBox: number[][] | null;
}
interface Hooks {
  __gemmyTest?: boolean;
  __pageErrors?: string[];
  __gemmyPlayback?: unknown;
  __gemmyStage?: { reading(): Stage };
  __gemmyConfig?: () => { cell?: { box?: { a?: unknown } }; polyhedra?: unknown[] } | undefined;
  __gemmyAtomPositions?: () => number[][];
  __gemmyPlaybackState?: () => { loadedFrames: number; reading: boolean };
  __gemmyMessage?: { setStanding(kind: string, value: unknown): void };
}

// The hosted viewer of stishovite, with the files the tests drop in its drop/ folder. Built once per worker under the
// worker's output folder, served from there on a free local port, and stopped when the worker ends.
let site: Site;

// The drop folder's files of the window tests: a crystal's config, a PDB, a PDB with no cell and a trajectory.
function fillCellDrop(drop: string): void {
  mkdirSync(path.join(drop, "crystal"), { recursive: true });
  writeFileSync(path.join(drop, "crystal", "config.toml"), WINDOW_CONFIG, "utf8");
  writeFileSync(path.join(drop, "water.pdb"), WATER_PDB, "utf8");
  writeFileSync(path.join(drop, "nocell.pdb"), NO_CELL_PDB, "utf8");
  writeFileSync(path.join(drop, "traj.extxyz"), TRAJECTORY, "utf8");
}

// Playwright takes the fixtures from the first parameter's pattern; the worker's own folder is the second parameter.
// biome-ignore lint/correctness/noEmptyPattern: Playwright reads hook fixtures from this pattern (none are needed here)
test.beforeAll(async ({}, workerInfo) => {
  site = await startSite(workerInfo.outputPath("cell-site"), fillCellDrop);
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
    window.addEventListener("error", (event) => hooks.__pageErrors?.push(`${event.message} at ${event.lineno}`));
    window.addEventListener("unhandledrejection", (event) => hooks.__pageErrors?.push(`rejected: ${event.reason}`));
  });
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(site.base);
  await expect(page.locator("html")).toHaveAttribute("data-mode", "wide");
  await expect.poll(() => page.evaluate(() => !!(window as unknown as Hooks).__gemmyPlayback)).toBe(true);
  await expect(page.locator("body")).not.toHaveClass(/booting/);
}

// The crystal of the window test: the run's stishovite POSCAR and the window config, drawn with its window.
async function openCrystal(page: Page): Promise<void> {
  await dropDiskFiles(page, [
    { file: dropPath("POSCAR"), name: "POSCAR" },
    { file: path.join(site.drop, "crystal", "config.toml"), name: "config.toml" },
  ]);
  await expect
    .poll(() => page.evaluate(() => !!(window as unknown as Hooks).__gemmyConfig?.()?.cell?.box?.a))
    .toBe(true);
  await waitCompiled(page);
}

// A file of the site's drop folder is dropped, its title is the file's name, and its compile ends.
async function openFile(page: Page, name: string): Promise<void> {
  await dropDiskFiles(page, [{ file: path.join(site.drop, name), name }]);
  await expect(page).toHaveTitle(`gemmy: ${name}`);
  await waitCompiled(page);
}

const exact = (text: string): RegExp => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);

const sectionTrigger = (page: Page, title: string): Locator =>
  page
    .locator('#inspector [data-slot="collapsible-trigger"]')
    .filter({ has: page.locator("span.truncate", { hasText: exact(title) }) })
    .first();

// A section of the dock is opened by its trigger and read as expanded.
async function openSection(page: Page, title: string): Promise<void> {
  const trigger = sectionTrigger(page, title);
  await expect(trigger).toHaveCount(1);
  if ((await trigger.getAttribute("aria-expanded")) === "false") {
    await trigger.evaluate((el: HTMLElement) => el.click());
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
  }
}

// The titles of the dock's sections, in order.
async function sectionTitles(page: Page): Promise<string[]> {
  return page
    .locator('#inspector [data-slot="collapsible-trigger"] span.truncate')
    .evaluateAll((els) => els.map((el) => el.textContent?.trim() ?? ""));
}

// A row of the dock by its label.
const row = (page: Page, label: string): Locator =>
  page
    .locator("#inspector .tp-lblv")
    .filter({ has: page.locator(".tp-lblv_l", { hasText: exact(label) }) })
    .first();

// A row of the Visible boxes folder (View): Unit cell and Display box.
const boxRow = (page: Page, label: string): Locator =>
  page
    .locator("#inspector .tp-fldv")
    .filter({ has: page.locator(".tp-fldv_t", { hasText: exact("Visible boxes") }) })
    .first()
    .locator(".tp-lblv")
    .filter({ has: page.locator(".tp-lblv_l", { hasText: exact(label) }) })
    .first();

const checkboxOf = (locator: Locator): Locator => locator.locator('input[type="checkbox"]').first();

// A row's checkbox is clicked as the user does (the input's own click), then the dock's compile ends.
async function tick(page: Page, locator: Locator): Promise<void> {
  await checkboxOf(locator).evaluate((el: HTMLInputElement) => el.click());
  await waitCompiled(page);
}

async function isChecked(locator: Locator): Promise<boolean> {
  return checkboxOf(locator).evaluate((el: HTMLInputElement) => el.checked);
}

async function stage(page: Page): Promise<Stage> {
  return page.evaluate(() => {
    const reading = (window as unknown as Hooks).__gemmyStage?.reading();
    if (reading === undefined) throw new Error("no stage reading");
    return reading;
  });
}

// The length along x of a bounds pair ([[x0, y0, z0], [x1, y1, z1]]).
const lengthAlongX = (bounds: number[][] | null): number => (bounds?.[1]?.[0] ?? 0) - (bounds?.[0]?.[0] ?? 0);

// The two outlines' flags of the stage's reading (the reading also holds the other objects' flags).
const outlines = (reading: Stage): Outline => ({
  unitCell: reading.shown.unitCell,
  displayBox: reading.shown.displayBox,
});

// The trajectory is dropped, its frames are read, and the dock has Cell, Atoms, Bonds and Motion open (the labels and the
// summaries are read from there).
async function openTrajectoryDock(page: Page): Promise<void> {
  await openFile(page, "traj.extxyz");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const state = (window as unknown as Hooks).__gemmyPlaybackState?.();
        return state?.loadedFrames === 3 && !state.reading;
      }),
    )
    .toBe(true);
  await openDock(page);
  for (const title of ["Cell", "Atoms", "Bonds", "Motion"]) await openSection(page, title);
}

// A file of the file island's menu is chosen: the trigger's press, then its item.
async function chooseFile(page: Page, label: string): Promise<void> {
  await page.evaluate(() => {
    document
      .querySelector('[data-testid="file-trigger"]')
      ?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" }));
  });
  await expect(page.locator("#file-panel")).toHaveCount(1);
  await page.locator(`[data-testid="file-item"][data-label="${label}"]`).click();
}

// Waits until the element's box holds still over one poll (a state wait on the box, polled every 100 ms): the message line's
// width has been laid out.
async function untilStill(page: Page, selector: string): Promise<void> {
  await page.evaluate(() => {
    delete (window as unknown as { __stillBox?: string }).__stillBox;
  });
  await page.waitForFunction(
    (sel) => {
      const hooks = window as unknown as { __stillBox?: string };
      const el = document.querySelector(sel);
      if (el === null) return false;
      const r = el.getBoundingClientRect();
      const box = [r.left, r.top, r.width, r.height].join(",");
      const same = hooks.__stillBox === box;
      hooks.__stillBox = box;
      return same;
    },
    selector,
    { polling: 100 },
  );
}

// The tolerance of pytest.approx(rel=...), as the old tests checked the outline lengths.
function expectApprox(actual: number, expected: number, rel: number): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.abs(expected) * rel);
}

test("the panel runs View, Cell, Atoms, Bonds, Shapes", async ({ page }) => {
  await openViewer(page);
  await openCrystal(page);
  await openDock(page);
  await openSection(page, "Cell");
  expect(await sectionTitles(page)).toEqual(PANEL_ORDER);
});

test("the display box is drawn when it is on, and is twice as long as the unit cell along a", async ({ page }) => {
  await openViewer(page);
  await openCrystal(page);
  await openDock(page);
  await tick(page, boxRow(page, "Display box"));
  expect(await isChecked(boxRow(page, "Display box"))).toBe(true);
  const reading = await stage(page);
  expect(outlines(reading)).toEqual({ unitCell: true, displayBox: true });
  expectApprox(lengthAlongX(reading.displayBox), 2 * lengthAlongX(reading.box), 1e-3);
});

test("the Whole molecules box ends flush with the Periodic rows' first box", async ({ page }) => {
  await openViewer(page);
  await openCrystal(page);
  await openDock(page);
  await openSection(page, "Cell");
  await sectionTrigger(page, "Cell").evaluate((el: HTMLElement) => el.scrollIntoView({ block: "start" }));
  const edges = await page.evaluate(() => {
    const find = (label: string) =>
      [...document.querySelectorAll<HTMLElement>("#inspector .tp-lblv")].find(
        (r) => r.querySelector(".tp-lblv_l")?.textContent?.trim() === label,
      );
    const periodicA = find("Periodic")?.querySelectorAll(".tp-ckbv_w")[0]?.getBoundingClientRect();
    const whole = find("Whole molecules")?.querySelector(".tp-ckbv_w")?.getBoundingClientRect();
    return { periodicA: periodicA?.right ?? null, whole: whole?.right ?? null };
  });
  expect(edges.periodicA).not.toBeNull();
  expect(edges.whole).not.toBeNull();
  expect(Math.abs((edges.whole ?? 0) - (edges.periodicA ?? 0))).toBeLessThanOrEqual(0.5);
});

test("a made-up box starts with the unit cell off, and says so in the Cell section", async ({ page }) => {
  await openViewer(page);
  await openFile(page, "nocell.pdb");
  await openDock(page);
  await openSection(page, "Cell");
  expect(await isChecked(boxRow(page, "Unit cell"))).toBe(false);
  const note = await page.evaluate(
    () => document.querySelector<HTMLTextAreaElement>("#inspector .gemmy-note textarea")?.value ?? null,
  );
  expect(note).toBe("No cell in the file: the box is made up around the atoms.");
  const periodic = await row(page, "Periodic")
    .locator('input[type="checkbox"]')
    .evaluateAll((els) => els.map((el) => (el as HTMLInputElement).checked));
  expect(periodic).toEqual([false, false, false]);
});

test("the details card says the box is made up while the structure is open", async ({ page }) => {
  await openViewer(page);
  await openFile(page, "nocell.pdb");
  await page.locator("#details-button").click();
  await expect(page.locator("#info")).toContainText(
    "No cell in the file: shown in a non-periodic box around its atoms.",
  );
  await page.locator("#details-button").click();
  await expect(page.locator("#info")).toHaveCount(0);
});

test("a unit cell the user turned on stays on when a no-cell tab is revisited", async ({ page }) => {
  await openViewer(page);
  await openFile(page, "nocell.pdb");
  await openDock(page);
  // The user turns the made-up box's unit cell on, then off (as the old driver did), then the water opens.
  await tick(page, boxRow(page, "Unit cell"));
  await tick(page, boxRow(page, "Unit cell"));
  await openFile(page, "water.pdb");
  await openDock(page);
  await tick(page, boxRow(page, "Unit cell"));
  await chooseFile(page, "nocell.pdb");
  await expect(page).toHaveTitle("gemmy: nocell.pdb");
  await waitCompiled(page);
  await openDock(page);
  expect(await isChecked(boxRow(page, "Unit cell"))).toBe(true);
});

test("the clipboard warning of Copy link stays past five seconds", async ({ page }) => {
  await openViewer(page);
  await openFile(page, "water.pdb");
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error("refused")) },
    });
  });
  await page.locator("#export-button").click();
  await expect(page.locator("#export-panel")).toHaveCount(1);
  await page
    .locator('[data-slot="dropdown-menu-content"] [role="menuitem"]')
    .filter({ hasText: "Copy link" })
    .first()
    .click();
  // Wiring only: the click reaches the clipboard write and the message line. How long the warning stays is in
  // web/test/stage/cell-share.test.ts (fake clock).
  await expect(page.locator("#message")).toContainText("Could not copy the link");
});

test("keep molecules whole: a water across a face opens whole, and splits with the row off", async ({ page }) => {
  await openViewer(page);
  await openFile(page, "water.pdb");
  await openDock(page);
  await openSection(page, "Cell");
  await expect(row(page, "Whole molecules")).toHaveCount(1);
  expect(await isChecked(row(page, "Whole molecules"))).toBe(true);
  const pair = (): Promise<number> =>
    page.evaluate(() => {
      const [a, b] = (window as unknown as Hooks).__gemmyAtomPositions?.() ?? [];
      if (a === undefined || b === undefined) throw new Error("no atom positions");
      return Math.round(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 100) / 100;
    });
  expectApprox(await pair(), 0.8, 0.0125);
  await tick(page, row(page, "Whole molecules"));
  expect(await isChecked(row(page, "Whole molecules"))).toBe(false);
  expect(await pair()).toBeGreaterThan(20); // the hydrogen is on the far side of the cell
});

test("the Motion section follows Shapes on a trajectory", async ({ page }) => {
  await openViewer(page);
  await openTrajectoryDock(page);
  expect(await sectionTitles(page)).toEqual([...PANEL_ORDER, "Motion"]);
});

// A row label of the dock: one line, not clipped, in the condensed face (the face is loaded first, then measured).
async function expectCondensedLabel(page: Page, text: string): Promise<void> {
  const loaded = await page.evaluate(() =>
    document.fonts.load('400 11px "IBM Plex Sans Condensed"').then((faces) => faces.length > 0),
  );
  expect(loaded, "the condensed face did not load (the Google Fonts link)").toBe(true);
  await page.evaluate(() => document.fonts.ready.then(() => true));
  const read = await page.evaluate((label) => {
    const el = [...document.querySelectorAll<HTMLElement>("#inspector .tp-lblv_l")].find(
      (found) => found.textContent?.trim() === label,
    );
    if (el === undefined) return null;
    const range = document.createRange();
    range.selectNodeContents(el);
    const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
    return { lines, clipped: el.scrollWidth > el.clientWidth, font: getComputedStyle(el).fontFamily };
  }, text);
  expect(read, `no row labeled ${text}`).not.toBeNull();
  expect(read?.lines).toBe(1);
  expect(read?.clipped).toBe(false);
  expect(read?.font.startsWith('"IBM Plex Sans Condensed"')).toBe(true);
}

test("the row label Color scheme is one line and not cut off", async ({ page }) => {
  await openViewer(page);
  await openTrajectoryDock(page);
  await expectCondensedLabel(page, "Color scheme");
});

test("the row label Metal pairs is one line and not cut off", async ({ page }) => {
  await openViewer(page);
  await openTrajectoryDock(page);
  await expectCondensedLabel(page, "Metal pairs");
});

test("the row label Hysteresis (%) is one line and not cut off", async ({ page }) => {
  await openViewer(page);
  await openTrajectoryDock(page);
  await expectCondensedLabel(page, "Hysteresis (%)");
});

test("the row label Periodic is one line and not cut off", async ({ page }) => {
  await openViewer(page);
  await openTrajectoryDock(page);
  await expectCondensedLabel(page, "Periodic");
});

test("the row label From is one line and not cut off", async ({ page }) => {
  await openViewer(page);
  await openTrajectoryDock(page);
  await expectCondensedLabel(page, "From");
});

test("the row label To is one line and not cut off", async ({ page }) => {
  await openViewer(page);
  await openTrajectoryDock(page);
  await expectCondensedLabel(page, "To");
});

test("the row label Whole molecules is one line and not cut off", async ({ page }) => {
  await openViewer(page);
  await openTrajectoryDock(page);
  await expectCondensedLabel(page, "Whole molecules");
});

test("the folder header summaries are in the condensed face too", async ({ page }) => {
  await openViewer(page);
  await openTrajectoryDock(page);
  await page.evaluate(() => document.fonts.ready.then(() => true));
  const family = await page.evaluate(
    () =>
      getComputedStyle(document.querySelector("#inspector .tp-fldv_b[data-summary]") ?? document.body, "::after")
        .fontFamily,
  );
  expect(family.startsWith('"IBM Plex Sans Condensed"')).toBe(true);
});

test("the page raises no errors through a crystal, a water, a no-cell PDB and a trajectory", async ({ page }) => {
  await openViewer(page);
  await openCrystal(page);
  await openFile(page, "water.pdb");
  await openFile(page, "nocell.pdb");
  await openFile(page, "traj.extxyz");
  expect(await page.evaluate(() => (window as unknown as Hooks).__pageErrors ?? [])).toEqual([]);
});

test("More follows the detail as the message line changes width", async ({ page }) => {
  await openViewer(page);
  await page.evaluate(() => {
    (window as unknown as Hooks).__gemmyMessage?.setStanding("error", {
      title: "A standing error",
      detail: "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen",
      kind: "error",
    });
  });
  await expect(page.locator('#message [data-part="detail"]')).toHaveCount(1);
  const setWidth = (width: string): Promise<void> =>
    page.evaluate((w) => {
      const el = document.getElementById("message");
      if (el !== null) el.style.width = w;
    }, width);
  await setWidth("900px");
  await untilStill(page, "#message");
  expect(await page.locator("#message .message-more").count()).toBe(0);
  await setWidth("160px");
  await expect(page.locator("#message .message-more")).toHaveCount(1);
  await setWidth("900px");
  await expect(page.locator("#message .message-more")).toHaveCount(0);
  await page.evaluate(() => (window as unknown as Hooks).__gemmyMessage?.setStanding("error", null));
});
