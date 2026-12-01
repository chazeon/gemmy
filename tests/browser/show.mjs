// The View section's two folders in headless Chrome, read by tests/test_browser_show.py: Visible boxes (Unit cell, Display box)
// and Visible objects (Atoms, Bonds, Shapes). The page is the hosted viewer of stishovite (polyhedra, no bonds); the driver
// drops the c60 structure (bonds) beside it, and rocksalt (bonds and displacement arrows). In order:
//   1. both folders at load: collapsed, their summaries, after the Axes row, Visible boxes before Visible objects;
//   2. Visible objects opened; Shapes off, then on: the stage's flags, and the SVG export's paths with the shapes hidden and back;
//   3. the c60 structure: Bonds off (the summary reads "Atoms · Shapes"), then on, and the SVG export with the bonds hidden
//      and back again;
//   4. the rocksalt structure: the displacement arrows with bonds off, and all three off (the summary reads "None"), then
//      the folder shut and the ticks back on, the summary following the ticks while it is shut;
//   5. Visible boxes, shut: its ticks and its summary ("Unit cell", "Unit cell · Display box", "Display box", "None");
//   6. every summary of both folders at 1280 x 800, shut, in the light and the dark theme: each title and summary on one
//      line, the summary at least 8 px from the title; then the dark screenshot with both folders shut and the full
//      summaries, when a folder is given.
// Prints one JSON document.
//
// Usage: node show.mjs <devtools-port> <base-url> <unused> [screenshot-dir]
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { connect } from "./cdp.mjs";

const [portText, base, , shotDir = null] = process.argv.slice(2);
const POLL_MS = 100;
const WAIT_MS = 60000;
const MENU_OPEN_MS = 400;
const DESKTOP = { width: 1280, height: 800, mobile: false };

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
  const state = await evaluate(`JSON.stringify({ message: document.getElementById("message")?.textContent ?? null,
    errors: window.__pageErrors ?? null, blobs: window.__blobs?.length ?? null,
    menu: !!document.getElementById("export-panel"), hook: String(URL.createObjectURL).slice(0, 80),
    scene: !!window.__gemmyStage, items: [...document.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent.trim()) })`);
  throw new Error(`timeout waiting for ${what}: ${state}`);
}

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

async function shot(name) {
  if (shotDir === null) return;
  await evaluate(`document.getAnimations().forEach((animation) => animation.finish())`);
  await evaluate(`new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))`);
  const { data } = await s("Page.captureScreenshot", { format: "png" });
  await mkdir(shotDir, { recursive: true });
  await writeFile(join(shotDir, `${name}.png`), Buffer.from(data, "base64"));
}

// A mouse click at the center of the element `expression` names (Radix menus open on the press, not on a click()).
async function mouseClick(expression) {
  const at = await evaluate(`(() => { const r = (${expression}).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await s("Input.dispatchMouseEvent", { type: "mousePressed", ...at, button: "left", clickCount: 1 });
  await s("Input.dispatchMouseEvent", { type: "mouseReleased", ...at, button: "left", clickCount: 1 });
}

const COMPILED = `!document.querySelector("#inspector[data-compiling]")`;
const DOCK_DRAWN = `!!document.querySelector("#inspector .style-pane")`;
const ROW = (label) =>
  `[...document.querySelectorAll("#inspector .tp-lblv")].find((r) => r.querySelector(".tp-lblv_l")?.textContent.trim() === ${JSON.stringify(label)})`;
// The Visible objects folder (Atoms, Bonds, Shapes) and the Visible boxes folder (Unit cell, Display box): Tweakpane folders
// found by their titles; a folder's title button carries the header's summary as data-summary.
const folderOf = (title) =>
  `[...document.querySelectorAll("#inspector .tp-fldv")].find((folder) => folder.querySelector(":scope > .tp-fldv_b > .tp-fldv_t")?.textContent.trim() === ${JSON.stringify(title)})`;
const SHOW_FOLDER = folderOf("Visible objects");
const BOXES_FOLDER = folderOf("Visible boxes");
const FOLDER_TITLE = `(${SHOW_FOLDER}).querySelector(":scope > .tp-fldv_b")`;
const BOXES_TITLE = `(${BOXES_FOLDER}).querySelector(":scope > .tp-fldv_b")`;
const FOLDER_EXPANDED = `(${SHOW_FOLDER}).classList.contains("tp-fldv-expanded")`;
const BOXES_EXPANDED = `(${BOXES_FOLDER}).classList.contains("tp-fldv-expanded")`;
const SUMMARY = `${FOLDER_TITLE}.dataset.summary`;
const BOXES_SUMMARY = `${BOXES_TITLE}.dataset.summary`;
const itemIn = (folder, label) =>
  `[...(${folder}).querySelectorAll(".tp-lblv")].find((row) => row.querySelector(".tp-lblv_l").textContent.trim() === ${JSON.stringify(label)})`;
const checkedIn = (folder, label) => `${itemIn(folder, label)}.querySelector('input[type="checkbox"]').checked`;
const clickIn = (folder, label) => `${itemIn(folder, label)}.querySelector('input[type="checkbox"]').click()`;
const ITEM_CHECKED = (label) => checkedIn(SHOW_FOLDER, label);
const CLICK_ITEM = (label) => clickIn(SHOW_FOLDER, label);
const STAGE_SHOWN = `window.__gemmyStage.reading().shown`;
const TOGGLE_FOLDER = `${FOLDER_TITLE}.click()`;

async function openDock() {
  if ((await evaluate(`document.documentElement.dataset.dock`)) !== "open") {
    await evaluate(`document.getElementById("inspector-tab").click()`);
  }
  await waitFor(DOCK_DRAWN, "the style sections");
}

// The SVG export's text: the export menu, the SVG item, and the blob it makes.
// The export menu is reached with the dock shut (the dock covers the Export button when it is open), as the view scenario
// does: shut, the trigger and the SVG item are pressed, then the dock is opened again if it was.
async function exportSvg() {
  const before = await evaluate("window.__blobs.length");
  await mouseClick(`document.getElementById("export-button")`);
  await waitFor(`!!document.getElementById("export-panel")`, "the export menu");
  await sleep(MENU_OPEN_MS); // the menu's opening animation
  await evaluate(`(() => { const item = [...document.querySelectorAll('[data-slot="dropdown-menu-content"] [role="menuitem"]')]
    .find((el) => el.textContent.trim().startsWith("SVG")); if (!item) throw new Error("no SVG item"); item.click(); return true; })()`);
  await waitFor(`window.__blobs.length > ${before}`, "the SVG export");
  await waitFor(`!document.querySelector('[data-slot="dropdown-menu-content"]')`, "the export menu to shut");
  return evaluate(`window.__blobs[window.__blobs.length - 1].text()`);
}

const countPaths = (svg) => (svg.match(/<path[\s>]/g) ?? []).length;
const countClips = (svg) => (svg.match(/<clipPath[\s>]/g) ?? []).length;

await s("Page.enable");
await s("Runtime.enable");
await s("Page.addScriptToEvaluateOnNewDocument", { source: "window.__gemmyTest = true;" });
await s("Page.addScriptToEvaluateOnNewDocument", {
  source: `window.__pageErrors = [];
  window.addEventListener("error", (event) => window.__pageErrors.push(String(event.message)));
  window.addEventListener("unhandledrejection", (event) => window.__pageErrors.push("rejected: " + String(event.reason)));
  window.__blobs = [];
  const createObjectURL = URL.createObjectURL;
  URL.createObjectURL = function (blob) { window.__blobs.push(blob); return createObjectURL.call(URL, blob); };`,
});
await s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
await s("Emulation.setDeviceMetricsOverride", { ...DESKTOP, deviceScaleFactor: 1 });
await s("Page.navigate", { url: base });
await waitFor(`window.__gemmyPlayback && document.documentElement.dataset.mode === "wide"`, "the page");
await waitFor(`!document.body.classList.contains("booting")`, "the page to reveal");
await waitFor(`window.__gemmyStage && ${COMPILED}`, "the stishovite scene");
await openDock();

// The page opens on its start screen: the stishovite structure is dropped to show it (as the cell driver does).
await drop([["stishovite/POSCAR", "POSCAR"], ["stishovite/config.toml", "config.toml"]]);
await waitFor(`window.__gemmyConfig?.()?.polyhedra?.length > 0`, "the stishovite structure with its polyhedra");
await waitFor(COMPILED, "the stishovite compile");
await openDock();

const result = { state: {}, svg: {} };

// 1. Both folders at load: collapsed, their summaries, Visible boxes then Visible objects after the Axes row.
const SCROLL_DOCK_TOP = `(() => { let el = document.querySelector(".style-pane"); while (el) {
  if (el.scrollHeight > el.clientHeight) el.scrollTop = 0; el = el.parentElement; } return true; })()`;
await evaluate(SCROLL_DOCK_TOP);
result.state.defaults = {
  folderExpanded: await evaluate(FOLDER_EXPANDED),
  summary: await evaluate(SUMMARY),
  checks: { atoms: await evaluate(ITEM_CHECKED("Atoms")), bonds: await evaluate(ITEM_CHECKED("Bonds")), shapes: await evaluate(ITEM_CHECKED("Shapes")) },
  shown: await evaluate(STAGE_SHOWN),
  folderRows: await evaluate(`[...(${SHOW_FOLDER}).querySelectorAll(".tp-lblv")].map((r) => r.querySelector(".tp-lblv_l").textContent.trim())`),
  afterAxes: await evaluate(`!!(${ROW("Axes")}) && !!(${SHOW_FOLDER}) && !!(${ROW("Axes")}.compareDocumentPosition(${SHOW_FOLDER}) & Node.DOCUMENT_POSITION_FOLLOWING)`),
};
result.state.boxesDefaults = {
  folderExpanded: await evaluate(BOXES_EXPANDED),
  summary: await evaluate(BOXES_SUMMARY),
  checks: { unitCell: await evaluate(checkedIn(BOXES_FOLDER, "Unit cell")), displayBox: await evaluate(checkedIn(BOXES_FOLDER, "Display box")) },
  folderRows: await evaluate(`[...(${BOXES_FOLDER}).querySelectorAll(".tp-lblv")].map((r) => r.querySelector(".tp-lblv_l").textContent.trim())`),
  afterAxes: await evaluate(`!!(${ROW("Axes")}) && !!(${BOXES_FOLDER}) && !!(${ROW("Axes")}.compareDocumentPosition(${BOXES_FOLDER}) & Node.DOCUMENT_POSITION_FOLLOWING)`),
  beforeObjects: await evaluate(`!!(${BOXES_FOLDER}) && !!(${SHOW_FOLDER}) && !!(${BOXES_FOLDER}.compareDocumentPosition(${SHOW_FOLDER}) & Node.DOCUMENT_POSITION_FOLLOWING)`),
};
await shot("show-folder-closed");
await evaluate(TOGGLE_FOLDER);
await waitFor(FOLDER_EXPANDED, "the Visible objects folder to open");

// 2. Shapes off, then on, on the stishovite scene (polyhedra, no bonds).
const svgOn = await exportSvg();
result.svg.shapesOnPaths = countPaths(svgOn);
await evaluate(CLICK_ITEM("Shapes"));
await waitFor(`!${STAGE_SHOWN}.shapes`, "the shapes to hide");
result.state.shapesOff = { checks: await evaluate(ITEM_CHECKED("Shapes")), shown: await evaluate(STAGE_SHOWN) };
const svgShapesOff = await exportSvg();
result.svg.shapesOffPaths = countPaths(svgShapesOff);
result.svg.shapesOffClips = countClips(svgShapesOff);
result.svg.shapesOnClips = countClips(svgOn);
await evaluate(CLICK_ITEM("Shapes"));
await waitFor(`${STAGE_SHOWN}.shapes`, "the shapes to return");
const svgShapesBack = await exportSvg();
result.svg.shapesBackSameAsOn = svgShapesBack === svgOn;
result.state.shapesBack = { checks: await evaluate(ITEM_CHECKED("Shapes")), shown: await evaluate(STAGE_SHOWN) };

// 3. The c60 structure (bonds): Bonds off, then on. The folder stays open, so the picture shows the ticks and the header.
await drop([["c60bonds/POSCAR", "POSCAR"], ["c60bonds/config.toml", "config.toml"]]);
await waitFor(`window.__gemmyConfig?.()?.bonds?.length > 0`, "the c60 structure with its bond rule");
await waitFor(COMPILED, "the c60 compile");
await openDock();
const c60On = await exportSvg();
result.svg.bondsOnPaths = countPaths(c60On);
result.state.c60Default = { checks: await evaluate(ITEM_CHECKED("Bonds")), shown: await evaluate(STAGE_SHOWN) };
await evaluate(CLICK_ITEM("Bonds"));
await waitFor(`!${STAGE_SHOWN}.bonds`, "the bonds to hide");
result.state.bondsOff = {
  checks: await evaluate(ITEM_CHECKED("Bonds")),
  shown: await evaluate(STAGE_SHOWN),
  atoms: await evaluate(ITEM_CHECKED("Atoms")),
  summary: await evaluate(SUMMARY),
  folderExpanded: await evaluate(FOLDER_EXPANDED),
};
await evaluate(SCROLL_DOCK_TOP);
await shot("show-folder-open");
const c60Off = await exportSvg();
result.svg.bondsOffPaths = countPaths(c60Off);
result.svg.bondsOffClips = countClips(c60Off);
result.svg.bondsOnClips = countClips(c60On);
await evaluate(CLICK_ITEM("Bonds"));
await waitFor(`${STAGE_SHOWN}.bonds`, "the bonds to return");
result.state.bondsBackSummary = await evaluate(SUMMARY);
const c60Back = await exportSvg();
result.svg.bondsBackSameAsOn = c60Back === c60On;
result.state.bondsBack = { checks: await evaluate(ITEM_CHECKED("Bonds")), shown: await evaluate(STAGE_SHOWN) };

// 3b. Rocksalt: bonds and displacement arrows. Bonds off leaves the arrows on the stage and in the SVG; the SVG with bonds
// off must have as many paths as the same structure with no bonds at all (the arrows only).
await drop([["rocksalt/POSCAR", "POSCAR"], ["rocksalt/config.json", "config.json"], ["rocksalt/disp.json", "disp.json"]]);
await waitFor(`window.__gemmyConfig?.()?.bonds?.length > 0`, "the rocksalt structure with its bond rule");
await waitFor(COMPILED, "the rocksalt compile");
await openDock();
const arrowsOn = countPaths(await exportSvg());
await evaluate(CLICK_ITEM("Bonds"));
await waitFor(`!${STAGE_SHOWN}.bonds`, "the bonds to hide on rocksalt");
const arrowsBondsOff = { shown: await evaluate(STAGE_SHOWN), paths: countPaths(await exportSvg()) };
await evaluate(CLICK_ITEM("Bonds"));
await waitFor(`${STAGE_SHOWN}.bonds`, "the bonds to return on rocksalt");
// The arrows alone: Atoms and Shapes off as well, so the export holds the bonds (on) or only the arrows (bonds off).
await evaluate(CLICK_ITEM("Atoms"));
await evaluate(CLICK_ITEM("Shapes"));
await waitFor(`!${STAGE_SHOWN}.shapes`, "the shapes to hide on rocksalt");
const bondsAlone = countPaths(await exportSvg());
await evaluate(CLICK_ITEM("Bonds"));
await waitFor(`!${STAGE_SHOWN}.bonds`, "the bonds to hide alone on rocksalt");
const arrowsAlone = countPaths(await exportSvg());
const arrowsAloneShown = await evaluate(STAGE_SHOWN);
// All three off: the header reads "None". Then the folder is shut, and the ticks are made again: the header follows them.
const summaryNothing = await evaluate(SUMMARY);
await evaluate(TOGGLE_FOLDER);
await waitFor(`!${FOLDER_EXPANDED}`, "the Visible objects folder to shut");
await evaluate(CLICK_ITEM("Atoms"));
await waitFor(`${ITEM_CHECKED("Atoms")}`, "Atoms on with the folder shut");
const summaryAtomsShut = await evaluate(SUMMARY);
await evaluate(CLICK_ITEM("Bonds"));
await evaluate(CLICK_ITEM("Shapes"));
await waitFor(`${STAGE_SHOWN}.bonds && ${STAGE_SHOWN}.shapes && ${ITEM_CHECKED("Atoms")}`, "the Visible objects ticks back on");
result.summary = {
  nothing: summaryNothing,
  atomsShut: summaryAtomsShut,
  restored: await evaluate(SUMMARY),
  folderExpanded: await evaluate(FOLDER_EXPANDED),
};
result.arrows = {
  bondsOnPaths: arrowsOn,
  bondsOffPaths: arrowsBondsOff.paths,
  bondsOffShown: arrowsBondsOff.shown,
  aloneBondsOn: bondsAlone,
  aloneBondsOff: arrowsAlone,
  aloneShown: arrowsAloneShown,
};

// 3c. Picking: a click on a polyhedron picks it while the shapes are shown, and not while they are hidden (the atom behind,
// if any, may be picked instead). The readout of a polyhedron has a Mean row. Stishovite (polyhedra in view) is dropped again.
await drop([["stishovite/POSCAR", "POSCAR"], ["stishovite/config.toml", "config.toml"]]);
await waitFor(`window.__gemmyConfig?.()?.polyhedra?.length > 0 && ${COMPILED}`, "the stishovite structure for the pick");
await openDock();
const POLY_READOUT = `/Mean/.test(document.getElementById("info-body")?.textContent ?? "")`;
const STAGE_RECT = `(() => { const r = document.getElementById("stage").getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height }; })()`;
async function pressStage(fx, fy) {
  const r = await evaluate(STAGE_RECT);
  const x = r.left + r.width * fx;
  const y = r.top + r.height * fy;
  await s("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await s("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  await sleep(200);
}
// The stage points tried, as fractions of its width and height; the first press that picks a polyhedron decides the point.
let polyPoint = null;
for (const fx of [0.5, 0.4, 0.6, 0.3, 0.7]) {
  for (const fy of [0.5, 0.4, 0.6]) {
    await pressStage(fx, fy);
    if (await evaluate(POLY_READOUT)) {
      polyPoint = [fx, fy];
      break;
    }
  }
  if (polyPoint) break;
}
result.pick = { picked: polyPoint !== null, shapesOn: await evaluate(POLY_READOUT) };
if (polyPoint) {
  await evaluate(CLICK_ITEM("Shapes"));
  await waitFor(`!${STAGE_SHOWN}.shapes`, "the shapes to hide for the pick");
  await pressStage(...polyPoint);
  result.pick.shapesOff = await evaluate(POLY_READOUT);
  result.pick.info = await evaluate(`document.getElementById("info-body")?.textContent?.slice(0, 80) ?? null`);
  await evaluate(CLICK_ITEM("Shapes"));
  await waitFor(`${STAGE_SHOWN}.shapes`, "the shapes to return for the pick");
}

// 5. Visible boxes, shut: its two ticks and its summary, each case waited for in the header's text. The default is Unit cell.
if (await evaluate(FOLDER_EXPANDED)) {
  await evaluate(TOGGLE_FOLDER);
  await waitFor(`!${FOLDER_EXPANDED}`, "the Visible objects folder to shut");
}
async function setBoxTicks(want) {
  for (const [label, on] of Object.entries({ "Unit cell": want.unitCell, "Display box": want.displayBox })) {
    if ((await evaluate(checkedIn(BOXES_FOLDER, label))) !== on) await evaluate(clickIn(BOXES_FOLDER, label));
  }
}
async function setObjectTicks(want) {
  for (const [label, on] of Object.entries({ Atoms: want.atoms, Bonds: want.bonds, Shapes: want.shapes })) {
    if ((await evaluate(ITEM_CHECKED(label))) !== on) await evaluate(CLICK_ITEM(label));
  }
}
const BOX_CASES = [
  ["Unit cell", { unitCell: true, displayBox: false }],
  ["Unit cell · Display box", { unitCell: true, displayBox: true }],
  ["Display box", { unitCell: false, displayBox: true }],
  ["None", { unitCell: false, displayBox: false }],
  ["Unit cell", { unitCell: true, displayBox: false }],
];
result.boxes = [];
for (const [text, ticks] of BOX_CASES) {
  await setBoxTicks(ticks);
  await waitFor(`${BOXES_SUMMARY} === ${JSON.stringify(text)}`, `the Visible boxes summary to read ${text}`);
  result.boxes.push({ text, summary: await evaluate(BOXES_SUMMARY), folderExpanded: await evaluate(BOXES_EXPANDED) });
}

// 6. The summaries' fit at 1280 x 800, both folders shut, in the light and the dark theme. Each case sets its ticks, waits for
// the header's text, and measures the header: the title on one line and not cut; the summary's text in its room, which is the
// header's content right of the title, less the 8 px gap; the gap is the space between the title's text and the summary's.
// The summary is a pseudo-element (style.css), so its room is measured from the header's box, and the text in its own font.
const OBJECT_CASES = [
  ["Atoms · Bonds · Shapes", { atoms: true, bonds: true, shapes: true }],
  ["Bonds · Shapes", { atoms: false, bonds: true, shapes: true }],
  ["Atoms · Shapes", { atoms: true, bonds: false, shapes: true }],
  ["Atoms · Bonds", { atoms: true, bonds: true, shapes: false }],
  ["Atoms", { atoms: true, bonds: false, shapes: false }],
  ["Bonds", { atoms: false, bonds: true, shapes: false }],
  ["Shapes", { atoms: false, bonds: false, shapes: true }],
  ["None", { atoms: false, bonds: false, shapes: false }],
];
const MEASURE_HEADER = (button) => `(() => {
  const button = ${button};
  const title = button.querySelector(":scope > .tp-fldv_t");
  const after = getComputedStyle(button, "::after");
  const style = getComputedStyle(button);
  const context = document.createElement("canvas").getContext("2d");
  context.font = \`\${after.fontWeight} \${after.fontSize} \${after.fontFamily}\`;
  const summaryWidth = context.measureText(button.dataset.summary).width;
  const titleRange = document.createRange();
  titleRange.selectNodeContents(title);
  const titleRight = titleRange.getBoundingClientRect().right;
  const contentRight = button.getBoundingClientRect().right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth);
  const gap = Math.round((contentRight - summaryWidth - titleRight) * 10) / 10;
  return {
    title: title.textContent.trim(),
    titleLines: new Set([...titleRange.getClientRects()].map((r) => Math.round(r.top))).size,
    titleClipped: title.scrollWidth > title.clientWidth,
    summary: button.dataset.summary,
    summaryWidth: Math.round(summaryWidth * 10) / 10,
    gap,
    fits: gap >= 8,
    font: after.fontFamily,
    condensedLoaded: [...document.fonts].some((face) => /Condensed/.test(face.family) && face.status === "loaded"),
  };
})()`;
async function measureHeaders() {
  const measured = { objects: {}, boxes: {} };
  for (const [text, ticks] of OBJECT_CASES) {
    await setObjectTicks(ticks);
    await waitFor(`${SUMMARY} === ${JSON.stringify(text)}`, `the Visible objects summary to read ${text}`);
    measured.objects[text] = await evaluate(MEASURE_HEADER(FOLDER_TITLE));
  }
  for (const [text, ticks] of BOX_CASES.slice(0, 4)) {
    await setBoxTicks(ticks);
    await waitFor(`${BOXES_SUMMARY} === ${JSON.stringify(text)}`, `the Visible boxes summary to read ${text}`);
    measured.boxes[text] = await evaluate(MEASURE_HEADER(BOXES_TITLE));
  }
  return measured;
}
for (const folder of [FOLDER_EXPANDED, BOXES_EXPANDED]) {
  if (await evaluate(folder)) await evaluate(folder === FOLDER_EXPANDED ? TOGGLE_FOLDER : `${BOXES_TITLE}.click()`);
}
await waitFor(`!${FOLDER_EXPANDED} && !${BOXES_EXPANDED}`, "both folders to shut for the summaries");
result.fit = { light: await measureHeaders() };
const lightBackground = await evaluate("getComputedStyle(document.body).backgroundColor");
await evaluate(`(() => { const button = document.getElementById("theme-button"); button.click(); button.click(); return true; })()`);
await waitFor(`getComputedStyle(document.body).backgroundColor !== ${JSON.stringify(lightBackground)}`, "the dark theme");
result.fit.dark = await measureHeaders();
// The dark screenshot: both folders shut, every tick on (the longest summaries), the dock at the top.
await setObjectTicks({ atoms: true, bonds: true, shapes: true });
await setBoxTicks({ unitCell: true, displayBox: true });
await waitFor(`${SUMMARY} === "Atoms · Bonds · Shapes" && ${BOXES_SUMMARY} === "Unit cell · Display box"`, "the full summaries for the dark shot");
await evaluate(SCROLL_DOCK_TOP);
await shot("visible-folders-dark");
result.pageErrors = await evaluate("window.__pageErrors");

connection.close();
process.stdout.write(JSON.stringify(result));
