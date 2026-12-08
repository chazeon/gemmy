// The drop flows of the front page and the single-file view (the "drops" group of the old tests/test_browser.py (deleted, git history), ported from
// the old scenario drops.mjs (deleted, git history) and view.mjs). Each test opens a fresh page and does its own drops; the steps that
// depend on each other stay in one test. The waits are expect.poll / toPass on the state the next check reads.
// The golden steps (support/golden.ts) are the whole drops scenario recorded in the old driver's order; the layout and the
// start cover are read with support/layout.ts. The counters are support/gl-counters.ts.
import { readFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { expect, type Page } from "@playwright/test";
import { dropPath, PAGES, type PageName, pageUrl } from "./run-state";
import { dropFiles, textFromDisk } from "./support/drop";
import { COUNTERS, type Counts, glCounts, settle } from "./support/gl-counters";
import { expectGolden, record, type Step } from "./support/golden";
import {
  coverFailures,
  jsClick,
  layoutFailures,
  measureLayout,
  mouseClick,
  openExportMenu,
  readStartCover,
} from "./support/layout";
import { svgObjects } from "./support/svg";
import { test as base } from "./support/test";
import { alertText } from "./support/text";
import { runViewScenario, SHOW_FOLDER, VIEW_CHECK, VIEW_ROW, WIDTH_BOX } from "./support/view-scenario";
import { type TestWindow } from "./support/viewer-hooks";

// Each wait polls the state it reads; a step may take a while (a compile in the page), so the wait is long.
const WAIT = { timeout: 30_000 };
base.describe.configure({ timeout: 180_000 });

// The axis triad's record over the start screen (the old driver (deleted, git history), STAGE_PROBE): each change of the scene, the
// triad's visibility or the stage's visibility is one entry.
const STAGE_PROBE = `(() => {
  window.__stage = [];
  let last = "";
  const sample = () => {
    const main = document.querySelector("main");
    const triad = document.getElementById("triad");
    if (!main || !triad) return;
    const stage = getComputedStyle(main);
    const shown = stage.visibility === "visible" && Number(stage.opacity) > 0
      && getComputedStyle(triad).visibility === "visible" && Number(getComputedStyle(triad).opacity) > 0;
    const scene = document.documentElement.dataset.scene ?? null;
    const key = JSON.stringify([scene, shown, stage.visibility]);
    if (key === last) return;
    last = key;
    window.__stage.push({ scene, triadShown: shown, stageVisibility: stage.visibility });
  };
  const loop = () => { sample(); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  setInterval(sample, 100);
})();`;

interface Counted extends TestWindow {
  __gl: { clear: number; draw: number; instances: number };
  __stage?: { scene: string | null; triadShown: boolean; stageVisibility: string }[];
}

interface Toast {
  shown: boolean;
  title: string;
  detail: string | null;
  actions: string[];
}

interface Prompt {
  form: boolean;
  prompt: string | null;
  focus: string | null;
  box: string | null;
  savedShown: boolean;
}

// The page's test flag and the counters are set before the page loads. The file's own scene is the first file; the start
// screen is the page's first file on a card page.
async function open(page: Page, name: PageName, options: { stage?: boolean } = {}): Promise<void> {
  await page.addInitScript(() => {
    (window as TestWindow).__gemmyTest = true;
  });
  await page.addInitScript(COUNTERS);
  if (options.stage === true) await page.addInitScript(STAGE_PROBE);
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(pageUrl(name));
  if (PAGES[name].card !== null) {
    // The start screen's thumbnails are in, and the page has revealed.
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              document.querySelectorAll("#examples-grid .example").length > 0 &&
              document.querySelectorAll("#examples-grid .thumb img").length ===
                document.querySelectorAll("#examples-grid .example").length,
          ),
        WAIT,
      )
      .toBe(true);
  }
  await expect(page.locator("html")).toHaveAttribute("data-ready", "");
  await expect(page.locator("body")).not.toHaveClass(/booting/);
  if (PAGES[name].card === null) {
    // A page with a scene: its first render (the draw calls and the zoom readout).
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              (window as unknown as Counted).__gl.draw > 0 && document.getElementById("zoom-level")?.textContent !== "",
          ),
        WAIT,
      )
      .toBe(true);
    await settle(page);
  }
}

// The start screen's example card opens its structure (the page's only file), titled by the structure's file.
async function openCard(page: Page): Promise<void> {
  await page.locator('[data-example="stishovite"]').click();
  await expect(page).toHaveTitle(/^gemmy: /, WAIT);
  await expect.poll(() => glCounts(page).then((c) => c.clear), WAIT).toBeGreaterThan(0);
  await settle(page);
}

// The draws one step makes: the page settles, the action runs, the page settles, and the counters' change is returned.
async function measure(page: Page, action: () => Promise<void>): Promise<Counts> {
  await settle(page);
  const before = await glCounts(page);
  await action();
  await settle(page);
  const after = await glCounts(page);
  return { clear: after.clear - before.clear, draw: after.draw - before.draw };
}

// The New tab button: a drop followed by its press (the switch while a file loads) is done in the same task.
const NEW_TAB_BUTTON = '[data-testid="new-tab-button"]';

// Drops files on the window as the browser does. Each key is a drop file of the run (dropPath), read as text and named as
// `names` says (default: its base name). With clickAfter, that element is clicked in the same task as the drop.
async function drop(
  page: Page,
  keys: string[],
  names: string[] = keys.map((key) => path.posix.basename(key)),
  clickAfter?: string,
): Promise<void> {
  await dropFiles(
    page,
    keys.map((key, i) => textFromDisk(names[i], dropPath(key))),
    clickAfter,
  );
}

// Drops one file that draws a scene: the draw counter must rise.
async function dropAndDraw(page: Page, keys: string[], names?: string[]): Promise<void> {
  const before = (await glCounts(page)).draw;
  await drop(page, keys, names);
  await expect.poll(async () => (await glCounts(page)).draw, WAIT).toBeGreaterThan(before);
}

// The name of the current file: the file island's trigger, or the page's title when the island shows it as text.
const fileName = (page: Page): Promise<string | null> =>
  page.evaluate(
    () =>
      document.querySelector('[data-testid="file-trigger"]')?.textContent?.trim() ??
      document.querySelector('[data-testid="page-title"]')?.textContent ??
      null,
  );

const fileCount = (page: Page): Promise<number> =>
  page.evaluate(() => Number(document.getElementById("file-island")?.dataset.files));

// A drop of a file, and the wait for the file island to count `count` files and show the file's name.
async function dropScene(page: Page, key: string, name: string, count: number): Promise<void> {
  await drop(page, [key], [name]);
  await expect.poll(() => fileCount(page), WAIT).toBe(count);
  await expect.poll(() => fileName(page), WAIT).toBe(name);
}

// The file menu, opened by a press on its trigger (Radix opens its menus on the press, not on the click).
async function openFiles(page: Page): Promise<void> {
  await page.evaluate(() =>
    document
      .querySelector('[data-testid="file-trigger"]')
      ?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" })),
  );
  await expect(page.locator("#file-panel")).toHaveCount(1, WAIT);
}

async function closeFiles(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  await expect(page.locator("#file-panel")).toHaveCount(0, WAIT);
}

// The file menu's items, read with the menu open, then shut.
async function menuItems(page: Page): Promise<{ label: string; checked: boolean }[]> {
  await openFiles(page);
  const items = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('#file-panel [data-testid="file-item"]')].map((el) => ({
      label: el.dataset.label ?? "",
      checked: el.getAttribute("aria-current") === "true",
    })),
  );
  await closeFiles(page);
  return items;
}

// A file picked from the menu.
async function pickFile(page: Page, label: string): Promise<void> {
  await openFiles(page);
  await page
    .locator(`[data-testid="file-item"][data-label=${JSON.stringify(label)}]`)
    .evaluate((el: HTMLElement) => el.click());
}

// The start screen: the New tab press of the main menu, or of the "+" while no start tab exists.
async function openStart(page: Page): Promise<void> {
  await page.evaluate(() => document.querySelector<HTMLElement>('[data-testid="new-tab-button"]')?.click());
  await expect(page).toHaveTitle("gemmy", WAIT);
}

const plusShown = (page: Page): Promise<boolean> =>
  page.evaluate(() => !!document.querySelector('[data-testid="new-tab-button"]'));

// The message line: shown while the element is there; its actions are the buttons inside it.
const toast = (page: Page): Promise<Toast> =>
  page.evaluate(() => {
    const line = document.getElementById("message");
    const buttons = line ? [...line.querySelectorAll("button")] : [];
    return {
      shown: line !== null,
      title: line?.querySelector('[data-part="title"]')?.textContent ?? "",
      detail: line?.querySelector('[data-part="detail"]')?.textContent ?? null,
      actions: buttons.map((button) => button.textContent ?? ""),
    };
  });

// The type form (the card the file asks with): its state.
const prompt = (page: Page): Promise<Prompt> =>
  page.evaluate(() => {
    const card = document.querySelector('[data-testid="type-map"]');
    const label = card
      ? (document.getElementById(card.getAttribute("aria-labelledby") ?? "")?.textContent ?? null)
      : null;
    const box = document.getElementById("type-list") as HTMLInputElement | null;
    return {
      form: card !== null,
      prompt: label,
      focus: document.activeElement?.id ?? null,
      box: box ? box.value : null,
      savedShown: !!document.querySelector('[data-testid="type-saved"]'),
    };
  });

const formShown = async (page: Page): Promise<boolean> => (await prompt(page)).form;

// The type list in the form's box, typed as a user does.
async function typeList(page: Page, text: string): Promise<void> {
  await page.locator("#type-list").fill(text);
}

// Applies the form: the Apply button waits to be enabled, so the press is the wait.
async function apply(page: Page): Promise<void> {
  await page.locator('[data-testid="type-apply"]').click();
}

// The form's type chips (one per unresolved type): the type, its name when named, and its atom count.
const chips = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="type-map"] [data-slot="badge"]')].map((el) => el.textContent ?? ""),
  );

// A saved map: the form's Saved menu, and its submenu's Use. A map's submenu opens from its item by the arrow key Radix uses.
async function usePreset(page: Page, name: string): Promise<void> {
  await page.locator('[data-testid="type-saved"]').click();
  await expect(page.locator('[role="menu"]').first()).toBeVisible(WAIT);
  await page.evaluate((itemName) => {
    const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (el) => el.textContent?.trim() === itemName,
    );
    if (!item) throw new Error(`no saved map named ${itemName}`);
    item.focus();
    item.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", code: "ArrowRight", keyCode: 39, bubbles: true }),
    );
  }, name);
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          [...document.querySelectorAll('[role="menuitem"]')].some((el) => el.textContent?.trim() === "Use"),
        ),
      WAIT,
    )
    .toBe(true);
  await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
      .find((el) => el.textContent?.trim() === "Use")
      ?.click(),
  );
}

// The two-types dump's map (Na, Cl) is saved by the form: the first use of a LAMMPS file without type names.
async function saveTwoTypes(page: Page): Promise<void> {
  await drop(page, ["two-types.dump"]);
  await expect.poll(() => formShown(page), WAIT).toBe(true);
  await typeList(page, "Na, Cl");
  await apply(page);
  await expect.poll(() => formShown(page), WAIT).toBe(false);
}

// The masses map (Mg, O) is saved by the form on the masses-types file.
async function saveMasses(page: Page): Promise<void> {
  await drop(page, ["masses-types.data"]);
  await expect.poll(() => formShown(page), WAIT).toBe(true);
  await typeList(page, "Mg, O");
  await apply(page);
  await expect.poll(() => formShown(page), WAIT).toBe(false);
}

// The View section's values as the panel shows them: the four checks, and the outline width's number box.
interface ViewValues {
  checks: Record<string, boolean | null>;
  width: string | null;
}
const viewValues = (page: Page): Promise<ViewValues> =>
  page.evaluate(`(() => {
    const checks = { ${["Atoms", "Outlines", "Unit cell", "Display box"]
      .map((label) => `${JSON.stringify(label)}: ${VIEW_CHECK(label)}?.checked ?? null`)
      .join(", ")} };
    const width = ${WIDTH_BOX};
    return { checks, width: width ? width.value : null };
  })()`);

async function openViewSection(page: Page): Promise<void> {
  if (!(await page.evaluate(`!!${VIEW_ROW("Outlines")}`))) {
    await page.locator("#inspector-tab").click();
    await expect.poll(() => page.evaluate(`!!${VIEW_ROW("Outlines")}`), WAIT).toBe(true);
  }
}

async function openShowFolder(page: Page): Promise<void> {
  if (!(await page.evaluate(`!!${SHOW_FOLDER}?.classList.contains("tp-fldv-expanded")`))) {
    await page.evaluate(`${SHOW_FOLDER}.querySelector(":scope > .tp-fldv_b").click()`);
    await expect.poll(() => page.evaluate(`!!${SHOW_FOLDER}?.classList.contains("tp-fldv-expanded")`), WAIT).toBe(true);
  }
}

// The view's position and readout, which the page keeps for each file (docs/ui.md, rule 2).
interface ViewPosition {
  zoom: string | null;
  info: string | null;
}
const viewPosition = (page: Page): Promise<ViewPosition> =>
  page.evaluate(() => ({
    zoom: document.getElementById("zoom-level")?.textContent ?? null,
    info: document.getElementById("info-body")?.textContent ?? null,
  }));

// A file of the page's menu, by its place: the page's own file, then the dropped ones.
const SCENE = "scene.json";
const SECOND = "dropped-ice-ih.json";
const THIRD = "third-ice-ih.json";

// The "test" fixture: the page's errors are checked at the end of each test.
const test = base.extend({
  page: async ({ page }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await use(page);
    expect(errors, "page errors").toEqual([]);
  },
});

// ---- The start screen ------------------------------------------------------------------------------------------------

for (const name of ["site-front", "site-drop", "site-panel", "site-example"] as const) {
  test(`the axis triad is never shown on the start screen (${name})`, async ({ page }) => {
    await open(page, name, { stage: true });
    await openCard(page);
    // The New tab from the scene, after the card's record. The record's timer samples the page while it is idle; the wait
    // is for the record to show the start screen after the scene.
    await page.evaluate(() => document.querySelector<HTMLElement>('[data-testid="new-tab-button"]')?.click());
    const stage = (): Promise<Counted["__stage"]> => page.evaluate(() => (window as unknown as Counted).__stage);
    await expect
      .poll(async () => {
        const entries = (await stage()) ?? [];
        const first = entries.findIndex((entry) => entry.scene === "shown");
        return first >= 0 && entries.slice(first).some((entry) => entry.scene === "none");
      }, WAIT)
      .toBe(true);
    const entries = (await stage()) ?? [];
    const firstShown = entries.findIndex((entry) => entry.scene === "shown");
    expect(firstShown, "the record never saw a scene shown").toBeGreaterThanOrEqual(0);
    expect(
      entries.slice(0, firstShown).some((entry) => entry.scene === "none"),
      "the record missed the start screen",
    ).toBe(true);
    expect(
      entries.slice(firstShown).some((entry) => entry.scene === "none"),
      "the record missed the New tab",
    ).toBe(true);
    const shown = entries.filter((entry) => entry.scene === "none" && entry.triadShown);
    expect(shown, "the axis triad was shown on the start screen").toEqual([]);
  });
}

// The export's colors: every object of the SVG export has an RGB color (each channel from 0 to 1), which SVG tools read as
// fills. The objects are read through the page's hook; the export's document is not searched for color strings.
async function expectRgbColors(page: Page): Promise<void> {
  const svg = await svgObjects(page);
  expect(svg.objects.length).toBeGreaterThan(0);
  const notRgb = svg.objects.filter(
    (object) => object.color === null || object.color.some((channel) => channel < 0 || channel > 1),
  );
  expect(notRgb.length, "objects without an RGB color").toBe(0);
}

test("the single-file viewer opens a multi-member scene.json.gz", async ({ page }) => {
  await open(page, "view-stishovite");
  const scene = readFileSync(dropPath("scene.json"));
  const split = Math.floor(scene.length / 2);
  const gzip = Buffer.concat([gzipSync(scene.subarray(0, split)), gzipSync(scene.subarray(split))]);
  const name = "joined.scene.json.gz";
  await dropFiles(page, [{ kind: "bytes", name, base64: gzip.toString("base64") }]);
  await expect.poll(() => fileName(page), WAIT).toBe(name);
});

test("the exported SVG has only colors SVG tools read (SVG export of the view page)", async ({ page }) => {
  await open(page, "view-stishovite");
  await expectRgbColors(page);
});

test("the exported SVG of the hosted site's card has only colors SVG tools read", async ({ page }) => {
  await open(page, "site-front");
  await openCard(page);
  await expectRgbColors(page);
});

// The page's run as the driver made it (the old driver (deleted, git history), runPage): the start screen is recorded, its cover is read, the
// card opens its example, then the scenario's drops are recorded. The golden and the layout are read from this run.
async function runDropsPage(page: Page): Promise<Step[]> {
  await open(page, "site-drop");
  const steps: Step[] = [];
  await record(page, steps, "home", null);
  await readStartCover(page);
  await record(page, steps, "open-card", () => openCardOf(page));
  await dropsScenario(page, steps);
  return steps;
}

// The card's example opens: its title is the structure's file, and its scene draws.
async function openCardOf(page: Page): Promise<void> {
  await jsClick(page, '[data-example="stishovite"]');
  await expect(page).toHaveTitle(/^gemmy: /, WAIT);
  await expect.poll(async () => (await glCounts(page)).clear, WAIT).toBeGreaterThan(0);
}

test("the page steps match their golden (steps.json, renderer.txt)", async ({ page }, testInfo) => {
  const steps = await runDropsPage(page);
  await expectGolden(page, testInfo, "site-drop", steps);
});

// The hosted front page: the start screen, its card opens the stishovite example, then the viewer's steps (view.mjs).
async function runFrontPage(page: Page): Promise<Step[]> {
  await open(page, "site-front");
  const steps: Step[] = [];
  await record(page, steps, "home", null);
  await readStartCover(page);
  await record(page, steps, "open-card", () => openCardOf(page));
  await runViewScenario(page, steps);
  return steps;
}

test("site-front: the steps match the golden (steps.json, renderer.txt)", async ({ page }, testInfo) => {
  const steps = await runFrontPage(page);
  await expectGolden(page, testInfo, "site-front", steps);
});

test("site-front: the layout is within its tolerances (desktop and phone)", async ({ page }) => {
  await runFrontPage(page);
  expect(layoutFailures(await measureLayout(page))).toEqual([]);
});

test("the page layout is within its tolerances (desktop and phone)", async ({ page }) => {
  await runDropsPage(page);
  expect(layoutFailures(await measureLayout(page))).toEqual([]);
});

// ---- The drops scenario (the old scenario drops.mjs (deleted, git history)), each drop a recorded step in the driver's order ------------------

type Extra = () => Promise<Record<string, unknown>>;

// The Tab presses a keyboard user makes to reach the toast's button, at most.
const MAX_TAB_PRESSES = 400;
const TYPE_LIST = "Na, Cl";
const MASSES_LIST = "Mg, O";
const APPLY = '[data-testid="type-apply"]';
const NEW_TAB = '[data-testid="new-tab-button"]';
const CHANGE_BUTTON = '[aria-label="Choose another file"]';
const TOAST_ACTION = "#message .message-action";

const drawCount = async (page: Page): Promise<number> => (await glCounts(page)).draw;

// The type form's first problem line and its Apply state (null when the form has none to show).
const problemText = (page: Page): Promise<string | null> =>
  page.evaluate(() => {
    const id = document.getElementById("type-list")?.getAttribute("aria-describedby");
    return id ? (document.getElementById(id)?.textContent ?? null) : null;
  });
const applyDisabled = (page: Page): Promise<boolean | null> =>
  page.evaluate(() => document.querySelector<HTMLButtonElement>('[data-testid="type-apply"]')?.disabled ?? null);
const promptAlert = (page: Page): Promise<string | null> =>
  page.evaluate(() => document.querySelector('[data-testid="type-map"] [role="alert"]')?.textContent ?? null);
const fileRowShown = (page: Page): Promise<boolean> =>
  page.evaluate(() => !!document.querySelector('#home [data-testid="file-row"]'));
const fileRowText = (page: Page): Promise<string | null> =>
  page.evaluate(() => document.querySelector('#home [data-testid="file-row"]')?.textContent ?? null);
const toastActionCount = (page: Page): Promise<number> => page.locator(TOAST_ACTION).count();
const messageText = (page: Page): Promise<string> =>
  page.evaluate(() => document.querySelector("#message")?.textContent ?? "");
const focusInToast = (page: Page): Promise<boolean> =>
  page.evaluate(() => !!document.activeElement?.closest("#message"));
const focusInStart = (page: Page): Promise<boolean> => page.evaluate(() => !!document.activeElement?.closest("#home"));
const focusOnTrigger = (page: Page): Promise<string | null> =>
  page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid ?? null);

// The file menu's labels (read with the menu open), and the checked rows; the menu is shut after.
async function listFiles(page: Page): Promise<{ items: (string | undefined)[]; checked: number }> {
  await openFiles(page);
  const list = await page.evaluate(() => ({
    items: [...document.querySelectorAll<HTMLElement>('[data-testid="file-item"]')].map((el) => el.dataset.label),
    checked: document.querySelectorAll('#file-panel [data-testid="file-item"][aria-current="true"]').length,
  }));
  await closeFiles(page);
  return list;
}

// The first file of the menu that is not the New tab (the label), with the menu open.
const otherFileLabel = (page: Page): Promise<string | undefined> =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[data-testid="file-item"]')]
      .map((el) => el.dataset.label)
      .find((label) => label !== "New tab"),
  );

// A file chosen from the menu that is open: its item is clicked.
async function chooseOtherFile(page: Page): Promise<void> {
  const label = await otherFileLabel(page);
  if (label === undefined) throw new Error("no file other than the New tab");
  await jsClick(page, `[data-testid="file-item"][data-label=${JSON.stringify(label)}]`);
}

// The start-screen reads of the New tab steps: the file count, the "+" and the file's name.
const startReads = async (page: Page): Promise<Record<string, unknown>> => ({
  files: await fileCount(page),
  plus: await plusShown(page),
  title: await fileName(page),
});

// The Tab presses until the focus is on the toast's action (the keyboard user's way to Undo), then Enter presses it.
async function tabToToastAction(page: Page): Promise<void> {
  for (let presses = 0; presses < MAX_TAB_PRESSES; presses++) {
    if (await focusInToast(page)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("Tab did not reach the toast's action");
}

// A file that is not a presets file, imported as one: the form says why.
async function importBadPresets(page: Page): Promise<void> {
  await page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>('[data-testid="type-map"] input[type="file"]');
    if (!input) throw new Error("no presets input");
    const transfer = new DataTransfer();
    transfer.items.add(new File(['{"format": "nope"}'], "bad.presets.json", { type: "application/json" }));
    input.files = transfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function dropsScenario(page: Page, steps: Step[]): Promise<void> {
  const rec = (name: string, action: (() => Promise<void>) | null, extra?: Extra) =>
    record(page, steps, name, action, extra ?? null);
  // A step's drop draws: the draw counter rises past its value before the drop.
  const drawsRise = async (before: number) => {
    await expect.poll(() => drawCount(page), WAIT).toBeGreaterThan(before);
  };
  const formClosed = () => expect.poll(() => formShown(page), WAIT).toBe(false);
  const formOpen = () => expect.poll(() => formShown(page), WAIT).toBe(true);

  await rec(
    "drop-poscar",
    async () => {
      const before = await drawCount(page);
      await drop(page, ["POSCAR"]);
      await drawsRise(before);
    },
    async () => ({ alert: await alertText(page) }),
  );
  await rec(
    "drop-poscar-config",
    async () => {
      const before = await drawCount(page);
      await drop(page, ["POSCAR", "config.toml"]);
      await drawsRise(before);
    },
    async () => ({ alert: await alertText(page) }),
  );
  await rec(
    "drop-lammps-form",
    async () => {
      await drop(page, ["two-types.dump"]);
      await formOpen();
    },
    async () => ({
      form: await formShown(page),
      alert: await alertText(page),
      chips: await chips(page),
      row: await fileRowShown(page),
      rowText: await fileRowText(page),
    }),
  );
  await rec(
    "type-form-apply",
    async () => {
      const before = await drawCount(page);
      await typeList(page, TYPE_LIST);
      await expect(page.locator(APPLY)).toBeEnabled(WAIT);
      await jsClick(page, APPLY);
      await drawsRise(before);
    },
    async () => ({ form: await formShown(page), alert: await alertText(page) }),
  );

  // A file with only type ids: the saved map is suggested in the form, and nothing is applied by itself.
  await rec(
    "drop-lammps-preset",
    async () => {
      await drop(page, ["second-types.dump"]);
      await formOpen();
    },
    async () => ({ ...(await prompt(page)), toast: await toast(page) }),
  );
  // The saved map's Use fills the box with its list; Apply reads the file with it.
  await rec(
    "preset-use",
    async () => {
      await typeList(page, "Fe, O");
      await usePreset(page, "two-types.dump");
      await expect.poll(async () => (await prompt(page)).box, WAIT).toBe("Na, Cl");
    },
    async () => ({ box: (await prompt(page)).box }),
  );
  await rec(
    "preset-apply",
    async () => {
      const before = await drawCount(page);
      await jsClick(page, APPLY);
      await formClosed();
      await drawsRise(before);
    },
    async () => ({ form: await formShown(page), toast: await toast(page) }),
  );

  // An informative file (masses): a LAMMPS file with masses and no type names asks for its map once.
  await rec(
    "drop-masses-form",
    async () => {
      await drop(page, ["masses-types.data"]);
      await formOpen();
    },
    async () => ({ ...(await prompt(page)) }),
  );
  await rec(
    "masses-apply",
    async () => {
      const before = await drawCount(page);
      await typeList(page, MASSES_LIST);
      await expect(page.locator(APPLY)).toBeEnabled(WAIT);
      await jsClick(page, APPLY);
      await formClosed();
      await drawsRise(before);
    },
    async () => ({ form: await formShown(page) }),
  );

  // Its saved map applies to the next file with the same masses, with a toast that offers Undo.
  await rec(
    "drop-masses-auto",
    async () => {
      const before = await drawCount(page);
      await drop(page, ["masses-auto.data"]);
      await expect.poll(() => toastActionCount(page), WAIT).toBeGreaterThan(0);
      await drawsRise(before);
    },
    async () => ({ form: await formShown(page), alert: await alertText(page), toast: await toast(page) }),
  );

  // Undo by a pointer click: the file's map is asked again, in the form.
  await rec(
    "undo-pointer",
    async () => {
      await mouseClick(page, TOAST_ACTION);
      await formOpen();
    },
    async () => ({ ...(await prompt(page)), toast: await toast(page) }),
  );

  // The next load of the tab does not apply the saved map: the tab is left and opened again, and the form opens.
  await rec(
    "switch-to-start",
    async () => {
      await openStart(page);
      await formClosed();
    },
    async () => ({ form: await formShown(page), toast: await toast(page) }),
  );
  await rec(
    "switch-back-asks",
    async () => {
      await pickFile(page, "masses-auto.data");
      await formOpen();
    },
    async () => ({ ...(await prompt(page)), toast: await toast(page) }),
  );

  // Undo by the keyboard: a second file applies, and Tab reaches the toast's button, where Enter presses it.
  await rec(
    "drop-masses-third",
    async () => {
      const before = await drawCount(page);
      await drop(page, ["masses-third.data"]);
      await expect.poll(() => toastActionCount(page), WAIT).toBeGreaterThan(0);
      await drawsRise(before);
    },
    async () => ({ toast: await toast(page) }),
  );
  await rec(
    "undo-keyboard",
    async () => {
      await tabToToastAction(page);
      await page.keyboard.press("Enter");
      await formOpen();
    },
    async () => ({ ...(await prompt(page)), toast: await toast(page) }),
  );

  // A toast expires with a tab switch: the switch clears the note and its action.
  await rec(
    "drop-masses-fourth",
    async () => {
      const before = await drawCount(page);
      await drop(page, ["masses-fourth.data"]);
      await expect.poll(() => toastActionCount(page), WAIT).toBeGreaterThan(0);
      await drawsRise(before);
    },
    async () => ({ toast: await toast(page) }),
  );
  await rec(
    "switch-expires-toast",
    async () => {
      await openStart(page);
      await expect.poll(() => toastActionCount(page), WAIT).toBe(0);
    },
    async () => ({ toast: await toast(page) }),
  );

  // The toast shows once per load: the tab is opened again with its scene already loaded, and no toast comes back.
  await rec(
    "switch-back-once",
    async () => {
      await pickFile(page, "masses-fourth.data");
      await expect.poll(() => fileName(page), WAIT).toBe("masses-fourth.data");
    },
    async () => ({ toast: await toast(page) }),
  );

  // A second note replaces the first's action: the toast names the second file, with its own Undo.
  await rec(
    "second-note",
    async () => {
      // Each file's scene is drawn before the next is dropped: a scene that is replaced before its frame draws is not drawn.
      const beforeFifth = await drawCount(page);
      await drop(page, ["masses-fifth.data"]);
      await expect
        .poll(async () => (await toastActionCount(page)) > 0 && (await fileName(page)) === "masses-fifth.data", WAIT)
        .toBe(true);
      await drawsRise(beforeFifth);
      await drop(page, ["masses-sixth.data"]);
      await expect
        .poll(
          async () =>
            (await fileName(page)) === "masses-sixth.data" && (await messageText(page)).includes("masses-sixth.data"),
          WAIT,
        )
        .toBe(true);
    },
    async () => ({ toast: await toast(page) }),
  );

  // The form's own checks: an import that is not a presets file, and a label that names no element.
  await rec(
    "drop-two-types-again",
    async () => {
      await drop(page, ["two-types.dump"]);
      await formOpen();
    },
    async () => ({ ...(await prompt(page)) }),
  );
  await rec(
    "import-bad",
    async () => {
      await importBadPresets(page);
      await expect.poll(() => promptAlert(page), WAIT).not.toBeNull();
    },
    async () => ({ alert: await promptAlert(page), savedShown: (await prompt(page)).savedShown }),
  );
  await rec(
    "label-qq",
    async () => {
      await typeList(page, "Qq, Cl");
      await expect.poll(() => problemText(page), WAIT).not.toBeNull();
    },
    async () => ({
      problem: await problemText(page),
      applyDisabled: await applyDisabled(page),
      value: (await prompt(page)).box,
      savedShown: (await prompt(page)).savedShown,
    }),
  );
  await rec(
    "label-good-apply",
    async () => {
      await typeList(page, TYPE_LIST);
      await expect(page.locator(APPLY)).toBeEnabled(WAIT);
      await jsClick(page, APPLY);
      await formClosed();
    },
    async () => ({ form: await formShown(page) }),
  );

  // A POSCAR with its config named for it (POSCAR.toml): one structure tab, compiled with that config.
  await rec(
    "drop-poscar-pair",
    async () => {
      const before = await drawCount(page);
      await drop(page, ["POSCAR", "POSCAR.toml"]);
      await drawsRise(before);
    },
    async () => ({ alert: await alertText(page), toast: await toast(page) }),
  );

  // A scene among the sidecars is refused, and a config that does not read names its file first.
  await rec(
    "drop-scene-sidecar",
    async () => {
      await drop(page, ["POSCAR", "scene.json"]);
      await expect.poll(() => refusalShown(page), WAIT).toBe(true);
    },
    async () => ({ alert: await alertText(page), toast: await toast(page) }),
  );
  await rec(
    "drop-bad-config",
    async () => {
      await drop(page, ["POSCAR", "bad-config.toml"]);
      await expect.poll(() => refusalShown(page), WAIT).toBe(true);
    },
    async () => ({ alert: await alertText(page), toast: await toast(page) }),
  );

  // A switch while a structure loads: the file's tab is left before its scene shows, so the start screen stays.
  await rec(
    "switch-while-loading",
    async () => {
      await drop(page, ["POSCAR"], undefined, NEW_TAB_BUTTON);
      await expect(page).toHaveTitle("gemmy", WAIT);
    },
    async () => ({ alert: await alertText(page), toast: await toast(page) }),
  );
  // A switch clears the form too.
  await rec(
    "switch-clears-form",
    async () => {
      await drop(page, ["two-types.dump"]);
      await formOpen();
      await openStart(page);
      await formClosed();
    },
    async () => ({ form: await formShown(page) }),
  );
  // The page ends on a scene, which the layout is measured with (the start screen has no lens row).
  await rec(
    "drop-poscar-last",
    async () => {
      const before = await drawCount(page);
      await drop(page, ["POSCAR"]);
      await drawsRise(before);
    },
    async () => ({ alert: await alertText(page) }),
  );

  // A LAMMPS data file with many atoms of one type: the prompt's counts are grouped in thousands. The step cancels its
  // form (the file row's Change) and closes the file, so the steps after it keep the state they had.
  let filesBeforeCounts = 0;
  await rec(
    "drop-lammps-counts",
    async () => {
      filesBeforeCounts = await fileCount(page);
      await drop(page, ["counts-types.data"]);
      await formOpen();
    },
    async () => {
      const read = { form: await formShown(page), chips: await chips(page) };
      await jsClick(page, CHANGE_BUTTON);
      await formClosed();
      await openFiles(page);
      await jsClick(page, '[aria-label="Close counts-types.data"]');
      await expect.poll(() => fileCount(page), WAIT).toBe(filesBeforeCounts);
      return read;
    },
  );

  // New tab opens the start screen once: from the main menu, or the "+" while no start tab exists. A press of New tab
  // while a start tab is open switches to it and adds none, and the "+" is hidden while the start tab exists.
  await rec("new-tab-before", null, () => startReads(page));
  await rec(
    "new-tab-open",
    () => openStart(page),
    async () => ({
      ...(await startReads(page)),
      focusInStart: await focusInStart(page),
      ...(await listFiles(page)),
    }),
  );
  // New tab again, while it is the current view: the same start screen, no second one.
  await rec(
    "new-tab-pressed-again",
    () => openStart(page),
    () => startReads(page),
  );
  // The New tab is transient: switching to a file from the dropdown closes it, and the list has no New tab row.
  await rec(
    "new-tab-switched",
    async () => {
      await openFiles(page);
      await chooseOtherFile(page);
      await expect.poll(() => page.title(), WAIT).not.toBe("gemmy");
    },
    async () => ({ ...(await startReads(page)), ...(await listFiles(page)) }),
  );
  // With no New tab open, the "+" is back and opens one.
  await rec(
    "new-tab-plus",
    async () => {
      await jsClick(page, NEW_TAB);
      await expect(page).toHaveTitle("gemmy", WAIT);
    },
    () => startReads(page),
  );
  // Leaving the New tab for a file (picked from the list) closes it, and the "+" is back.
  await rec(
    "new-tab-closed",
    async () => {
      await openFiles(page);
      await chooseOtherFile(page);
      await expect.poll(() => page.title(), WAIT).not.toBe("gemmy");
    },
    async () => ({ ...(await startReads(page)), focusCurrent: await focusOnTrigger(page) }),
  );
  // One popup at a time: the file menu opens while the export menu is open, and the export menu shuts.
  await rec(
    "popup-one-at-a-time",
    async () => {
      await openExportMenu(page);
      await openFiles(page);
      await expect(page.locator("#export-panel")).toHaveCount(0, WAIT);
    },
    async () => {
      const state = {
        exportMenu: (await page.locator("#export-panel").count()) > 0,
        fileMenu: (await page.locator("#file-panel").count()) > 0,
      };
      await closeFiles(page);
      return state;
    },
  );

  // The file menu lists every open file, and the list fits the window: a long list scrolls inside the menu, and the menu
  // stays on the screen.
  await rec(
    "file-menu-long",
    () => openFiles(page),
    async () => {
      const menu = await page.evaluate(() => {
        const panel = document.getElementById("file-panel")?.getBoundingClientRect();
        return {
          items: document.querySelectorAll('[data-testid="file-item"]').length,
          files: Number(document.getElementById("file-island")?.dataset.files),
          fits: panel !== undefined && panel.top >= 0 && panel.bottom <= innerHeight,
        };
      });
      await closeFiles(page);
      return menu;
    },
  );
  // The page ends on a file again (the layout is read on a scene): the first file that is not the start screen.
  await rec(
    "back-to-file",
    async () => {
      await openFiles(page);
      await chooseOtherFile(page);
      await expect.poll(() => page.title(), WAIT).not.toBe("gemmy");
    },
    () => startReads(page),
  );
}

// The refusal or the config error of a drop shows as the start screen's alert or as the message line.
const refusalShown = (page: Page): Promise<boolean> =>
  page.evaluate(() => !!document.querySelector('#home [role="alert"]') || !!document.getElementById("message"));

test("the start screen covers the window at wide and phone widths", async ({ page }) => {
  await open(page, "site-drop");
  expect(coverFailures(await readStartCover(page))).toEqual([]);
});

test("a gallery card opens only its example structure", async ({ page }) => {
  await open(page, "site-front");
  // The front page opens on the start screen: its one file is the New tab.
  expect(await fileName(page)).toBe("New tab");
  expect(await fileCount(page)).toBe(1);
  await openCard(page);
  expect(await fileCount(page)).toBe(1);
  expect(await fileName(page)).toBe("POSCAR");
});

test("a dropped structure draws what the example draws", async ({ page }) => {
  // The POSCAR alone compiles with the defaults, so it draws. With its config it draws the example's scene exactly.
  await open(page, "site-drop");
  const alone = await measure(page, () => dropAndDraw(page, ["POSCAR"]));
  expect(alone.draw).toBeGreaterThan(0);
  expect(await alertText(page)).toBeNull();

  const card = await page.context().newPage();
  let example: Counts;
  try {
    await open(card, "site-front");
    example = await measure(card, () => openCard(card));
  } finally {
    await card.close();
  }
  const withConfig = await dropOnFreshPage(page, ["POSCAR", "config.toml"]);
  expect(withConfig.alert).toBeNull();
  expect(withConfig.draws).toEqual(example);
});

// A fresh site-drop page with these files dropped in one drop: the draws the drop makes, and the alert.
async function dropOnFreshPage(page: Page, keys: string[]): Promise<{ draws: Counts; alert: string | null }> {
  const other = await page.context().newPage();
  try {
    await open(other, "site-drop");
    const draws = await measure(other, () => dropAndDraw(other, keys));
    return { draws, alert: await alertText(other) };
  } finally {
    await other.close();
  }
}

// ---- LAMMPS type maps ------------------------------------------------------------------------------------------------

test("a LAMMPS file without types asks for them, and then shows", async ({ page }) => {
  await open(page, "site-drop");
  await drop(page, ["two-types.dump"]);
  await expect.poll(() => formShown(page), WAIT).toBe(true);
  // The Open card folds into its file row (the name, the size and the format's name), with the form under it.
  const row = page.locator('#home [data-testid="file-row"]');
  await expect(row).toHaveCount(1);
  const rowText = await row.textContent();
  expect(rowText).toContain("two-types.dump");
  expect(rowText).toContain("LAMMPS dump");
  await typeList(page, "Na, Cl");
  await dropAppliedWithDraw(page, () => apply(page));
  const applied = await prompt(page);
  expect(applied.form).toBe(false);
  expect(await fileName(page)).toBe("two-types.dump");
  expect(await alertText(page)).toBeNull();
});

async function dropAppliedWithDraw(page: Page, action: () => Promise<void>): Promise<void> {
  const before = (await glCounts(page)).draw;
  await action();
  await expect.poll(async () => (await glCounts(page)).draw, WAIT).toBeGreaterThan(before);
}

test("the prompt counts each type's atoms in the frame read", async ({ page }) => {
  await open(page, "site-drop");
  // A dump with one frame: two atoms of type 1 and one of type 2; the singular for one atom.
  await drop(page, ["two-types.dump"]);
  await expect.poll(() => chips(page), WAIT).toEqual(["1 · 2 atoms", "2 · 1 atom"]);
  // A data file: the count is grouped in thousands. Its types match the saved map (Na, Cl), so each chip carries the name.
  await saveTwoTypes(page);
  await drop(page, ["counts-types.data"]);
  await expect.poll(() => formShown(page), WAIT).toBe(true);
  await expect.poll(() => chips(page), WAIT).toEqual(["1 Na · 1,234 atoms", "2 Cl · 7 atoms"]);
});

test("a saved map is used by its button and applied with Apply", async ({ page }) => {
  await open(page, "site-drop");
  await saveTwoTypes(page);
  await drop(page, ["second-types.dump"]);
  await expect.poll(() => formShown(page), WAIT).toBe(true);
  await typeList(page, "Fe, O");
  await usePreset(page, "two-types.dump");
  await expect.poll(async () => (await prompt(page)).box, WAIT).toBe("Na, Cl");
  await apply(page);
  await expect.poll(() => formShown(page), WAIT).toBe(false);
  expect(await fileName(page)).toBe("second-types.dump");
});

test("Undo by a pointer click opens the form, and the next load asks again", async ({ page }) => {
  await open(page, "site-drop");
  await saveMasses(page);
  await drop(page, ["masses-auto.data"]);
  await expect.poll(async () => (await toast(page)).actions, WAIT).toEqual(["Undo"]);
  await page.locator("#message .message-action").click();
  await expect.poll(() => formShown(page), WAIT).toBe(true);
  const undone = await prompt(page);
  expect(undone.form).toBe(true);
  expect((await toast(page)).shown).toBe(false);
  // The tab is left and opened again: the form opens, the saved map is not applied.
  await openStart(page);
  await expect.poll(() => formShown(page), WAIT).toBe(false);
  await pickFile(page, "masses-auto.data");
  await expect.poll(() => formShown(page), WAIT).toBe(true);
  expect((await toast(page)).shown).toBe(false);
});

test("Undo by the keyboard reaches the button with Tab and presses it with Enter", async ({ page }) => {
  await open(page, "site-drop");
  await saveMasses(page);
  await drop(page, ["masses-third.data"]);
  await expect.poll(async () => (await toast(page)).actions, WAIT).toEqual(["Undo"]);
  // A keyboard user's Tab presses, at most 400, until the focus is on the toast's button.
  let reached = false;
  for (let presses = 0; presses < 400 && !reached; presses++) {
    reached = await page.evaluate(() => !!document.activeElement?.closest("#message"));
    if (!reached) await page.keyboard.press("Tab");
  }
  expect(reached, "Tab did not reach the toast's action").toBe(true);
  await page.keyboard.press("Enter");
  await expect.poll(() => formShown(page), WAIT).toBe(true);
  expect((await toast(page)).shown).toBe(false);
});

test("a toast expires with a tab switch", async ({ page }) => {
  await open(page, "site-drop");
  await saveMasses(page);
  await drop(page, ["masses-fourth.data"]);
  await expect.poll(async () => (await toast(page)).actions, WAIT).toEqual(["Undo"]);
  await openStart(page);
  // The switch clears the note and its action.
  await expect.poll(() => page.locator("#message .message-action").count(), WAIT).toBe(0);
  expect((await toast(page)).shown).toBe(false);
});

test("a toast shows once per load", async ({ page }) => {
  await open(page, "site-drop");
  await saveMasses(page);
  await drop(page, ["masses-fourth.data"]);
  await expect.poll(async () => (await toast(page)).actions, WAIT).toEqual(["Undo"]);
  await openStart(page);
  await expect.poll(() => page.locator("#message .message-action").count(), WAIT).toBe(0);
  // The tab is opened again with its scene already loaded: no toast comes back.
  await pickFile(page, "masses-fourth.data");
  await expect.poll(() => fileName(page), WAIT).toBe("masses-fourth.data");
  await settle(page);
  const back = await toast(page);
  expect(back.shown).toBe(false);
});

test("a bad presets import says why", async ({ page }) => {
  await open(page, "site-drop");
  await drop(page, ["two-types.dump"]);
  await expect.poll(() => formShown(page), WAIT).toBe(true);
  await page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>('[data-testid="type-map"] input[type="file"]');
    if (!input) throw new Error("no presets input");
    const transfer = new DataTransfer();
    transfer.items.add(new File(['{"format": "nope"}'], "bad.presets.json", { type: "application/json" }));
    input.files = transfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const alert = page.locator('[data-testid="type-map"] [role="alert"]');
  await expect(alert).toHaveCount(1, WAIT);
  expect(await alert.textContent()).toContain("not a gemmy type presets file");
});

test("a bad label keeps the form and saves nothing", async ({ page }) => {
  await open(page, "site-drop");
  await saveTwoTypes(page);
  await drop(page, ["two-types.dump"]);
  await expect.poll(() => formShown(page), WAIT).toBe(true);
  expect((await prompt(page)).savedShown).toBe(true);
  await typeList(page, "Qq, Cl");
  // The problems line is what the box is described by; it appears once the label is checked.
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const id = document.getElementById("type-list")?.getAttribute("aria-describedby");
          return id ? (document.getElementById(id)?.textContent ?? null) : null;
        }),
      WAIT,
    )
    .toBe("Qq is not an element");
  expect(await page.locator('[data-testid="type-apply"]').isDisabled()).toBe(true);
  expect(await page.locator("#type-list").inputValue()).toBe("Qq, Cl");
  expect((await prompt(page)).savedShown).toBe(true);
  // A good label applies and closes the form.
  await typeList(page, "Na, Cl");
  await apply(page);
  await expect.poll(() => formShown(page), WAIT).toBe(false);
});

test("a scene among the sidecars is refused", async ({ page }) => {
  await open(page, "site-drop");
  await drop(page, ["POSCAR", "scene.json"]);
  await expect.poll(async () => (await alertText(page)) !== null || (await toast(page)).shown, WAIT).toBe(true);
  const alert = await alertText(page);
  expect(alert).not.toBeNull();
  expect(alert?.startsWith("Could not load POSCAR:")).toBe(true);
  expect(alert).toContain("is a scene file");
});

test("a config error starts with the config file's name", async ({ page }) => {
  await open(page, "site-drop");
  await drop(page, ["POSCAR", "bad-config.toml"]);
  await expect.poll(async () => (await alertText(page)) !== null || (await toast(page)).shown, WAIT).toBe(true);
  const alert = await alertText(page);
  expect(alert).not.toBeNull();
  const reason = (alert ?? "").replace("Could not load POSCAR: ", "");
  expect(reason.startsWith("bad-config.toml: ")).toBe(true);
  expect(reason).toContain("no_such_key");
});

test("a switch while a structure loads shows nothing for that tab", async ({ page }) => {
  await open(page, "site-drop");
  // A scene is open first (the switch is made from a scene, as the old scenario did).
  await dropAndDraw(page, ["POSCAR"]);
  const switched = await measure(page, () => drop(page, ["POSCAR"], undefined, NEW_TAB_BUTTON));
  expect(switched).toEqual({ clear: 0, draw: 0 });
  expect(await alertText(page)).toBeNull();
  await expect(page).toHaveTitle("gemmy", WAIT);
  // A switch clears the form too.
  await drop(page, ["two-types.dump"]);
  await expect.poll(() => formShown(page), WAIT).toBe(true);
  await openStart(page);
  await expect.poll(() => formShown(page), WAIT).toBe(false);
});

// ---- Start screen and file island ------------------------------------------------------------------------------------

test("no toolbar chevron is drawn on the start screen", async ({ page }) => {
  await open(page, "site-front");
  const chevrons = (): Promise<{ drawn: number; outside: number }> =>
    page.evaluate(() => {
      const shown = [...document.querySelectorAll<HTMLElement>(".scroll-chevron")].filter(
        (el) => el.getClientRects().length > 0,
      );
      const tools = document.getElementById("tools");
      const outside = shown.filter((el) => {
        if (!tools || tools.getClientRects().length === 0) return true;
        const a = el.getBoundingClientRect();
        const b = tools.getBoundingClientRect();
        return !(
          a.left >= b.left - 0.5 &&
          a.right <= b.right + 0.5 &&
          a.top >= b.top - 0.5 &&
          a.bottom <= b.bottom + 0.5
        );
      });
      return { drawn: shown.length, outside: outside.length };
    });
  const home = await chevrons();
  expect(home.drawn).toBe(0);
  expect(await fileCount(page)).toBe(1);
  expect(await fileName(page)).toBe("New tab");
  await openCard(page);
  expect((await chevrons()).outside).toBe(0);
});

test("the file island has no dropdown while it has nothing to list", async ({ page }) => {
  await open(page, "site-front");
  // The start screen alone: no trigger's menu, and the New tab's name is text.
  expect(await page.evaluate(() => document.getElementById("file-island")?.dataset.menu ?? null)).toBe("false");
  expect(await fileName(page)).toBe("New tab");
  await openCard(page);
  // Once a file is open, the trigger is back with its chevron (two icons: the file's and the chevron); its menu lists it.
  expect(await page.evaluate(() => document.getElementById("file-island")?.dataset.menu ?? null)).toBe("true");
  expect(await fileCount(page)).toBe(1);
  expect(await fileName(page)).not.toBe("New tab");
  const icons = await page.locator('[data-testid="file-trigger"] svg').count();
  expect(icons).toBe(2);
  expect(await menuItems(page)).toHaveLength(1);
});

test("the file island spaces its right end evenly", async ({ page }) => {
  // The chevron, the separator and the + icon, and the island's edge: the gaps between them are equal, within 1 px.
  await open(page, "site-drop");
  await dropAndDraw(page, ["POSCAR"]);
  const spacing = await page.evaluate(() => {
    const chevron = document.querySelector('[data-testid="file-trigger"] svg:last-of-type');
    const rule = document.querySelector('#file-island [role="separator"]');
    const icon = document.querySelector('[data-testid="new-tab-button"] svg');
    if (!chevron || !rule || !icon) return null;
    const c = chevron.getBoundingClientRect();
    const r = rule.getBoundingClientRect();
    const i = icon.getBoundingClientRect();
    return {
      chevronToRule: r.left - c.right,
      ruleToPlus: i.left - r.right,
      plusToEdge: (document.getElementById("file-island")?.getBoundingClientRect().right ?? 0) - i.right,
    };
  });
  expect(spacing, "the + is not shown in the file island").not.toBeNull();
  const gaps = [spacing?.chevronToRule ?? 0, spacing?.ruleToPlus ?? 0, spacing?.plusToEdge ?? 0];
  expect(Math.max(...gaps) - Math.min(...gaps), `the gaps differ: ${gaps}`).toBeLessThanOrEqual(1);
});

test("one popup at a time: the file menu closes the export menu", async ({ page }) => {
  await open(page, "site-drop");
  await dropAndDraw(page, ["POSCAR"]);
  await page.locator("#export-button").click();
  await expect(page.locator("#export-panel")).toHaveCount(1, WAIT);
  await openFiles(page);
  // The file menu is open and the export menu is shut.
  expect(await page.locator("#file-panel").count()).toBe(1);
  await expect(page.locator("#export-panel")).toHaveCount(0, WAIT);
  await closeFiles(page);
});

test("the dropdown has no start screen item, and the export menu has no New tab", async ({ page }) => {
  await open(page, "view-stishovite");
  await dropScene(page, "scene.json", SECOND, 2);
  await dropScene(page, "scene.json", THIRD, 3);
  await openFiles(page);
  const labels = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('#file-panel [data-testid="file-item"]')].map(
      (el) => el.textContent?.trim() ?? "",
    ),
  );
  await closeFiles(page);
  expect(labels.some((label) => label.includes("New tab") || label.includes("Start screen"))).toBe(false);
  await page.locator("#export-button").click();
  await expect(page.locator("#export-panel")).toHaveCount(1, WAIT);
  const items = await page.evaluate(() =>
    [...document.querySelectorAll('#export-panel [role="menuitem"]')].map((el) => el.textContent?.trim() ?? ""),
  );
  expect(items[0]).toBe("Copy link");
  expect(items).not.toContain("New tab");
  await page.keyboard.press("Escape");
});

test("the file menu lists every open file and fits the window", async ({ page }) => {
  await open(page, "site-drop");
  await dropScene(page, "POSCAR", "POSCAR", 1);
  // Distinct names: a second file with the same name is labeled "name (2)" in the bar.
  for (let n = 2; n <= 5; n++) await dropScene(page, "scene.json", `scene-${n}.json`, n);
  await openFiles(page);
  const menu = await page.evaluate(() => {
    const panel = document.getElementById("file-panel")?.getBoundingClientRect();
    return {
      items: document.querySelectorAll('#file-panel [data-testid="file-item"]').length,
      files: Number(document.getElementById("file-island")?.dataset.files),
      fits: !!panel && panel.top >= 0 && panel.bottom <= innerHeight,
    };
  });
  await closeFiles(page);
  expect(menu.items).toBe(menu.files);
  expect(menu.items).toBeGreaterThan(3);
  expect(menu.fits, "the file menu runs off the window").toBe(true);
});

test("three files give a menu of three, with the current one checked", async ({ page }) => {
  await open(page, "view-stishovite");
  await dropScene(page, "scene.json", SECOND, 2);
  await dropScene(page, "scene.json", THIRD, 3);
  const items = await menuItems(page);
  expect(items.map((item) => item.checked)).toEqual([false, false, true]);
  expect(new Set(items.map((item) => item.label)).size).toBe(3);
});

test("a file is closed from the keyboard, and the focus stays on the trigger", async ({ page }) => {
  await open(page, "site-drop");
  await dropScene(page, "POSCAR", "POSCAR", 1);
  await dropScene(page, "scene.json", SCENE, 2);
  const before = await fileCount(page);
  // The target: the first file that is not the current one.
  const rows = (await menuItems(page)).map((item) => item.label);
  const target = rows.find((label) => label !== SCENE) ?? null;
  expect(target).not.toBeNull();
  await openFiles(page);
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest("#file-panel")), WAIT).toBe(true);
  // The arrow keys walk to the target: Home is the first row, then each Down is the next. After each key the focus must
  // be on that row before the next key, so no key lands on a stale row.
  const highlighted = () => page.evaluate(() => document.activeElement?.getAttribute("data-label") ?? null);
  await page.keyboard.press("Home");
  await expect.poll(highlighted, WAIT).toBe(rows[0]);
  for (let row = 1; row <= rows.indexOf(target ?? ""); row++) {
    await page.keyboard.press("ArrowDown");
    await expect.poll(highlighted, WAIT).toBe(rows[row]);
  }
  expect(await highlighted()).toBe(target);
  await page.keyboard.press("Delete");
  await expect(page.locator("#file-panel")).toHaveCount(0, WAIT);
  expect(await fileCount(page)).toBe(before - 1);
  expect(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid ?? null)).toBe(
    "file-trigger",
  );
  // Reopened to see the list: the target is gone from it.
  const remaining = (await menuItems(page)).map((item) => item.label);
  expect(remaining).not.toContain(target);
});

// ---- The view page: the View section, the details card, sheets and files ----------------------------------------------

test("the View section sets the Atoms check and the outline width", async ({ page }) => {
  await open(page, "view-stishovite");
  await openViewSection(page);
  await openShowFolder(page);
  await page.evaluate(`(() => { const input = ${VIEW_CHECK("Atoms")};
    if (!input) throw new Error("no View check Atoms"); input.click(); return true; })()`);
  await expect.poll(async () => (await viewValues(page)).checks.Atoms, WAIT).toBe(false);
  const toggled = await viewValues(page);
  expect(toggled.checks.Atoms).toBe(false);
  expect(toggled.checks["Unit cell"]).toBe(true);
  await page.evaluate(`(() => { const box = ${WIDTH_BOX};
    if (!box) throw new Error("no outline width box");
    box.value = "1.75";
    box.dispatchEvent(new Event("input", { bubbles: true }));
    box.dispatchEvent(new Event("change", { bubbles: true }));
    box.blur(); return true; })()`);
  await expect.poll(async () => (await viewValues(page)).width, WAIT).toBe("1.75");
});

test("the i key toggles the details card on a scene", async ({ page }) => {
  await open(page, "view-stishovite");
  const expanded = () =>
    page.evaluate(() => document.getElementById("details-button")?.getAttribute("aria-expanded") ?? null);
  await page.keyboard.press("i");
  await expect.poll(expanded, WAIT).not.toBeNull();
  const first = await expanded();
  await page.keyboard.press("i");
  await expect.poll(async () => (await expanded()) !== first, WAIT).toBe(true);
  const second = await expanded();
  expect(new Set([first, second])).toEqual(new Set(["true", "false"]));
});

test("crossing to phone keeps the sheet opened last and moves focus off the edge tab", async ({ page }) => {
  await open(page, "view-stishovite");
  const sheets = () =>
    page.evaluate(() => ({
      details: document.getElementById("details-button")?.getAttribute("aria-expanded") ?? null,
      dock: document.documentElement.dataset.dock === "open",
      focus: document.activeElement?.id ?? null,
    }));
  // The card and the dock both open, the dock opened last: a open dock is shut first, then the card, then the dock.
  if ((await sheets()).dock) {
    await page.locator("#inspector-tab").click();
    await expect.poll(async () => (await sheets()).dock, WAIT).toBe(false);
  }
  if ((await sheets()).details !== "true") await page.keyboard.press("i");
  await expect.poll(async () => (await sheets()).details, WAIT).toBe("true");
  await page.locator("#inspector-tab").click();
  await expect.poll(async () => (await sheets()).dock, WAIT).toBe(true);
  await page.evaluate(() => document.getElementById("inspector-tab")?.focus());
  const before = await sheets();
  expect(before).toMatchObject({ details: "true", dock: true, focus: "inspector-tab" });
  // The phone width: the card shuts, the dock stays, and the focus moves to the customize button once it is drawn.
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setDeviceMetricsOverride", {
    width: 393,
    height: 852,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await expect.poll(async () => (await sheets()).focus, WAIT).toBe("customize-button");
  const after = await sheets();
  expect(after).toMatchObject({ details: "false", dock: true, focus: "customize-button" });
  await session.send("Emulation.clearDeviceMetricsOverride");
});

test("focus goes to the start screen on New tab, and to the file trigger on a close", async ({ page }) => {
  await open(page, "site-drop");
  await dropScene(page, "POSCAR", "POSCAR", 1);
  await dropScene(page, "scene.json", SCENE, 2);
  await openStart(page);
  expect(await page.evaluate(() => !!document.activeElement?.closest("#home"))).toBe(true);
  await pickFile(page, "POSCAR");
  await expect.poll(() => fileName(page), WAIT).toBe("POSCAR");
  await expect
    .poll(() => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid ?? null), WAIT)
    .toBe("file-trigger");
});

test("New tab opens the start screen once, and is transient", async ({ page }) => {
  await open(page, "site-drop");
  await dropScene(page, "POSCAR", "POSCAR", 1);
  const before = { files: await fileCount(page), title: await fileName(page) };
  expect(before.title).not.toBe("New tab");
  await openStart(page);
  expect(await fileName(page)).toBe("New tab");
  expect(await fileCount(page)).toBe(before.files + 1);
  // The New tab is not a row of the list, even while it is the current view: no row is checked.
  const opened = await menuItems(page);
  expect(opened.map((item) => item.label)).not.toContain("New tab");
  expect(opened.filter((item) => item.checked)).toHaveLength(0);
  // New tab again, while it is the current view: no second start screen.
  await openStart(page);
  expect(await fileName(page)).toBe("New tab");
  expect(await fileCount(page)).toBe(before.files + 1);
  // Switching to a file from the dropdown closes it.
  await pickFile(page, "POSCAR");
  await expect.poll(() => fileName(page), WAIT).toBe("POSCAR");
  expect(await fileCount(page)).toBe(before.files);
  expect((await menuItems(page)).map((item) => item.label)).not.toContain("New tab");
  expect(await plusShown(page)).toBe(true);
});

test("the plus is shown only while no start tab exists", async ({ page }) => {
  await open(page, "site-drop");
  await dropScene(page, "POSCAR", "POSCAR", 1);
  expect(await plusShown(page)).toBe(true);
  await openStart(page);
  expect(await plusShown(page)).toBe(false);
  await openStart(page);
  expect(await plusShown(page)).toBe(false);
  await pickFile(page, "POSCAR");
  await expect.poll(() => fileName(page), WAIT).toBe("POSCAR");
  expect(await plusShown(page)).toBe(true);
  // The plus opens the start screen, and is hidden while it is the current view.
  await page.locator('[data-testid="new-tab-button"]').click();
  await expect(page).toHaveTitle("gemmy", WAIT);
  expect(await fileName(page)).toBe("New tab");
  expect(await plusShown(page)).toBe(false);
  await pickFile(page, "POSCAR");
  await expect.poll(() => fileName(page), WAIT).toBe("POSCAR");
  expect(await plusShown(page)).toBe(true);
});

test("choosing the file on the stage changes nothing", async ({ page }) => {
  await open(page, "view-stishovite");
  await dropScene(page, "scene.json", SECOND, 2);
  // The view is changed on the current file, so the reading is of the file the pick leaves as it is.
  await page.locator('#lens-group [data-lens="24"]').evaluate((el: HTMLElement) => el.click());
  await settle(page);
  const before = await viewPosition(page);
  await openFiles(page);
  await page.locator('[data-testid="file-item"][aria-current="true"]').evaluate((el: HTMLElement) => el.click());
  await expect(page.locator("#file-panel")).toHaveCount(0, WAIT);
  await settle(page);
  expect(await viewPosition(page)).toEqual(before);
});

test("a file keeps its view and selection when the page switches away and back", async ({ page }) => {
  await open(page, "view-stishovite");
  await page.locator('#lens-group [data-lens="24"]').evaluate((el: HTMLElement) => el.click());
  await page.locator('[aria-label="Look along a"]').evaluate((el: HTMLElement) => el.click());
  await settle(page);
  const before = await viewPosition(page);
  const [first] = await menuItems(page).then((items) => items.map((item) => item.label));
  await dropScene(page, "scene.json", SECOND, 2);
  // The tab label changes at drop time. Showing the scene can still dismiss the file menu.
  await expect(page).toHaveTitle(`gemmy: ${SECOND}`, WAIT);
  await pickFile(page, first);
  await expect.poll(() => fileName(page), WAIT).toBe(first);
  await expect(page).toHaveTitle(`gemmy: ${first}`, WAIT);
  await settle(page);
  expect(await viewPosition(page)).toEqual(before);
});

test("closing the current file moves to its right neighbor, and the focus to the trigger", async ({ page }) => {
  await open(page, "view-stishovite");
  await dropScene(page, "scene.json", SECOND, 2);
  await dropScene(page, "scene.json", THIRD, 3);
  const three = await menuItems(page);
  const labels = three.map((item) => item.label);
  await pickFile(page, labels[1]);
  await expect.poll(() => fileName(page), WAIT).toBe(labels[1]);
  await openFiles(page);
  await page.locator(`[aria-label=${JSON.stringify(`Close ${labels[1]}`)}]`).evaluate((el: HTMLElement) => el.click());
  await expect(page.locator("#file-panel")).toHaveCount(0, WAIT);
  await expect.poll(() => fileName(page), WAIT).toBe(labels[2]);
  await settle(page);
  expect(await fileCount(page)).toBe(2);
  expect(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid ?? null)).toBe(
    "file-trigger",
  );
});
