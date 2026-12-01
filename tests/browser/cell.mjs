// The Cell section and the two outlines in headless Chrome, read by tests/test_browser_cell.py. The page is the hosted viewer,
// and the files the driver drops are served beside it in drop/. In order:
//   1. a crystal with a display box of a = [0, 2]: the dock's sections, the View's Visible boxes folder (Unit cell on, Display box off), the
//      outlines the stage holds, then Display turned on;
//   2. Reset box: the display box is the unit cell again, and it is still drawn (solid, lighter);
//   3. a PDB with no cell: the unit cell is off by default, and the Cell section says the box is made up;
//   4. a PDB with a water across the x = 0 face: Whole molecules off (split) and on (whole);
//   5. a three-frame trajectory, so the Motion section is on the dock: the style panel's row labels ("Color scheme",
//      "Metal pairs", "Hysteresis (%)") are one line, in the condensed face.
// Desktop (1280 x 800, light) first, then the phone's width for the screenshots. Prints one JSON document. The screenshots go
// to the folder named by argv[4], when given.
//
// Usage: node cell.mjs <devtools-port> <base-url> <unused> [screenshot-dir]
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { connect } from "./cdp.mjs";

const [portText, base, , shotDir = null] = process.argv.slice(2);
const POLL_MS = 100;
const WAIT_MS = 60000;
const DESKTOP = { width: 1280, height: 800, mobile: false };
const PHONE = { width: 390, height: 844, mobile: true };

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

const connection = await connect(Number(portText));
const { targetId } = await connection.send("Target.createTarget", { url: "about:blank" });
const { sessionId } = await connection.send("Target.attachToTarget", { targetId, flatten: true });
const s = (method, params = {}) => connection.send(method, params, sessionId);

async function evaluate(expression) {
  const reply = await s("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (reply.exceptionDetails) {
    throw new Error(`page error: ${reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text}`);
  }
  return reply.result.value;
}

async function waitFor(expression, what) {
  for (let waited = 0; waited < WAIT_MS; waited += POLL_MS) {
    if (await evaluate(`!!(${expression})`)) return;
    await sleep(POLL_MS);
  }
  const state = await evaluate(`JSON.stringify({ title: document.title, dock: document.documentElement.dataset.dock,
    errors: window.__pageErrors ?? null })`);
  throw new Error(`timeout waiting for ${what}: ${state}`);
}

// Drops files on the window as the browser does: each pair is a path in drop/ and the name the file gets.
async function drop(pairs) {
  await evaluate(`(async () => {
    const transfer = new DataTransfer();
    for (const [path, name] of ${JSON.stringify(pairs)}) {
      const bytes = await (await fetch(new URL("drop/" + path, ${JSON.stringify(base)}))).arrayBuffer();
      transfer.items.add(new File([bytes], name, { type: "application/octet-stream" }));
    }
    window.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
    return true;
  })()`);
}

async function viewport(size) {
  await s("Emulation.setDeviceMetricsOverride", { ...size, deviceScaleFactor: 1 });
  await waitFor(`window.innerWidth === ${size.width}`, "the viewport");
  await evaluate(`new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))`);
}

async function shot(name, { stageOnly = false } = {}) {
  if (shotDir === null) return;
  if (stageOnly) await closeDockOnAPhone();
  await evaluate(`document.getAnimations().forEach((animation) => animation.finish())`);
  await evaluate(`new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))`);
  const { data } = await s("Page.captureScreenshot", { format: "png" });
  await mkdir(shotDir, { recursive: true });
  await writeFile(join(shotDir, `${name}.png`), Buffer.from(data, "base64"));
}

const COMPILED = `!document.querySelector("#inspector[data-compiling]")`;
const SECTIONS = `[...document.querySelectorAll('#inspector [data-slot="collapsible-trigger"]')].map((b) => b.querySelector("span.truncate")?.textContent.trim())`;
const SECTION_TRIGGER = (title) =>
  `[...document.querySelectorAll('#inspector [data-slot="collapsible-trigger"]')].find((b) => b.querySelector("span.truncate")?.textContent.trim() === ${JSON.stringify(title)})`;
const ROW = (label) =>
  `[...document.querySelectorAll("#inspector .tp-lblv")].find((r) => r.querySelector(".tp-lblv_l")?.textContent.trim() === ${JSON.stringify(label)})`;
const CHECKED = (label) => `(${ROW(label)})?.querySelector('input[type="checkbox"]')?.checked ?? null`;
// The Visible boxes folder (View): Unit cell and Display box are its two ticks, each a row of the folder.
const BOXES_FOLDER = `[...document.querySelectorAll("#inspector .tp-fldv")].find((folder) => folder.querySelector(":scope > .tp-fldv_b > .tp-fldv_t")?.textContent.trim() === "Visible boxes")`;
const BOX = (label) =>
  `[...(${BOXES_FOLDER})?.querySelectorAll(".tp-lblv") ?? []].find((el) => el.querySelector(".tp-lblv_l")?.textContent.trim() === ${JSON.stringify(label)})`;
const BOX_CHECKED = (label) => `(${BOX(label)})?.querySelector('input[type="checkbox"]')?.checked ?? null`;
const STAGE = `window.__gemmyStage.reading()`;
// The distance between the first two atoms the page shows: a water's oxygen and its first hydrogen.
const FIRST_PAIR = `(() => { const [a, b] = window.__gemmyAtomPositions();
  return Math.round(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 100) / 100; })()`;

// The dock is open when its style sections are drawn: on a wide page the edge tab toggles it, on a phone the customize button
// opens the sheet and shuts it.
const WIDE = `document.documentElement.dataset.mode === "wide"`;
const DOCK_DRAWN = `!!document.querySelector("#inspector .style-pane")`;
async function openDock() {
  const wide = await evaluate(WIDE);
  const open = wide ? (await evaluate(`document.documentElement.dataset.dock`)) === "open" : await evaluate(DOCK_DRAWN);
  if (!open) await evaluate(`document.getElementById(${JSON.stringify(wide ? "inspector-tab" : "customize-button")}).click()`);
  await waitFor(DOCK_DRAWN, "the style sections");
}
async function closeDockOnAPhone() {
  if (await evaluate(WIDE)) return;
  if (await evaluate(DOCK_DRAWN)) await evaluate(`document.getElementById("customize-button").click()`);
  await waitFor(`!(${DOCK_DRAWN})`, "the sheet to shut");
}

async function openSection(title) {
  await waitFor(SECTION_TRIGGER(title), `the ${title} section`);
  if ((await evaluate(`${SECTION_TRIGGER(title)}.getAttribute("aria-expanded")`)) === "false") {
    await evaluate(`${SECTION_TRIGGER(title)}.click()`);
    await waitFor(`${SECTION_TRIGGER(title)}.getAttribute("aria-expanded") === "true"`, `the ${title} section to open`);
  }
}

// A row's checkbox, set by a click on it, then the dock's compile.
// Shows a file from the file island's menu (a click on the trigger, then its item), as a user chooses a tab.
async function chooseFile(label) {
  await evaluate(`document.querySelector('[data-testid="file-trigger"]').dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" }))`);
  await waitFor(`!!document.getElementById("file-panel")`, "the file menu");
  await evaluate(`document.querySelector(${JSON.stringify(`[data-testid="file-item"][data-label=${JSON.stringify(label)}]`)}).click()`);
}

async function tick(element) {
  await evaluate(`(${element}).querySelector('input[type="checkbox"]').click()`);
  await waitFor(COMPILED, "the dock's compile to end");
}

async function press(title) {
  await evaluate(`[...document.querySelectorAll("#inspector .tp-btnv_b")].find((b) => b.textContent.trim() === ${JSON.stringify(title)}).click()`);
  await waitFor(COMPILED, "the dock's compile to end");
}

const ERRORS_HOOK = `window.__pageErrors = [];
  window.addEventListener("error", (event) => window.__pageErrors.push(String(event.message) + " at " + event.lineno));
  window.addEventListener("unhandledrejection", (event) => window.__pageErrors.push("rejected: " + String(event.reason)));`;

await s("Page.enable");
await s("Runtime.enable");
await s("Page.addScriptToEvaluateOnNewDocument", { source: "window.__gemmyTest = true;" });
await s("Page.addScriptToEvaluateOnNewDocument", { source: ERRORS_HOOK });
await s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
await viewport(DESKTOP);
const webgl = await evaluate(`!!document.createElement("canvas").getContext("webgl2")`);
if (!webgl) {
  console.error("WebGL 2 did not start");
  connection.close();
  process.exit(3);
}
await s("Page.navigate", { url: base });
await waitFor(`window.__gemmyPlayback && document.documentElement.dataset.mode === "wide"`, "the page");
await waitFor(`!document.body.classList.contains("booting")`, "the page to reveal");

// One pass through the five parts, at one viewport; `size` names the screenshots.
async function pass(name) {
  const result = {};
  const suffix = `-${name}`;

  // 1. A crystal with a display box of a = [0, 2].
  await drop([["crystal/POSCAR", "POSCAR"], ["crystal/config.toml", "config.toml"]]);
  await waitFor(`window.__gemmyStage && window.__gemmyConfig?.()?.cell?.box?.a`, "the crystal with its window");
  await waitFor(COMPILED, "the compile");
  await openDock();
  await openSection("Cell");
  result.sections = await evaluate(SECTIONS);
  result.defaults = {
    unitCell: await evaluate(BOX_CHECKED("Unit cell")),
    displayBox: await evaluate(BOX_CHECKED("Display box")),
    stage: await evaluate(STAGE),
  };
  await shot(`panel-view-cell-atoms${suffix}`);
  await tick(BOX("Display box"));
  result.shown = { displayBox: await evaluate(BOX_CHECKED("Display box")), stage: await evaluate(STAGE) };
  await shot(`crystal-both-outlines${suffix}`, { stageOnly: true });

  // The Cell section's rows, in order.
  await openDock();
  result.cellRows = await evaluate(`(() => {
    const section = ${SECTION_TRIGGER("Cell")}.closest('[data-slot="collapsible"]');
    return [...section.querySelectorAll(".tp-lblv_l, .tp-btnv_t")].map((el) => el.textContent.trim()).filter((text) => text !== "");
  })()`);
  await evaluate(`(${SECTION_TRIGGER("Cell")}).scrollIntoView({ block: "start" })`);
  // Whole molecules' box ends flush with the Periodic row's first (a) box: both right edges, and the value cells'.
  result.alignment = await evaluate(`(() => {
    const periodic = ${ROW("Periodic")};
    const whole = ${ROW("Whole molecules")};
    const box = (row) => row.querySelector(".tp-ckbv_w").getBoundingClientRect();
    const cell = (row) => row.querySelector(".tp-lblv_v").getBoundingClientRect();
    const a = periodic.querySelectorAll(".tp-ckbv_w")[0].getBoundingClientRect();
    return {
      periodicA: a.right,
      whole: box(whole).right,
      periodicCell: { left: cell(periodic).left, right: cell(periodic).right },
      wholeCell: { left: cell(whole).left, right: cell(whole).right },
      wholeBox: { left: box(whole).left, right: box(whole).right },
    };
  })()`);
  await shot(`cell-section${suffix}`);

  // 2. Reset box: the display box is the unit cell again; the scene still holds it, and it stays drawn.
  await press("Reset box");
  result.reset = { stage: await evaluate(STAGE) };

  // 3. A PDB with no cell: the box is made up, so the unit cell is off, and the Cell section says so.
  await drop([["nocell.pdb", "nocell.pdb"]]);
  await waitFor(`document.title === "gemmy: nocell.pdb"`, "the PDB with no cell");
  await waitFor(COMPILED, "the compile");
  await openDock();
  await openSection("Cell");
  result.madeUp = {
    unitCell: await evaluate(BOX_CHECKED("Unit cell")),
    note: await evaluate(`(document.querySelector("#inspector .gemmy-note textarea")?.value ?? null)`),
    periodic: await evaluate(`[...(${ROW("Periodic")}).querySelectorAll('input[type="checkbox"]')].map((i) => i.checked)`),
  };

  // The details card says the box is made up while the structure is open.
  await evaluate(`(document.getElementById("info") ?? (document.getElementById("details-button").click(), null), true)`);
  await waitFor(`document.getElementById("info")`, "the details card");
  result.madeUp.card = await evaluate(`document.getElementById("info").textContent`);
  await evaluate(`(document.getElementById("details-button").click(), true)`);
  await waitFor(`!document.getElementById("info")`, "the details card to close");

  // The user turns the unit cell on to look at the made-up box, then hides it again: the next crystal keeps it hidden.
  await tick(BOX("Unit cell"));
  await tick(BOX("Unit cell"));

  // 4. A water across the x = 0 face of its 30 A cell.
  await drop([["water.pdb", "water.pdb"]]);
  await waitFor(`document.title === "gemmy: water.pdb"`, "the water");
  await waitFor(COMPILED, "the compile");
  await openDock();
  await openSection("Cell");
  await waitFor(`!!(${ROW("Whole molecules")})`, "the Whole molecules row");
  result.water = {
    whole: await evaluate(CHECKED("Whole molecules")),
    pair: await evaluate(FIRST_PAIR),
    unitCell: await evaluate(BOX_CHECKED("Unit cell")),
  };
  await shot(`water-split${suffix}`, { stageOnly: true });
  await openDock();
  await tick(ROW("Whole molecules"));
  result.waterWhole = { whole: await evaluate(CHECKED("Whole molecules")), pair: await evaluate(FIRST_PAIR) };
  await shot(`water-whole${suffix}`, { stageOnly: true });

  // 4b. The user turns the unit cell on at the water, then goes back to the PDB with no cell: the page's hide of a made-up
  // box is for when the structure first opens, so the user's choice stays.
  await openDock();
  await tick(BOX("Unit cell"));
  await chooseFile("nocell.pdb");
  await waitFor(`document.title === "gemmy: nocell.pdb"`, "the PDB with no cell, revisited");
  await waitFor(COMPILED, "the compile");
  await openDock();
  result.revisitedNoCell = { unitCell: await evaluate(BOX_CHECKED("Unit cell")) };

  // 4c. The clipboard refuses Copy link: its warning stays past the five seconds an info note has, until the next note.
  await evaluate(`Object.defineProperty(navigator, "clipboard", { configurable: true,
    value: { writeText: () => Promise.reject(new Error("refused")) } })`);
  await evaluate(`document.getElementById("export-button").dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" }))`);
  await waitFor(`!!document.getElementById("export-panel")`, "the export menu");
  await evaluate(`[...document.querySelectorAll('[data-slot="dropdown-menu-content"] [role="menuitem"]')]
    .find((item) => item.textContent.trim().startsWith("Copy link")).click()`);
  const COPY_WARNING = `(document.getElementById("message")?.textContent ?? "").includes("Could not copy the link")`;
  await waitFor(COPY_WARNING, "the clipboard warning");
  await sleep(6000);
  result.clipboardWarning = { stays: await evaluate(COPY_WARNING) };

  // 5. A trajectory puts the Motion section on the dock; the row labels are one line in the condensed face.
  await drop([["traj.extxyz", "traj.extxyz"]]);
  await waitFor(`document.title === "gemmy: traj.extxyz"`, "the trajectory");
  await waitFor(`window.__gemmyPlaybackState().loadedFrames === 3 && !window.__gemmyPlaybackState().reading`, "its frames");
  await waitFor(COMPILED, "the compile");
  await openDock();
  for (const title of ["Atoms", "Bonds", "Motion"]) await openSection(title);
  result.motion = await evaluate(SECTIONS);
  // The reset dots of Hysteresis and Ignore blips start hidden at their defaults, on the first draw; a value off its default
  // shows its dot (the Hysteresis box is typed to 6, then the dot reads shown).
  const DOT_HIDDEN = (label) => `(${ROW(label)})?.querySelector(".gemmy-reset")?.hasAttribute("data-off") ?? null`;
  result.resetDots = {
    hysteresisDefault: await evaluate(DOT_HIDDEN("Hysteresis (%)")),
    blipsDefault: await evaluate(DOT_HIDDEN("Ignore blips")),
  };
  await evaluate(`(() => { const box = (${ROW("Hysteresis (%)")}).querySelector('input:not([type="checkbox"])');
    box.value = "6"; box.dispatchEvent(new Event("input", { bubbles: true })); box.dispatchEvent(new Event("change", { bubbles: true })); box.blur(); return true; })()`);
  await waitFor(COMPILED, "the dock's compile to end");
  result.resetDots.hysteresisChanged = await evaluate(DOT_HIDDEN("Hysteresis (%)"));
  // The face loads when first used: the labels are measured once it has.
  result.fontLoaded = await evaluate(`document.fonts.load('400 11px "IBM Plex Sans Condensed"').then((faces) => faces.length > 0)`);
  await evaluate(`document.fonts.ready.then(() => true)`);
  result.labels = await evaluate(`(() => {
    const labelOf = (text) => [...document.querySelectorAll("#inspector .tp-lblv_l")].find((el) => el.textContent.trim() === text);
    const read = (text) => {
      const el = labelOf(text);
      if (el === undefined) return null;
      const range = document.createRange();
      range.selectNodeContents(el);
      const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
      return { lines, clipped: el.scrollWidth > el.clientWidth, font: getComputedStyle(el).fontFamily };
    };
    return Object.fromEntries(["Color scheme", "Metal pairs", "Hysteresis (%)", "Ignore blips", "Periodic", "From", "To", "Whole molecules"].map((text) => [text, read(text)]));
  })()`);
  result.summary = await evaluate(`getComputedStyle(document.querySelector("#inspector .tp-fldv_b[data-summary]"), "::after").fontFamily`);
  await shot(`panel-trajectory${suffix}`);

  // 6. The message line's "More" follows the detail's overflow as the line's width changes (react/message-line.tsx).
  await evaluate(`window.__gemmyMessage.setStanding("error", { title: "A standing error",
    detail: "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen", kind: "error" })`);
  await waitFor(`document.querySelector('#message [data-part="detail"]')`, "the standing error");
  const MORE = `!!document.querySelector("#message .message-more")`;
  const setWidth = (width) => evaluate(`(document.getElementById("message").style.width = ${JSON.stringify(width)}, true)`);
  await setWidth("900px");
  await sleep(200);
  const wide = await evaluate(MORE);
  await setWidth("160px");
  await waitFor(MORE, "More on a narrow line");
  await setWidth("900px");
  await waitFor(`!(${MORE})`, "More gone on a wide line");
  result.more = { wide, narrow: true, wideAgain: await evaluate(MORE) };
  await evaluate(`window.__gemmyMessage.setStanding("error", null)`);
  return result;
}

const result = { desktop: await pass("desktop") };
// The phone's width, for the screenshots only.
if (shotDir !== null) {
  await viewport(PHONE);
  await pass("phone");
}
result.pageErrors = await evaluate(`window.__pageErrors ?? []`);
console.log(JSON.stringify(result));
connection.close();
