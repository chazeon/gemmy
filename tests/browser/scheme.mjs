// The color model, in headless Chrome, read by tests/test_browser_scheme.py. Files are dropped (a small PDB, a POSCAR crystal, a
// silica with two Si labels, benzene, a water), the Atoms scheme is switched through every choice and back to Auto, colors are
// set by hand (a label, an element, a shape, a bond), the Bonds scheme is switched between By atoms and Gray, a scheme change is
// undone (the config restored), and a config is exported and dropped again. After each step the drawn colors of the atoms, the
// shapes and the bonds' halves are read from the page. Prints one JSON document.
//
// Usage: node scheme.mjs <devtools-port> <base-url>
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

// Drops files on the window as the browser does: each name is fetched from drop/ beside the page and becomes a File; `texts`
// are files made here (an exported config), as {name, text}.
async function drop(names, texts = []) {
  await evaluate(`(async () => {
    const transfer = new DataTransfer();
    for (const name of ${JSON.stringify(names)}) {
      const bytes = await (await fetch(new URL("drop/" + name, ${JSON.stringify(base)}))).arrayBuffer();
      transfer.items.add(new File([bytes], name, { type: "application/octet-stream" }));
    }
    for (const { name, text } of ${JSON.stringify(texts)}) transfer.items.add(new File([text], name, { type: "text/plain" }));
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
const dockOpen = `document.documentElement.dataset.dock === "open"`;
// The folders on the page that is shown, by their title (the label, the pair or the shape).
const folder = (title) =>
  `[...document.querySelectorAll("#inspector .tp-fldv")].find((f) => f.querySelector(":scope > .tp-fldv_b")?.title === ${JSON.stringify(title)} && f.offsetParent !== null)`;
const TABS = `[...document.querySelectorAll("#inspector .tp-tbiv")]`;
const tabItems = (title) => `(${TABS}).filter((t) => t.textContent.trim() === ${JSON.stringify(title)} && t.offsetParent !== null)`;

// Chooses a tab of every section that has the tabs, as a click on its title does.
async function chooseTab(title) {
  await waitFor(`(${tabItems(title)}).length > 0`, `the ${title} tab`);
  const count = await evaluate(`(${tabItems(title)}).length`);
  for (let at = 0; at < count; at++) {
    const item = `(${tabItems(title)})[${at}]`;
    if (!(await evaluate(`(${item}).classList.contains("tp-tbiv-sel")`))) await clickOn(`(${item}).querySelector("button")`);
  }
  await sleep(300);
}

// A row of a folder on show, by its label (a label may carry "(mixed)" after it).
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

async function openDock() {
  if (await evaluate(dockOpen)) return;
  await waitFor(`document.getElementById("inspector-tab")`, "the dock's opener");
  await clickOn(`document.getElementById("inspector-tab")`);
  await waitFor(dockOpen, "the dock to open");
  await sleep(600);
}

async function openFolder(title) {
  const expanded = await evaluate(`(${folder(title)}).classList.contains("tp-fldv-expanded")`);
  if (!expanded) await clickOn(`(${folder(title)}).querySelector(":scope > .tp-fldv_b")`);
  await waitFor(`(${folder(title)}).querySelector(":scope > .tp-fldv_c").getBoundingClientRect().height > 20`, `${title} to open`);
  await sleep(300);
}

// The "Color scheme" rows on show: the Atoms section's first, the Bonds section's second.
const schemeSelect = (which) =>
  `([...document.querySelectorAll("#inspector .tp-lblv")].filter((r) => r.querySelector(".tp-lblv_l")?.textContent.trim() === "Color scheme" && r.offsetParent !== null)[${which}].querySelector("select"))`;

async function chooseIn(which, text) {
  await evaluate(`(() => { const select = ${schemeSelect(which)};
    select.selectedIndex = [...select.options].findIndex((option) => option.textContent === ${JSON.stringify(text)});
    select.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await sleep(500);
}
const chooseScheme = (text) => chooseIn(0, text);
const chooseBondScheme = (text) => chooseIn(1, text);
const shownScheme = (which) => evaluate(`${schemeSelect(which)}.options[${schemeSelect(which)}.selectedIndex].textContent`);

// A button of the Atoms section, by its title.
const buttonOf = (title) => `[...document.querySelectorAll("#inspector .tp-btnv_b")].find((b) => b.textContent.trim() === ${JSON.stringify(title)} && b.offsetParent !== null)`;

await s("Page.enable");
await s("Runtime.enable");
await s("Page.addScriptToEvaluateOnNewDocument", { source: "window.__gemmyTest = true;" });
await s("Page.addScriptToEvaluateOnNewDocument", { source: `window.__pageErrors = [];
  window.addEventListener("error", (event) => window.__pageErrors.push(String(event.message)));
  window.addEventListener("unhandledrejection", (event) => window.__pageErrors.push("rejected: " + String(event.reason)));` });
await s("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
if (!(await evaluate(`!!document.createElement("canvas").getContext("webgl2")`))) {
  console.error("WebGL 2 did not start");
  connection.close();
  process.exit(3);
}

async function load() {
  await s("Page.navigate", { url: base });
  await waitFor(`window.__gemmyPlayback && document.documentElement.dataset.mode === "wide"`, "the page");
  await waitFor(`!document.body.classList.contains("booting")`, "the page to reveal");
}

// What is drawn: the color of each label's atom, of each shape, and the halves of each bond; what the config says.
async function read() {
  await evaluate(`new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))`);
  return evaluate(`({
    drawn: Object.fromEntries(window.__gemmyAtomStyles().map((atom) => [atom.label, atom.color])),
    shapes: Object.fromEntries(window.__gemmyShapeStyles().map((shape) => [shape.name, shape.color])),
    shapeColors: window.__gemmyShapeStyles().map((shape) => shape.color),
    bonds: window.__gemmyBondStyles(),
    scheme: window.__gemmyConfig().scheme,
  })`);
}

const dropFile = async (name, title, texts = []) => {
  await drop(name === null ? [] : Array.isArray(name) ? name : [name], texts);
  await waitFor(`document.title.startsWith("gemmy: ${title}") && (window.__gemmyAtomElements?.() ?? []).length > 0`, `${title} to show`);
  await openDock();
  await sleep(500);
};

// Runs the switching sequence: each choice in `order`, then Auto, twice over; `between` runs after each switch.
async function cycle(order, between = async () => {}) {
  const steps = [];
  for (let round = 0; round < 2; round++) {
    for (const choice of [...order, "Auto"]) {
      await chooseScheme(choice);
      await between();
      steps.push({ choice, ...(await read()) });
    }
  }
  return steps;
}

const result = {};
await load();

// (b) the untouched PDB: the Atoms scheme row lists the choices, and each one draws its colors.
await dropFile("small.pdb", "small.pdb");
result.options = await evaluate(`[...${schemeSelect(0)}.options].map((option) => option.textContent)`);
const others = result.options.filter((text) => text !== "Auto");
await chooseTab("Labels");
result.start = await read();
result.pdb = await cycle(others);
await shoot("atoms-scheme.png");

// (c) HW1's color set by hand in Labels, and (d) H's color set by hand in Elements: both survive every switch.
await dropFile("small.pdb", "small.pdb");
await chooseTab("Labels");
await openFolder("HW1");
await setField("HW1", "Color", "#ff0000ff");
await waitFor(`JSON.stringify(window.__gemmyAtomStyles().find((a) => a.label === "HW1").color) === "[1,0,0,1]"`, "HW1 to turn red");
result.label = await cycle(others);
await chooseTab("Elements");
await openFolder("H");
await setField("H", "Color", "#00ff00ff");
await waitFor(`JSON.stringify(window.__gemmyAtomStyles().find((a) => a.label === "HW2").color) === "[0,1,0,1]"`, "H to turn green");
let tab = "Elements";
result.element = await cycle(others, async () => {
  tab = tab === "Elements" ? "Labels" : "Elements";
  await chooseTab(tab);
});

// (a) a POSCAR crystal: one page, no tabs.
await dropFile("rocksalt.poscar", "rocksalt.poscar");
result.crystal = await cycle(others);

// (g) silica (two Si labels): the polyhedron follows its center through the scheme, the element color and the label color;
// Reset colors to scheme returns it to the scheme.
await dropFile("silica.poscar", "silica.poscar");
result.silica = { start: await read() };
await chooseScheme("Jmol");
result.silica.jmol = await read();
await chooseTab("Elements");
await openFolder("Si");
await setField("Si", "Color", "#ff0000ff");
await waitFor(`Object.values(window.__gemmyShapeStyles()).some((s) => JSON.stringify(s.color) === "[1,0,0,1]")`, "the polyhedron to follow Si");
result.silica.element = await read();
await chooseTab("Labels");
await openFolder("Si");
await setField("Si", "Color", "#00ff00ff");
await waitFor(`Object.values(window.__gemmyShapeStyles()).some((s) => JSON.stringify(s.color) === "[0,1,0,1]")`, "the polyhedron to follow the Si label");
result.silica.label = await read();
await chooseScheme("VESTA");
result.silica.afterScheme = await read();
await clickOn(buttonOf("Reset colors to scheme"));
await sleep(600);
result.silica.reset = await read();
result.silica.resetConfig = await evaluate(`({
  labels: Object.values(${CONFIG}.elements).map((entry) => entry.color),
  elements: Object.values(${CONFIG}.element_styles).map((entry) => entry.color),
  shapes: ${CONFIG}.polyhedra.map((rule) => rule.color),
})`);

// (h) a polyhedron color set by hand in the Shapes section stays through every switch.
await dropFile("stishovite.poscar", "stishovite.poscar");
const shapeTitle = await evaluate(`(() => { const rule = ${CONFIG}.polyhedra[0]; return rule.center + " (" + rule.ligands.join(", ") + ")"; })()`);
await openFolder(shapeTitle);
await setField(shapeTitle, "Color", "#ff00ffff");
await waitFor(`JSON.stringify(window.__gemmyShapeStyles()[0].color) === "[1,0,1,1]"`, "the polyhedron to turn magenta");
result.handShape = { title: shapeTitle, steps: await cycle(others) };

// (i) a molecule with a ring: the ring follows its first atom's color, and an element color set by hand.
await dropFile("benzene.pdb", "benzene.pdb");
result.ring = { start: await read(), steps: await cycle(others) };
await chooseTab("Elements");
await openFolder("C");
await setField("C", "Color", "#00ff00ff");
await waitFor(`Object.values(window.__gemmyShapeStyles()).some((s) => JSON.stringify(s.color) === "[0,1,0,1]")`, "the ring to follow C");
result.ringHand = await cycle(others);

// The Bonds scheme: a water's bonds are two halves in its atoms' colors; Gray draws them in the material's gray; a bond
// color set by hand stays through the Bonds and the Atoms scheme.
await dropFile("water.pdb", "water.pdb");
await chooseTab("Elements");
result.bonds = { options: await evaluate(`[...${schemeSelect(1)}.options].map((option) => option.textContent)`), shown: await shownScheme(1) };
result.bonds.atoms = await read();
await shoot("bonds-by-atoms.png");
await chooseBondScheme("Gray");
result.bonds.gray = await read();
await shoot("bonds-gray.png");
await chooseBondScheme("By atoms");
result.bonds.atomsAgain = await read();
await chooseBondScheme("White");
result.bonds.white = await read();
await shoot("bonds-white.png");
await chooseBondScheme("By atoms");
result.bonds.whiteBack = await read();
await chooseBondScheme("Gray");
await openFolder("H–O");
await setField("H–O", "Color", "#ff00ffff");
await waitFor(`window.__gemmyBondStyles().some((b) => JSON.stringify(b.a) === "[1,0,1,1]")`, "the bond to turn magenta");
result.bonds.handGray = await read();
await chooseBondScheme("By atoms");
result.bonds.handAtoms = await read();
await chooseScheme("Jmol");
result.bonds.handAtomsScheme = await read();
// Reset colors to scheme clears the bond rule's color too: the bond is two halves again.
await clickOn(buttonOf("Reset colors to scheme"));
await sleep(600);
result.bonds.reset = await read();
result.bonds.resetRules = await evaluate(`${CONFIG}.bonds.map((rule) => rule.color ?? null)`);

// A scheme change undone: the config before the change is put back, as an undo does, and the scheme with it.
await dropFile("small.pdb", "small.pdb");
result.undo = { before: { ...(await read()), shown: await shownScheme(0) } };
await evaluate(`window.__gemmySavedConfig = ${CONFIG}`);
await chooseScheme("Print");
result.undo.changed = { ...(await read()), shown: await shownScheme(0) };
await evaluate(`window.__gemmyRestoreConfig(window.__gemmySavedConfig)`);
await sleep(700);
result.undo.restored = { ...(await read()), shown: await shownScheme(0) };

// Export, then import: the config follows its scheme again, whatever this browser remembers. The browser remembers Print (the
// last choice made here); a config that says Jmol opens in Jmol, and a config that says nothing (Auto) opens in Auto.
await dropFile("small.pdb", "small.pdb");
await chooseScheme("Jmol");
const exportedJmol = await evaluate(`window.__gemmyExportConfig("json")`);
result.exported = { jmol: JSON.parse(exportedJmol.text).scheme ?? null };
await chooseScheme("Auto");
const exportedAuto = await evaluate(`window.__gemmyExportConfig("json")`);
result.exported.auto = JSON.parse(exportedAuto.text).scheme ?? null;
result.exported.name = exportedJmol.name;
await dropFile("small.pdb", "small.pdb", [{ name: exportedJmol.name, text: exportedJmol.text }]);
result.imported = { jmol: { ...(await read()), shown: await shownScheme(0) } };
await dropFile("small.pdb", "small.pdb", [{ name: exportedAuto.name, text: exportedAuto.text }]);
result.imported.auto = { ...(await read()), shown: await shownScheme(0) };

// (f) a stored choice seeds a new tab whose config has none.
await evaluate(`localStorage.setItem("gemmy.color-scheme", "jmol")`);
await load();
await dropFile("small.pdb", "small.pdb");
result.stored = { ...(await read()), shown: await shownScheme(0) };
await evaluate(`localStorage.removeItem("gemmy.color-scheme")`);

result.pageErrors = await evaluate(`window.__pageErrors ?? []`);
console.log(JSON.stringify(result));
connection.close();
