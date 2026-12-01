// Labels and their elements, in headless Chrome, read by tests/test_browser_labels.py. The page is the hosted viewer, and the
// files the driver drops are served beside it in drop/. A small PDB (OW, HW1, HW2, CA) opens with one Atoms folder per
// label; the element of CA is changed in the dock and the color, the element and the config's labels.elements follow. A PDB
// of 25 labels shows the filter box, a small one does not. A PDB with a label that has no element gets the card: Open with a
// pick writes it to the config, Open with none draws the atoms as unknown. Desktop and phone screenshots go to the
// folder given. Prints one JSON document.
//
// Usage: node labels.mjs <devtools-port> <base-url> [screenshot-dir]
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { connect } from "./cdp.mjs";

const [portText, base, shotDir = null] = process.argv.slice(2);
const POLL_MS = 100;
const WAIT_MS = 60000;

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
  const state = await evaluate(`JSON.stringify({ title: document.title, errors: window.__pageErrors ?? null,
    card: document.querySelector('[data-testid="home"]')?.innerText.slice(0, 300) ?? null })`);
  throw new Error(`timeout waiting for ${what}: ${state}`);
}

// Drops files on the window as the browser does: each name is fetched from drop/ beside the page and becomes a File.
async function drop(names) {
  await evaluate(`(async () => {
    const transfer = new DataTransfer();
    for (const name of ${JSON.stringify(names)}) {
      const bytes = await (await fetch(new URL("drop/" + name, ${JSON.stringify(base)}))).arrayBuffer();
      transfer.items.add(new File([bytes], name, { type: "application/octet-stream" }));
    }
    window.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
    return true;
  })()`);
}

// A mouse click on the element the expression finds, at its center.
async function clickOn(expression) {
  await evaluate(`(${expression}).scrollIntoView({ block: "nearest" })`);
  await sleep(250);
  const at = await evaluate(`(() => { const r = (${expression}).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await s("Input.dispatchMouseEvent", { type: "mouseMoved", ...at, button: "none", buttons: 0 });
  await s("Input.dispatchMouseEvent", { type: "mousePressed", ...at, button: "left", buttons: 1, clickCount: 1 });
  await s("Input.dispatchMouseEvent", { type: "mouseReleased", ...at, button: "left", buttons: 0, clickCount: 1 });
}

async function shoot(name) {
  if (shotDir === null) return;
  await evaluate(`new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))`);
  const { data } = await s("Page.captureScreenshot", { format: "png" });
  await mkdir(shotDir, { recursive: true });
  await writeFile(join(shotDir, name), Buffer.from(data, "base64"));
}

const CONFIG = `window.__gemmyConfig()`;
const ELEMENTS = `(window.__gemmyAtomElements?.() ?? [])`;
const dockOpen = `document.documentElement.dataset.dock === "open"`;
// The Atoms section's folders, by their title (the label), and a folder's row by its label.
const folder = (title) =>
  `[...document.querySelectorAll("#inspector .tp-fldv")].find((f) => f.querySelector(":scope > .tp-fldv_b")?.title === ${JSON.stringify(title)})`;
// The folders on show: a folder the filter hides, or one on the tab page that is not shown, has no offsetParent.
const folderTitles = `[...document.querySelectorAll("#inspector .tp-fldv > .tp-fldv_b")].filter((b) => b.offsetParent !== null).map((b) => b.title)`;
// The Atoms section's tab blade: its tabs by title, and the page shown.
const TABS = `[...document.querySelectorAll("#inspector .tp-tbiv")]`;
const tabItem = (title) => `(${TABS}).find((t) => t.textContent.trim() === ${JSON.stringify(title)})`;
// The label filter is a Tweakpane text row labeled "Filter" in the Atoms section (its input).
const FILTER = `([...document.querySelectorAll('#inspector .tp-lblv')].find((r) => r.querySelector('.tp-lblv_l')?.textContent.trim() === 'Filter')?.querySelector('input') ?? null)`;

// Chooses a tab of the Atoms section, as a click on its title does.
async function chooseTab(title) {
  await waitFor(tabItem(title), `the ${title} tab`);
  if (!(await evaluate(`(${tabItem(title)}).classList.contains("tp-tbiv-sel")`))) {
    await clickOn(`(${tabItem(title)}).querySelector("button")`);
  }
  await waitFor(`(${tabItem(title)}).classList.contains("tp-tbiv-sel")`, `${title} to be chosen`);
  await sleep(300);
}

// A row of a folder, by its label (a label may carry "(mixed)" after it).
const row = (title, label) =>
  `[...(${folder(title)}).querySelectorAll(".tp-lblv")].find((r) => r.querySelector(".tp-lblv_l")?.textContent.trim().startsWith(${JSON.stringify(label)}))`;

// Types a value into a row's text field as a user does: a press focuses it, its text is selected and replaced, Enter commits.
async function setField(title, label, text) {
  const field = `(${row(title, label)}).querySelector(".tp-coltxtv input, input.tp-txtv_i")`;
  await clickOn(field);
  await evaluate(`(${field}).select()`);
  await s("Input.insertText", { text });
  await s("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: "\r" });
  await s("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
}

const STYLES = `window.__gemmyAtomStyles()`;
const styleOf = (label) => `(${STYLES}).find((atom) => atom.label === ${JSON.stringify(label)})`;

async function openDock(phone) {
  if (await evaluate(dockOpen)) return;
  await waitFor(phone ? `document.getElementById("customize-button")` : `document.getElementById("inspector-tab")`, "the dock's opener");
  await clickOn(phone ? `document.getElementById("customize-button")` : `document.getElementById("inspector-tab")`);
  await waitFor(dockOpen, "the dock to open");
  await sleep(600);
}

// Opens a folder (Tweakpane's fold is its title's button) and waits until its body has a height.
async function openFolder(title) {
  const expanded = await evaluate(`(${folder(title)}).classList.contains("tp-fldv-expanded")`);
  if (!expanded) await clickOn(`(${folder(title)}).querySelector(":scope > .tp-fldv_b")`);
  await waitFor(`(${folder(title)}).querySelector(":scope > .tp-fldv_c").getBoundingClientRect().height > 20`, `${title} to open`);
  await sleep(300);
}

// The folder on show with this title (the same title can be on both tabs of a section: the other page has no offsetParent).
const visibleFolder = (title) =>
  `[...document.querySelectorAll("#inspector .tp-fldv")].find((f) => f.querySelector(":scope > .tp-fldv_b")?.title === ${JSON.stringify(title)} && f.offsetParent !== null)`;

// A button of a folder on show, by its title.
const buttonIn = (folderTitle, text) =>
  `[...(${visibleFolder(folderTitle)}).querySelectorAll(".tp-btnv_b")].find((b) => b.textContent.trim() === ${JSON.stringify(text)})`;

// A section's header trigger in the dock, by its title ("Atoms", "Bonds"), brought to the top of the dock's scroll.
const sectionHeader = (title) =>
  `[...document.querySelectorAll("#inspector button")].find((b) => b.textContent.trim() === ${JSON.stringify(title)})`;

async function showSection(title) {
  await waitFor(sectionHeader(title), `the ${title} header`);
  await evaluate(`(${sectionHeader(title)}).scrollIntoView({ block: "start" })`);
  await sleep(300);
}

// A list row of a folder on show, by its label: chooses an option by its text, as a user picks it from the list.
async function chooseInList(folderTitle, label, text) {
  await evaluate(`(() => {
    const row = [...(${visibleFolder(folderTitle)}).querySelectorAll(".tp-lblv")].find((r) => r.querySelector(".tp-lblv_l")?.textContent.trim() === ${JSON.stringify(label)});
    const select = row.querySelector("select");
    select.selectedIndex = [...select.options].findIndex((option) => option.textContent === ${JSON.stringify(text)});
    select.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
}

// The Bonds section for a water (OW, HW1, HW2) and a carbon: Re-detect writes one element rule (H-O), a label rule HW1-OW
// with a smaller window is added on the Labels tab, and the H-O folder then reads "mixed". `tag` names the screenshots.
async function bondsFlow(tag) {
  await showSection("Atoms");
  await shoot(`atoms-header-${tag}.png`);
  await showSection("Bonds");
  await chooseTab("Elements");
  await waitFor(visibleFolder("Detect from radii"), "the Bonds Detect group");
  await clickOn(buttonIn("Detect from radii", "Re-detect"));
  await waitFor(`${CONFIG}.bonds.length > 0 && (${folderTitles}).includes("H–O")`, "the detected H–O rule");
  const detected = await evaluate(`${CONFIG}.bonds.map((rule) => [rule.a, rule.b, rule.match])`);
  await openFolder("H–O");
  await showSection("Bonds");
  await shoot(`bonds-elements-${tag}.png`);
  const mixedBefore = await evaluate(`(${row("H–O", "Window")}).querySelector(".tp-lblv_l").textContent.trim()`);
  await chooseTab("Labels");
  await showSection("Bonds");
  await clickOn(`document.querySelector('[aria-label="Add a bond"]')`);
  await waitFor(visibleFolder("New bond"), "the New bond row on the Labels tab");
  await chooseInList("New bond", "First atom", "HW1");
  await chooseInList("New bond", "Second atom", "OW");
  await clickOn(buttonIn("New bond", "Add bond"));
  await waitFor(`${CONFIG}.bonds.some((rule) => rule.match === "labels")`, "the HW1–OW label rule");
  await waitFor(`(${folderTitles}).includes("HW1–OW")`, "the HW1–OW folder");
  await showSection("Bonds");
  await shoot(`bonds-labels-${tag}.png`);
  const added = await evaluate(`${CONFIG}.bonds.map((rule) => [rule.a, rule.b, rule.match, rule.max_distance])`);
  const labelsTabTitles = await evaluate(folderTitles);
  // The bond-rule folder's header with its title: the title is shown in full (not cut by the header's room).
  const labelHeader = await evaluate(`(() => { const t = (${folder("HW1–OW")}).querySelector(":scope > .tp-fldv_b > .tp-fldv_t");
    const range = document.createRange(); range.selectNodeContents(t);
    return { text: t.textContent.trim(), clipped: t.scrollWidth > t.clientWidth, lines: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size }; })()`);
  await chooseTab("Elements");
  await showSection("Bonds");
  await waitFor(`(${row("H–O", "Window")}).querySelector(".tp-lblv_l").textContent.includes("mixed")`, "H–O to read mixed");
  await shoot(`bonds-elements-mixed-${tag}.png`);
  const mixedAfter = await evaluate(`(${row("H–O", "Window")}).querySelector(".tp-lblv_l").textContent.trim()`);
  const elementsTabTitles = await evaluate(folderTitles);
  // A second rule for the pair H–O: the new folder is the one shown (open, flashing), last of its pair, titled by its window;
  // the old rule's folder keeps its own open state.
  const pairFolders = `[...document.querySelectorAll("#inspector .tp-fldv")].filter((f) => f.offsetParent !== null && f.querySelector(":scope > .tp-fldv_b")?.title.startsWith("H–O"))`;
  const pairState = () => evaluate(`(${pairFolders}).map((f) => ({ title: f.querySelector(":scope > .tp-fldv_b").title,
    open: f.classList.contains("tp-fldv-expanded"), flash: f.classList.contains("dock-flash") }))`);
  await clickOn(`document.querySelector('[aria-label="Add a bond"]')`);
  await waitFor(visibleFolder("New bond"), "the New bond row on the Elements tab");
  await chooseInList("New bond", "First atom", "H");
  await chooseInList("New bond", "Second atom", "O");
  await clickOn(buttonIn("New bond", "Add bond"));
  await waitFor(`(${pairFolders}).length === 2 && (${pairFolders}).some((f) => f.classList.contains("dock-flash"))`, "the second H–O folder to flash");
  const second = { state: await pairState(), windows: await evaluate(`${CONFIG}.bonds.filter((rule) => rule.match === "elements").map((rule) => [rule.min_distance, rule.max_distance])`) };
  return {
    second,
    detected,
    mixedBefore,
    added,
    labelsTabTitles,
    labelHeader,
    mixedAfter,
    elementsTabTitles,
  };
}

// The Element row's list of a folder: chooses an element by its text, as a user picks it from the list.
async function chooseElement(title, text) {
  await evaluate(`(() => {
    const row = [...(${folder(title)}).querySelectorAll(".tp-lblv")].find((r) => r.querySelector(".tp-lblv_l")?.textContent.trim() === "Element");
    const select = row.querySelector("select");
    select.selectedIndex = [...select.options].findIndex((option) => option.textContent === ${JSON.stringify(text)});
    select.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
}

await s("Page.enable");
await s("Runtime.enable");
await s("Page.addScriptToEvaluateOnNewDocument", { source: "window.__gemmyTest = true;" });
await s("Page.addScriptToEvaluateOnNewDocument", { source: `window.__pageErrors = [];
  window.addEventListener("error", (event) => window.__pageErrors.push(String(event.message) + " " + (event.error?.stack ?? "").slice(0, 600)));
  window.addEventListener("unhandledrejection", (event) => window.__pageErrors.push("rejected: " + String(event.reason)));` });
await s("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
if (!(await evaluate(`!!document.createElement("canvas").getContext("webgl2")`))) {
  console.error("WebGL 2 did not start");
  connection.close();
  process.exit(3);
}
await s("Page.navigate", { url: base });
await waitFor(`window.__gemmyPlayback && document.documentElement.dataset.mode === "wide"`, "the page");
await waitFor(`!document.body.classList.contains("booting")`, "the page to reveal");

const result = {};

// 1. A small PDB: one folder per label, sorted by element then label; no filter box; the header says the element and count.
await drop(["small.pdb"]);
await waitFor(`document.title === "gemmy: small.pdb" && ${ELEMENTS}.length > 0`, "small.pdb to show");
await openDock(false);
await chooseTab("Labels");
await waitFor(`(${folderTitles}).includes("CA")`, "the Atoms folders");
result.small = {
  tabs: await evaluate(`(${TABS}).map((t) => t.textContent.trim())`),
  card: await evaluate(`document.querySelector('[data-testid="labels"]') !== null`),
  folders: await evaluate(`(${folderTitles}).filter((title) => ["OW", "HW1", "HW2", "CA"].includes(title))`),
  filter: await evaluate(`${FILTER} !== null`),
  summaries: await evaluate(`["OW", "HW1", "HW2", "CA"].map((t) => (${folder("CA")}).ownerDocument.querySelector("#inspector .tp-fldv > .tp-fldv_b[title='" + t + "']").dataset.summary)`),
};

// 1b. The Elements tab: H's radius moves HW1 and HW2 together; HW1's own color (Labels tab) moves HW1 alone, and H's
// folder then reads "mixed" for its color.
const owBefore = await evaluate(`JSON.stringify(${styleOf("OW")})`);
await chooseTab("Elements");
await openFolder("H");
result.elementsTab = {
  folders: await evaluate(folderTitles),
  summary: await evaluate(`(${folder("H")}).querySelector(":scope > .tp-fldv_b").dataset.summary`),
  mixedBefore: await evaluate(`(${row("H", "Color")}).textContent`),
};
const radiusBefore = await evaluate(`${styleOf("HW1")}.radius`); // the scheme's: opening writes no element style
await setField("H", "Radius", "0.9");
// Tweakpane snaps a typed number to its step, so the radius is read back from the config.
await waitFor(`${CONFIG}.element_styles.H?.radius !== undefined && ${CONFIG}.element_styles.H.radius !== ${radiusBefore}`, "H's radius to be written");
const radius = await evaluate(`${CONFIG}.element_styles.H.radius`);
await waitFor(`${styleOf("HW1")}.radius === ${radius} && ${styleOf("HW2")}.radius === ${radius}`, "HW1 and HW2 to take H's radius");
result.hRadius = {
  radius,
  before: radiusBefore,
  hw1: await evaluate(`${styleOf("HW1")}.radius`),
  hw2: await evaluate(`${styleOf("HW2")}.radius`),
  ow: await evaluate(`JSON.stringify(${styleOf("OW")}) === ${JSON.stringify(owBefore)}`),
  written: await evaluate(`${CONFIG}.element_styles.H.radius`),
};
await chooseTab("Labels");
await openFolder("HW1");
const hw2Color = await evaluate(`JSON.stringify(${styleOf("HW2")}.color)`);
await setField("HW1", "Color", "#ff0000ff");
await waitFor(`JSON.stringify(${styleOf("HW1")}.color) === "[1,0,0,1]"`, "HW1 to turn red");
result.hw1Color = {
  hw1: await evaluate(`${styleOf("HW1")}.color`),
  hw2Same: await evaluate(`JSON.stringify(${styleOf("HW2")}.color) === ${JSON.stringify(hw2Color)}`),
  hw1Radius: await evaluate(`${styleOf("HW1")}.radius === ${radius}`),
  own: await evaluate(`${CONFIG}.elements.HW1`),
};
await shoot("tab-labels-desktop.png");
await chooseTab("Elements");
await openFolder("H");
result.mixed = {
  color: await evaluate(`(${row("H", "Color")}).querySelector(".tp-lblv_l").textContent.trim()`),
  radius: await evaluate(`(${row("H", "Radius")}).querySelector(".tp-lblv_l").textContent.trim()`),
};
await shoot("tab-elements-desktop.png");
await chooseTab("Labels");

// 1b2. A tab switch keeps the tab bar the user clicked where it is on screen: with Bonds in view, its Labels tab is clicked
// and the Atoms tab bar above it changes height, but the Bonds tab bar does not move.
const tabBar = (index) => `document.querySelectorAll("#inspector .tp-tabv")[${index}]`;
await chooseTab("Elements");
await showSection("Bonds");
const atomsHeightBefore = await evaluate(`${tabBar(0)}.getBoundingClientRect().height`);
const bondsTopBefore = await evaluate(`${tabBar(1)}.getBoundingClientRect().top`);
const bondsLabels = `[...${tabBar(1)}.querySelectorAll(".tp-tbiv")].find((t) => t.textContent.trim() === "Labels").querySelector("button")`;
await clickOn(bondsLabels);
await waitFor(`${tabBar(0)}.getBoundingClientRect().height !== ${atomsHeightBefore}`, "the Atoms tab bar to change height");
await sleep(300);
result.tabAnchor = {
  bondsTabs: await evaluate(`[...${tabBar(1)}.querySelectorAll(".tp-tbiv")].map((t) => t.textContent.trim())`),
  bondsMove: (await evaluate(`${tabBar(1)}.getBoundingClientRect().top`)) - bondsTopBefore,
  atomsHeight: [atomsHeightBefore, await evaluate(`${tabBar(0)}.getBoundingClientRect().height`)],
};

// 1c. Bonds, on a water: the detection's one H-O element rule, a label rule that takes one pair, and the "mixed" mark.
await drop(["water.pdb"]);
await waitFor(`document.title === "gemmy: water.pdb" && ${ELEMENTS}.length > 0`, "water.pdb to show");
result.bonds = await bondsFlow("desktop");
await chooseTab("Labels");
await drop(["small.pdb"]);
await waitFor(`document.title === "gemmy: small.pdb" && ${ELEMENTS}.length > 0`, "small.pdb to show again");
await waitFor(`(${folderTitles}).includes("CA")`, "the Atoms folders again");

// 2. CA's element is changed in the dock: its color, the element of its atoms and labels.elements follow.
await openFolder("CA");
const before = await evaluate(`JSON.stringify(${styleOf("CA")}.color)`);
await shoot("a-atoms-small-desktop.png");
await chooseElement("CA", "Ca");
await waitFor(`${CONFIG}.labels.elements.CA === "Ca"`, "labels.elements.CA to be written");
await waitFor(`${ELEMENTS}.includes("Ca")`, "the scene to draw CA as calcium");
await waitFor(`JSON.stringify(${styleOf("CA")}.color) !== ${JSON.stringify(before)}`, "CA to take calcium's color");
result.change = {
  labelsElements: await evaluate(`${CONFIG}.labels.elements`),
  colorChanged: await evaluate(`JSON.stringify(${styleOf("CA")}.color) !== ${JSON.stringify(before)}`),
  elementStyles: await evaluate(`Object.keys(${CONFIG}.element_styles).sort()`),
  elements: await evaluate(`[...new Set(${ELEMENTS})].sort()`),
  summary: await evaluate(`(${folder("CA")}).querySelector(":scope > .tp-fldv_b").dataset.summary`),
};

// 3. A PDB of 25 labels: the filter box shows, and filters the folders.
await drop(["many.pdb"]);
await waitFor(`document.title === "gemmy: many.pdb" && ${FILTER} !== null`, "many.pdb and its filter box");
await shoot("b-atoms-filter-desktop.png");
const all = await evaluate(`(${folderTitles}).length`);
const order = await evaluate(folderTitles);
await evaluate(`(() => { const box = ${FILTER}; box.focus(); })()`);
await s("Input.insertText", { text: "C2" });
await waitFor(`(${folderTitles}).length < ${all}`, "the filter to cut the folders");
result.many = { filter: true, order, titles: await evaluate(folderTitles) };
// The filter as the reader sees it with "C1" typed (the Atoms section, desktop).
await evaluate(`(() => { const box = ${FILTER}; box.focus(); box.select(); })()`);
await s("Input.insertText", { text: "C1" });
await waitFor(`(${folderTitles}).includes("C1") && !(${folderTitles}).includes("C2")`, "the filter to show C1");
await shoot("filter-native.png");

// 4. A PDB with a label that has no element: the card lists only that label; Open with a pick writes labels.elements.
await drop(["unknown.pdb"]);
await waitFor(`document.querySelector('[data-testid="labels"]')`, "the labels card");
result.card = await evaluate(`(() => {
  const card = document.querySelector('[data-testid="labels"]');
  return { text: card.innerText, rows: [...card.querySelectorAll("li")].map((li) => li.innerText.split("\\n")[0]) };
})()`);
await shoot("c-card-desktop.png");
// The picker is searchable: it opens, "zinc" finds Zn by its name, and Enter takes it.
const TRIGGER = `document.querySelector('[data-testid="labels-pick-QX"]')`;
const SEARCH = `document.querySelector('[data-testid="element-search"]')`;
const OPTIONS = `[...document.querySelectorAll('[role="option"]')].map((o) => o.dataset.symbol)`;
await clickOn(TRIGGER);
await waitFor(SEARCH, "the element search");
result.searchAll = await evaluate(`(${OPTIONS}).length`);
await s("Input.insertText", { text: "zinc" });
await waitFor(`(${OPTIONS}).join() === "Zn"`, "the search to find Zn by its name");
await shoot("c-card-picker-desktop.png");
await s("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
await s("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
await waitFor(`!${SEARCH} && ${TRIGGER}.textContent.trim() === "Zn"`, "Zn to be picked");
await clickOn(`document.querySelector('[data-testid="labels-open"]')`);
await waitFor(`document.title === "gemmy: unknown.pdb" && ${ELEMENTS}.length > 0`, "unknown.pdb to show");
result.picked = { elements: await evaluate(`[...new Set(${ELEMENTS})].sort()`), config: await evaluate(`${CONFIG}.labels.elements`) };

// 5. The same file opened with no pick: the atoms are drawn as unknown (X), and the Atoms list shows "?".
await drop(["unknown2.pdb"]);
await waitFor(`document.querySelector('[data-testid="labels"]')`, "the labels card again");
await clickOn(`document.querySelector('[data-testid="labels-open"]')`);
await waitFor(`document.title === "gemmy: unknown2.pdb" && ${ELEMENTS}.length > 0`, "unknown2.pdb to show");
result.unpicked = { elements: await evaluate(`[...new Set(${ELEMENTS})].sort()`), config: await evaluate(`${CONFIG}.labels.elements`) };

// The phone: the Atoms list and the card at 390 x 844.
if (shotDir) {
  await s("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(500);
  await drop(["small.pdb"]);
  await waitFor(`document.title === "gemmy: small.pdb" && ${ELEMENTS}.length > 0`, "small.pdb on the phone");
  await openDock(true);
  await waitFor(`(${folderTitles}).includes("CA")`, "the Atoms folders on the phone");
  await openFolder("CA");
  await shoot("a-atoms-small-phone.png");
  await drop(["water.pdb"]);
  await waitFor(`document.title === "gemmy: water.pdb" && ${ELEMENTS}.length > 0`, "water.pdb on the phone");
  await openDock(true);
  result.bondsPhone = await bondsFlow("phone");
  await chooseTab("Labels");
  await drop(["small.pdb"]);
  await waitFor(`document.title === "gemmy: small.pdb" && ${ELEMENTS}.length > 0`, "small.pdb on the phone again");
  await openDock(true);
  await waitFor(`(${folderTitles}).includes("CA")`, "the Atoms folders on the phone again");
  await openFolder("HW1");
  await setField("HW1", "Color", "#ff0000ff");
  await waitFor(`JSON.stringify(${styleOf("HW1")}.color) === "[1,0,0,1]"`, "HW1 to turn red on the phone");
  await shoot("tab-labels-phone.png");
  await chooseTab("Elements");
  await openFolder("H");
  await shoot("tab-elements-phone.png");
  await chooseTab("Labels");
  await drop(["many.pdb"]);
  await waitFor(`document.title === "gemmy: many.pdb"`, "many.pdb on the phone");
  await openDock(true);
  await waitFor(`${FILTER} !== null`, "the filter box on the phone");
  await shoot("b-atoms-filter-phone.png");
  await drop(["unknown3.pdb"]);
  await waitFor(`document.querySelector('[data-testid="labels"]')`, "the labels card on the phone");
  await clickOn(TRIGGER);
  await waitFor(SEARCH, "the element search on the phone");
  await s("Input.insertText", { text: "z" });
  await waitFor(`(${OPTIONS}).includes("Zn")`, "the phone's search results");
  await shoot("c-card-phone.png");
}

result.pageErrors = await evaluate(`window.__pageErrors ?? []`);
console.log(JSON.stringify(result));
connection.close();
