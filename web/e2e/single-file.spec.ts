// The single-file page (`gemmy view`, one self-contained HTML file): it cannot compile a structure, so a drop says so on its
// card; the open-other-files flag is off on the closed page, so its file island shows the name as text, its Export menu leads
// with Copy link, and a dropped file is ignored. The view page with the flag on runs the viewer's steps (view.mjs, in
// support/view-scenario.ts). Ported from TestSingleFile and TestView in the old tests/test_browser.py (deleted, git history) (docs/plans/release-2.md D8).
// Each test opens a fresh page and runs the page's scenario on it (the old scenario alert.mjs (deleted, git history), closed.mjs and view.mjs):
// the steps are recorded as the driver recorded them, the goldens are the same files (tests/fixtures/browser/<page>/steps.json),
// and the layout is read at the desktop and a phone width and checked with the rules the Python test had. The waits are the
// checks themselves (expect.poll and locator assertions).
import { expect, type Page } from "@playwright/test";
import { type PageName, pageUrl } from "./run-state";
import { COUNTERS, settle } from "./support/gl-counters";
import { expectGolden, record, type Step } from "./support/golden";
import { layoutFailures, measureLayout, openExportMenu } from "./support/layout";
import { test as base } from "./support/test";
import { alertText } from "./support/text";
import { runViewScenario } from "./support/view-scenario";
import { type TestWindow } from "./support/viewer-hooks";

// The two pages of the class: the single-file page with the open-other-files flag on (its drops and New tab need it), and
// the same file with the flag off (the default).
const VIEW_DROP: PageName = "view-drop";
const VIEW_CLOSED: PageName = "view-closed";
const VIEW_STISHOVITE: PageName = "view-stishovite";
const SINGLE_FILE_PAGES: PageName[] = [VIEW_DROP, VIEW_CLOSED];

// The counters the page exposes (support/gl-counters.ts), read by openPage's first-render wait.
type CounterWindow = TestWindow & { __gl?: { clear: number; draw: number } };

// The page, as the viewer's own hooks and DOM show it. Each test opens its page through openPage; the fixture fails the test
// when the page threw an error.
const test = base.extend({
  page: async ({ page }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => {
      (window as TestWindow).__gemmyTest = true;
    });
    await page.addInitScript(COUNTERS);
    await use(page);
    expect(errors, "page errors").toEqual([]);
  },
});
test.use({ colorScheme: "light", viewport: { width: 1280, height: 800 } });

// The drop folder of the run (global-setup.ts writes it beside the pages): the files a drop names are fetched from it.
function dropBase(): string {
  return new URL("drop/", pageUrl(VIEW_DROP)).href;
}

// Opens a page and waits for its first render: a draw, the zoom readout, the reveal (the booting class is gone and the fonts
// are in), then the page is settled.
async function openPage(page: Page, name: PageName): Promise<void> {
  await page.goto(pageUrl(name));
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          ((window as CounterWindow).__gl?.draw ?? 0) > 0 &&
          (document.getElementById("zoom-level")?.textContent ?? "") !== "" &&
          !document.body.classList.contains("booting") &&
          document.fonts.status === "loaded",
      ),
    )
    .toBe(true);
  await settle(page);
}

// Drops files on the window as the browser does: each name is fetched from the run's drop folder and becomes a File.
async function dropFiles(page: Page, names: string[]): Promise<void> {
  await page.evaluate(
    async ({ names, base }) => {
      const transfer = new DataTransfer();
      for (const name of names) {
        const text = await (await fetch(new URL(name, base))).text();
        transfer.items.add(new File([text], name, { type: "text/plain" }));
      }
      window.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
    },
    { names, base: dropBase() },
  );
}

// The alert scenario (the old alert.mjs): a drop of a structure on the single-file page, which cannot compile it. Then a
// fresh load of the page, as a user sees it, so the layout is read after the card covers the page.
async function alertScenario(page: Page): Promise<Step[]> {
  const steps: Step[] = [];
  await record(
    page,
    steps,
    "drop-structure",
    async () => {
      await dropFiles(page, ["POSCAR"]);
      await expect(page.locator('#home [role="alert"]')).toHaveCount(1);
    },
    async () => ({ alert: await alertText(page) }),
  );
  await page.goto(pageUrl(VIEW_DROP));
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          ((window as CounterWindow).__gl?.clear ?? 0) > 0 && document.getElementById("zoom-level")?.textContent !== "",
      ),
    )
    .toBe(true);
  await settle(page);
  return steps;
}

// The closed scenario (the old closed.mjs): the page with the open-other-files flag off. Its file island shows the name as
// text, its Export menu leads with Copy link, and a dropped file is ignored (no file added, no alert, no outline).
async function closedScenario(page: Page): Promise<Step[]> {
  const steps: Step[] = [];
  await record(page, steps, "closed-file-island", null, async () => ({
    trigger: await page.evaluate(() => document.querySelector('[data-testid="file-trigger"]') !== null),
    menu: await page.evaluate(() => document.getElementById("file-island")?.dataset.menu ?? null),
    title: await page.evaluate(() => document.querySelector('[data-testid="page-title"]')?.textContent ?? null),
    plus: await page.evaluate(() => document.querySelector('[data-testid="new-tab-button"]') !== null),
  }));
  await record(page, steps, "closed-menu", () => openExportMenu(page));
  await record(
    page,
    steps,
    "closed-drop",
    () => dropFiles(page, ["POSCAR", "config.toml"]),
    async () => ({
      files: await page.evaluate(() => Number(document.getElementById("file-island")?.dataset.files ?? 0)),
      alert: await alertText(page),
      outline: await page.evaluate(() => {
        // A drag over the page, as the browser would send it: the page's outline (body.dragging) must not appear.
        window.dispatchEvent(
          new DragEvent("dragover", { dataTransfer: new DataTransfer(), bubbles: true, cancelable: true }),
        );
        return document.body.classList.contains("dragging");
      }),
    }),
  );
  return steps;
}

// The scenario each page runs, by its name.
function scenarioOf(name: PageName): (page: Page) => Promise<Step[]> {
  return name === VIEW_DROP ? alertScenario : closedScenario;
}

function stepNamed(steps: Step[], name: string): Step {
  const found = steps.find((step) => step.name === name);
  if (found === undefined) throw new Error(`no step named ${name}`);
  return found;
}

// Looks up the steps the Export menu's items come from (closed-menu's menu is the item list).
function itemsOf(step: Step): string[] {
  const menu = step.menu as { items?: string[] } | null | undefined;
  if (typeof menu !== "object" || menu === null || menu.items === undefined) {
    throw new Error(`${step.name} has no menu items`);
  }
  return menu.items;
}

for (const name of SINGLE_FILE_PAGES) {
  test(`${name}: the export SVG has only colors SVG tools read`, async ({ page }) => {
    await openPage(page, name);
    const steps = await scenarioOf(name)(page);
    // The page's color tokens are oklch; the SVG export writes sRGB hex, which Inkscape and Illustrator read. These pages
    // record no SVG export, so the check holds over no steps.
    for (const step of steps) {
      if (step.svg !== undefined) {
        expect(step.svg).not.toContain("oklch(");
        expect(step.svg).not.toContain("color-mix(");
      }
    }
  });

  test(`${name}: the steps match the golden`, async ({ page }, testInfo) => {
    await openPage(page, name);
    const steps = await scenarioOf(name)(page);
    await expectGolden(page, testInfo, name, steps);
  });

  test(`${name}: the layout holds at the desktop and phone widths`, async ({ page }) => {
    await openPage(page, name);
    await scenarioOf(name)(page);
    const layout = await measureLayout(page);
    expect(layoutFailures(layout)).toEqual([]);
  });
}

// The view page with the flag on runs the viewer's steps (support/view-scenario.ts): its golden and its layout.
test(`${VIEW_STISHOVITE}: the steps match the golden`, async ({ page }, testInfo) => {
  await openPage(page, VIEW_STISHOVITE);
  const steps: Step[] = [];
  await runViewScenario(page, steps);
  await expectGolden(page, testInfo, VIEW_STISHOVITE, steps);
});

test(`${VIEW_STISHOVITE}: the layout holds at the desktop and phone widths`, async ({ page }) => {
  await openPage(page, VIEW_STISHOVITE);
  await runViewScenario(page, []);
  expect(layoutFailures(await measureLayout(page))).toEqual([]);
});

test("the single-file page says it cannot compile a structure", async ({ page }) => {
  await openPage(page, VIEW_DROP);
  const steps = await alertScenario(page);
  const alert = stepNamed(steps, "drop-structure").alert;
  expect(alert).toBeTruthy();
  expect(alert).toContain("cannot compile structures");
});

test("with the open-other-files flag off, one file is its name as text", async ({ page }) => {
  await openPage(page, VIEW_CLOSED);
  const island = stepNamed(await closedScenario(page), "closed-file-island");
  expect(island.trigger, "the island shows a menu with the flag off").toBe(false);
  expect(island.menu).toBe("false");
  expect(island.plus, "the New tab plus shows with the flag off").toBe(false);
  expect(island.title, "the file's name is not shown as text").toBeTruthy();
});

test("with the open-other-files flag off, the export menu leads with copy link and has no new tab", async ({
  page,
}) => {
  await openPage(page, VIEW_CLOSED);
  const items = itemsOf(stepNamed(await closedScenario(page), "closed-menu"));
  expect(items[0]).toBe("Copy link");
  expect(items).not.toContain("New tab");
});

test("with the open-other-files flag off, a dropped file is ignored", async ({ page }) => {
  await openPage(page, VIEW_CLOSED);
  const steps = await closedScenario(page);
  const before = stepNamed(steps, "closed-file-island").files;
  const dropped = stepNamed(steps, "closed-drop");
  expect(dropped.files, "a dropped file added a file with the open flag off").toBe(before);
  expect(dropped.alert).toBeNull();
  expect(dropped.outline).toBe(false);
});
