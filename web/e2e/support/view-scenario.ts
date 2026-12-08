// The viewer's steps on a scene (the old scenario view.mjs (deleted, git history), ported): the View section's checks and outline width, the
// lens, fit and look along a, a selection that centers a polyhedron, a dropped second scene (a tab), the SVG and PNG exports,
// the theme, the details key, the phone and wide sheets, the file menu with three files, and the file closes. Two pages run
// it: view-stishovite (single-file.spec.ts) and site-front (drops.spec.ts, after the card opens). Its steps are the goldens
// (tests/fixtures/browser/<page>/steps.json), recorded with the same record() as the other specs.
import { expect, type Page } from "@playwright/test";
import { pageUrl } from "../run-state";
import { settle } from "./gl-counters";
import { record, type Step } from "./golden";
import { mouseClick, openExportMenu, waitForDock } from "./layout";

const WAIT_MS = 30_000;
const POLL_MS = 100;
// The stage points a selection tries, as fractions of the stage's width and height; the middle is tried first.
const SELECTION_FRACTIONS = [0.5, 0.35, 0.65, 0.2, 0.8, 0.1, 0.9];
const MIDDLE_FRACTION = 0.5;
// How long the phone step waits for its focus to move (the drawn customize button, view/page/panels.ts).
const PHONE_FOCUS_MS = 2000;
// The PNG header holds the image's width and height as 32-bit integers at these byte offsets (the IHDR chunk).
const PNG_HEADER_BYTES = 24;
const PNG_WIDTH_OFFSET = 16;
const PNG_HEIGHT_OFFSET = 20;

const STAGE_RECT = `(() => {
  const rect = document.getElementById("stage").getBoundingClientRect();
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
})()`;
// The readout of a polyhedron has a Mean row (an atom's and a bond's do not).
const CENTER_SHOWN = `/Mean/.test(document.getElementById("info-body")?.textContent ?? "")`;
// Both clicks run in one task, so the canvas is drawn once in the dark colors. The theme button cycles Auto, Light, Dark.
const THEME_TWICE = `(() => {
  const button = document.getElementById("theme-button");
  button.click();
  button.click();
  return true;
})()`;
// The status line the export wrote, without its size and timing ("Saved view.svg (105 kB, 713 paths, 174 ms)").
const EXPORT_STATUS = String.raw`document.querySelector('#message [data-part="title"]').textContent.replace(/ \(.*$/, "")`;
// The blob the last click made: an SVG's text, or a PNG's width and height read from its header.
const LAST_BLOB = `(async () => {
  const blob = window.__blobs[window.__blobs.length - 1];
  if (blob.type === "image/svg+xml") return { type: blob.type, text: await blob.text() };
  const header = new DataView(await blob.slice(0, ${PNG_HEADER_BYTES}).arrayBuffer());
  return { type: blob.type, width: header.getUint32(${PNG_WIDTH_OFFSET}), height: header.getUint32(${PNG_HEIGHT_OFFSET}) };
})()`;

// The dock's View section: its rows and folders, found by their labels (app/react/style-panel/view-section.tsx, drawn by Tweakpane).
export const VIEW_ROW = (label: string): string =>
  `[...document.querySelectorAll("#inspector .tp-lblv")].find((row) => row.querySelector(".tp-lblv_l")?.textContent.trim() === ${JSON.stringify(label)})`;
export const SHOW_FOLDER = `[...document.querySelectorAll("#inspector .tp-fldv")].find((folder) => folder.querySelector(":scope > .tp-fldv_b > .tp-fldv_t")?.textContent.trim() === "Visible objects")`;
const BOXES_FOLDER = `[...document.querySelectorAll("#inspector .tp-fldv")].find((folder) => folder.querySelector(":scope > .tp-fldv_b > .tp-fldv_t")?.textContent.trim() === "Visible boxes")`;
// Atoms, Bonds and Shapes are rows of the Visible objects folder; Unit cell and Display box are rows of Visible boxes.
const SHOW_ITEMS = ["Atoms", "Bonds", "Shapes"];
const BOX_ITEMS = ["Unit cell", "Display box"];
export const VIEW_CHECK = (label: string): string => {
  const row = SHOW_ITEMS.includes(label)
    ? `[...(${SHOW_FOLDER}?.querySelectorAll(".tp-lblv") ?? [])].find((el) => el.querySelector(".tp-lblv_l")?.textContent.trim() === ${JSON.stringify(label)})`
    : BOX_ITEMS.includes(label)
      ? `[...(${BOXES_FOLDER})?.querySelectorAll(".tp-lblv") ?? []].find((el) => el.querySelector(".tp-lblv_l")?.textContent.trim() === ${JSON.stringify(label)})`
      : VIEW_ROW(label);
  return `(${row})?.querySelector('input[type="checkbox"]')`;
};
// The width's number box is the Outlines row's text input (the toggle is not one).
export const WIDTH_BOX = `${VIEW_ROW("Outlines")}?.querySelector('input:not([type="checkbox"])')`;
const FILE_NAME_NOW = `(document.querySelector('[data-testid="file-trigger"]')?.textContent.trim() ?? null)`;
const FILES_NOW = `Number(document.getElementById("file-island").dataset.files)`;
const FILE_ITEMS = `[...document.querySelectorAll('#file-panel [data-testid="file-item"]')].map((el) => ({ label: el.dataset.label, checked: el.getAttribute("aria-current") === "true" }))`;
const MENU_SHUT = `!document.getElementById("file-panel")`;
const DETAILS_EXPANDED = `document.getElementById("details-button")?.getAttribute("aria-expanded")`;
const SHEETS = `(() => ({
  details: document.getElementById("details-button")?.getAttribute("aria-expanded") ?? null,
  dock: document.documentElement.dataset.dock === "open",
  focus: document.activeElement?.id ?? null,
}))()`;

// Waits until an expression is true in the page (the driver's waitFor: a state the next check reads).
async function waitFor(page: Page, expression: string, what: string): Promise<void> {
  await expect
    .poll(() => page.evaluate(`!!(${expression})`), {
      message: `timeout waiting for ${what}`,
      timeout: WAIT_MS,
      intervals: [POLL_MS],
    })
    .toBe(true);
}

async function evaluateValue<T>(page: Page, expression: string): Promise<T> {
  return (await page.evaluate(expression)) as T;
}

// Opens the dock's View section (its tab) unless it is open.
async function openViewSection(page: Page): Promise<void> {
  if (!(await evaluateValue<boolean>(page, `!!${VIEW_ROW("Outlines")}`))) {
    await mouseClick(page, "#inspector-tab");
    await waitFor(page, `!!${VIEW_ROW("Outlines")}`, "the dock's View section");
  }
}

// Opens the Visible objects folder (its title button), unless it is open.
async function openShowFolder(page: Page): Promise<void> {
  if (!(await evaluateValue<boolean>(page, `!!${SHOW_FOLDER}?.classList.contains("tp-fldv-expanded")`))) {
    await page.evaluate(`${SHOW_FOLDER}.querySelector(":scope > .tp-fldv_b").click()`);
    await waitFor(
      page,
      `!!${SHOW_FOLDER}?.classList.contains("tp-fldv-expanded")`,
      "the Visible objects folder to open",
    );
  }
}

async function clickViewCheck(page: Page, label: string): Promise<void> {
  await page.evaluate(`(() => { const input = ${VIEW_CHECK(label)};
    if (!input) throw new Error(${JSON.stringify(`no View check ${label}`)}); input.click(); return true; })()`);
}

async function typeViewWidth(page: Page, value: number): Promise<void> {
  await page.evaluate(`(() => { const box = ${WIDTH_BOX};
    if (!box) throw new Error("no outline width box");
    box.value = ${JSON.stringify(String(value))};
    box.dispatchEvent(new Event("input", { bubbles: true }));
    box.dispatchEvent(new Event("change", { bubbles: true }));
    box.blur(); return true; })()`);
}

// The View section's values as the panel shows them: the four checks, and the outline width's number box.
async function viewValues(page: Page): Promise<Record<string, unknown>> {
  const reads = ["Atoms", "Outlines", "Unit cell", "Display box"]
    .map((label) => `${JSON.stringify(label)}: ${VIEW_CHECK(label)}?.checked ?? null`)
    .join(", ");
  return evaluateValue(
    page,
    `(() => {
    const checks = { ${reads} };
    const width = ${WIDTH_BOX};
    return { checks, width: width ? width.value : null };
  })()`,
  );
}

// The file menu opens on a pointer press on its trigger (Radix opens its menus on pointerdown, not on click).
async function openFileMenu(page: Page): Promise<void> {
  await page.evaluate(
    `document.querySelector('[data-testid="file-trigger"]').dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" }))`,
  );
  await waitFor(page, `!!document.getElementById("file-panel")`, "the file menu");
}

async function pressEscape(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
}

// A press makes the picked object's readout; the points are tried nearest the middle first.
async function pickPolyhedron(page: Page): Promise<void> {
  // The look along a has turned the view: the fit brings the whole scene back to the window before the points are tried.
  await page.evaluate(`document.querySelector('[aria-label="Fit to window"]').click()`);
  const stage = await evaluateValue<{ left: number; top: number; width: number; height: number }>(page, STAGE_RECT);
  const points: [number, number][] = [];
  for (const fy of SELECTION_FRACTIONS) for (const fx of SELECTION_FRACTIONS) points.push([fx, fy]);
  points.sort((a, b) => distanceToMiddle(a) - distanceToMiddle(b));
  for (const [fx, fy] of points) {
    await page.mouse.click(stage.left + stage.width * fx, stage.top + stage.height * fy);
    // The readout is drawn after the press: the wait is for the page to stop drawing, not a fixed pause.
    await settle(page);
    if (await evaluateValue<boolean>(page, CENTER_SHOWN)) return;
  }
  throw new Error("no point of the stage picked the polyhedron");
}

function distanceToMiddle([fx, fy]: [number, number]): number {
  return Math.hypot(fx - MIDDLE_FRACTION, fy - MIDDLE_FRACTION);
}

// A dropped file is a new file; the page shows it. The scene is the server's dropped.json (global-setup.ts), dropped under
// `name`; the wait is for the file island to count `files` files and to show the name.
async function dropSecondScene(page: Page, name = "dropped-ice-ih.json", files = 2): Promise<void> {
  const url = new URL("/dropped.json", pageUrl("view-drop")).href;
  const text = await page.evaluate((href) => fetch(href).then((response) => response.text()), url);
  await page.evaluate(
    ({ text, name }) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([text], name, { type: "application/json" }));
      window.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
    },
    { text, name },
  );
  await waitFor(
    page,
    `document.getElementById("file-island")?.dataset.files === ${JSON.stringify(String(files))} && (document.querySelector('[data-testid="file-trigger"]')?.textContent.trim() ?? document.querySelector('[data-testid="page-title"]')?.textContent) === ${JSON.stringify(name)}`,
    "the dropped scene",
  );
}

async function pickExportItem(page: Page, label: string): Promise<void> {
  await page.evaluate(`(() => { const el = [...document.querySelectorAll('[data-slot="dropdown-menu-content"] [role="menuitem"]')]
    .find((item) => item.textContent.trim().startsWith(${JSON.stringify(label)}));
    if (!el) throw new Error(${JSON.stringify(`no export item ${label}`)}); el.click(); return true; })()`);
}

// An export makes one blob: the step reads the blob its click made (the count before the click tells which one), and the
// status line the export wrote. The file's size and timing depend on the renderer, so only the file name stays in the status.
async function exportStep(page: Page, steps: Step[], name: string, label: string, kind: string): Promise<void> {
  const before = await evaluateValue<number>(page, "window.__blobs.length");
  await record(
    page,
    steps,
    name,
    async () => {
      await openExportMenu(page);
      await pickExportItem(page, label);
      await waitFor(page, `!document.querySelector('[data-slot="dropdown-menu-content"]')`, "the export menu to shut");
    },
    async () => {
      await waitFor(page, `window.__blobs.length > ${before}`, `${kind} export`);
      const status = await evaluateValue<string>(page, EXPORT_STATUS);
      const blob = await evaluateValue<{ type: string; text?: string; width?: number; height?: number }>(
        page,
        LAST_BLOB,
      );
      return blob.text !== undefined
        ? { status, svg: blob.text }
        : { status, png: { type: blob.type, width: blob.width, height: blob.height } };
    },
  );
}

// The phone and the wide window: the emulated size, as the driver made it (a phone is a touch device).
async function emulate(page: Page, width: number, height: number, mobile: boolean): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
}

// Runs the view scenario on a page with a scene, recording each step into `steps`. The page must be open and settled.
export async function runViewScenario(page: Page, steps: Step[]): Promise<void> {
  // The exports' blobs are kept, not downloaded (the old driver's HOOK): each blob the page makes an object URL of is
  // pushed to window.__blobs, so an export's bytes are read from the page. Installed here, before the first export.
  await page.evaluate(() => {
    const hooks = window as unknown as { __blobs?: Blob[] };
    if (hooks.__blobs !== undefined) return;
    hooks.__blobs = [];
    const createObjectURL = URL.createObjectURL;
    URL.createObjectURL = (blob: Blob | MediaSource) => {
      hooks.__blobs?.push(blob as Blob);
      return createObjectURL.call(URL, blob);
    };
  });
  await record(page, steps, "default-view", null);

  // The file menu with the one file the page has: its trigger draws the chevron. Read with the menu open, then shut.
  await record(
    page,
    steps,
    "file-menu-one",
    () => openFileMenu(page),
    async () => {
      const state = await evaluateValue<Record<string, unknown>>(
        page,
        `({
      icons: document.querySelectorAll('[data-testid="file-trigger"] svg').length,
      items: [...document.querySelectorAll('#file-panel [data-testid="file-item"]')].map((el) => el.dataset.label),
    })`,
      );
      await pressEscape(page);
      await waitFor(page, MENU_SHUT, "the file menu to shut");
      return state;
    },
  );

  await record(
    page,
    steps,
    "toggle-atoms",
    async () => {
      await openViewSection(page);
      await openShowFolder(page);
      await clickViewCheck(page, "Atoms");
    },
    () => viewValues(page),
  );
  await record(
    page,
    steps,
    "outline-width",
    async () => {
      await openViewSection(page);
      await typeViewWidth(page, 1.75);
    },
    () => viewValues(page),
  );
  await record(page, steps, "lens-24", () => jsClickSelector(page, '#lens-group [data-lens="24"]'));
  await record(page, steps, "fit", () => jsClickSelector(page, '[aria-label="Fit to window"]'));
  await record(page, steps, "view-a", () => jsClickSelector(page, '[aria-label="Look along a"]'));
  // The pick is made before the step: the points tried before the polyhedron is hit vary the frames the pick draws, so the
  // step records only the Center press.
  await pickPolyhedron(page);
  await record(page, steps, "select-and-center", () =>
    page
      .evaluate(`document.querySelector('#info [aria-label="Center and fit this object"]').click()`)
      .then(() => undefined),
  );

  await record(page, steps, "drop-second-scene", () => dropSecondScene(page));
  await exportStep(page, steps, "export-svg", "SVG", "svg");
  await exportStep(page, steps, "export-png", "PNG", "png");
  await record(page, steps, "theme-dark", () => page.evaluate(THEME_TWICE).then(() => undefined));

  // The i key toggles the details card on a scene, as the details button does: each press flips the button's state.
  await record(
    page,
    steps,
    "details-key-first",
    () => page.keyboard.press("i"),
    async () => ({ expanded: await evaluateValue<string>(page, DETAILS_EXPANDED) }),
  );
  await record(
    page,
    steps,
    "details-key-second",
    () => page.keyboard.press("i"),
    async () => ({ expanded: await evaluateValue<string>(page, DETAILS_EXPANDED) }),
  );

  // Crossing to phone width with the card and the dock both open: the dock, opened last, stays and the card shuts, and the
  // focus on the edge tab (hidden on a phone) moves to the customize button. The window is restored after the step.
  await record(
    page,
    steps,
    "sheets-both-open",
    async () => {
      if (await evaluateValue<boolean>(page, `document.documentElement.dataset.dock === "open"`)) {
        await mouseClick(page, "#inspector-tab");
        await waitForDock(page, false);
      }
      if ((await evaluateValue<string>(page, DETAILS_EXPANDED)) !== "true") await page.keyboard.press("i");
      await mouseClick(page, "#inspector-tab");
      await waitForDock(page, true);
      await page.evaluate(`document.getElementById("inspector-tab")?.focus()`);
    },
    () => evaluateValue<Record<string, unknown>>(page, SHEETS),
  );
  await record(
    page,
    steps,
    "sheets-phone",
    async () => {
      await emulate(page, 393, 852, true);
      await settle(page);
      // The focus moves once the phone button is drawn (view/page/panels.ts), a frame or so after the change. A focus that never
      // moves is not a failure here: the step records it, and the golden compares it.
      await page
        .waitForFunction(`document.activeElement?.id === "customize-button"`, undefined, { timeout: PHONE_FOCUS_MS })
        .catch(() => undefined);
    },
    () => evaluateValue<Record<string, unknown>>(page, SHEETS),
  );
  await record(
    page,
    steps,
    "sheets-wide-again",
    async () => {
      await emulate(page, 1280, 800, false);
      await settle(page);
    },
    async () => ({}),
  );

  // The file menu with three files (the scene, and two dropped ones): the menu lists the three with the current one checked.
  const labels: string[] = [];
  await record(
    page,
    steps,
    "files-three",
    () => dropSecondScene(page, "third-ice-ih.json", 3),
    async () => {
      await openFileMenu(page);
      const state = { items: await evaluateValue<unknown>(page, FILE_ITEMS) };
      labels.push(...(state.items as { label: string }[]).map((item) => item.label));
      await pressEscape(page);
      await waitFor(page, MENU_SHUT, "the file menu to shut");
      return state;
    },
  );
  // Closing a file that is not the last one makes its right neighbor current, and the focus goes back to the trigger.
  await record(
    page,
    steps,
    "files-close-middle",
    async () => {
      await openFileMenu(page);
      await jsClickSelector(page, `[data-testid="file-item"][data-label=${JSON.stringify(labels[1])}]`);
      await openFileMenu(page);
      // The page is quiet before the close: the draws counted from here are the neighbor's, so the step waits for its first
      // frame (the draw count rises) and for the page to stop drawing.
      await settle(page);
      const drawsBefore = await evaluateValue<number>(page, `window.__gl.draw`);
      await jsClickSelector(page, `[aria-label=${JSON.stringify(`Close ${labels[1]}`)}]`);
      await waitFor(page, MENU_SHUT, "the file menu to shut");
      await waitFor(
        page,
        `(document.querySelector('[data-testid="file-trigger"]')?.textContent.trim() ?? null) === ${JSON.stringify(labels[2])}`,
        "the neighbor's file to show",
      );
      await waitFor(page, `window.__gl.draw > ${drawsBefore}`, "the neighbor's first frame");
      await settle(page);
    },
    async () => ({
      file: await evaluateValue(page, FILE_NAME_NOW),
      files: await evaluateValue(page, FILES_NOW),
      focus: await evaluateValue(page, `document.activeElement?.dataset.testid ?? null`),
    }),
  );
  // The "+" opens the start screen: with three files and none open, it adds one (four files), and the file button then reads
  // New tab.
  await record(
    page,
    steps,
    "files-start",
    async () => {
      await jsClickSelector(page, '[data-testid="new-tab-button"]');
      await waitFor(page, `document.title === "gemmy"`, "the start screen");
    },
    async () => ({
      title: await evaluateValue(
        page,
        `document.querySelector('[data-testid="file-trigger"]')?.textContent.trim() ?? null`,
      ),
      files: await evaluateValue(page, FILES_NOW),
    }),
  );
  // The page ends on a file again, as the layout is read on a scene (the start screen has no lens row or tools).
  await record(
    page,
    steps,
    "files-back",
    async () => {
      await openFileMenu(page);
      await jsClickSelector(page, `[data-testid="file-item"][data-label=${JSON.stringify(labels[0])}]`);
      await waitFor(page, MENU_SHUT, "the file menu to shut");
    },
    async () => ({ title: await evaluateValue(page, FILE_NAME_NOW) }),
  );
  // Choosing the file on the stage (its own row, checked) changes nothing: the file menu shuts, and the page settles.
  await openFileMenu(page);
  await jsClickSelector(page, `[data-testid="file-item"][aria-current="true"]`);
  await waitFor(page, MENU_SHUT, "the file menu to shut");
  await settle(page);
  // The Export menu leads with Copy link, and lists no New tab. It is read on a scene: its button is hidden on the start screen.
  await record(page, steps, "menu-start", () => openExportMenu(page));
}

// A click through the element's own click() (the driver's clickJs), by selector.
async function jsClickSelector(page: Page, selector: string): Promise<void> {
  await page.evaluate((sel) => {
    const el = document.querySelector<HTMLElement>(sel);
    if (!el) throw new Error(`no element ${sel}`);
    el.click();
  }, selector);
}
