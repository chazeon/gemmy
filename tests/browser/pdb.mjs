// A PDB and a GRO opened on their own, in headless Chrome, read by tests/test_browser_pdb.py. The page is the hosted viewer,
// and the files the driver drops are served beside it in drop/. A PDB with no element column opens by its name and shows its
// atoms with elements from their names; a GRO does too; a GRO named mystery.txt gets the format card with GRO guessed, and
// the card lists PDB and GRO. A PDB, and an XYZ, with no cell open in a made-up box and say so. Desktop only: 1280 x 800.
// Prints one JSON document.
//
// Usage: node pdb.mjs <devtools-port> <base-url> [screenshot-dir]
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

// Waits until the expression is true in the page, or fails with what it was waiting for and the page's state.
async function waitFor(expression, what) {
  for (let waited = 0; waited < WAIT_MS; waited += POLL_MS) {
    if (await evaluate(`!!(${expression})`)) return;
    await sleep(POLL_MS);
  }
  const state = await evaluate(`JSON.stringify({ href: location.href, title: document.title,
    card: document.querySelector('[data-testid="format"]')?.textContent ?? null,
    errors: window.__pageErrors ?? null })`);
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

// A mouse click on the element the expression finds: a press and a release at its center, as a mouse sends it.
async function clickOn(expression) {
  const at = await evaluate(`(() => { const r = (${expression}).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await s("Input.dispatchMouseEvent", { type: "mouseMoved", ...at, button: "none", buttons: 0 });
  await s("Input.dispatchMouseEvent", { type: "mousePressed", ...at, button: "left", buttons: 1, clickCount: 1 });
  await s("Input.dispatchMouseEvent", { type: "mouseReleased", ...at, button: "left", buttons: 0, clickCount: 1 });
}

// The card's parts, as page expressions.
const CARD = `document.querySelector('[data-testid="format"]')`;
// The file the card asks about: the name on the file row above it (the card itself is titled "Choose its format").
const CARD_TITLE = `(() => ${CARD} ? document.querySelector('[data-testid="file-row"] p')?.textContent ?? null : null)()`;
const SELECT = `document.querySelector('[data-testid="format-select"]')`;
// The chosen format's label: the Select shows it with its usual file names after it, "LAMMPS dump (.dump, ...)".
const SELECTED = `(${SELECT}?.textContent.replace(/\\(.*\\)$/, "").trim() || null)`;
const OPEN_DISABLED = `document.querySelector('[data-testid="format-open"]')?.disabled ?? null`;
const ALERT = `${CARD}?.querySelector('[role="alert"]')?.textContent ?? null`;
// An option by its label (each shows its usual file names after the label, "VASP POSCAR (POSCAR, ...)").
const option = (label) => `[...document.querySelectorAll('[role="option"]')].find((o) => o.textContent.replace(/\\(.*\\)$/, "").trim() === ${JSON.stringify(label)})`;
// Chooses an item of the open Select, then waits for its list to close: the list covers the card's buttons while it closes.
async function pick(label) {
  await clickOn(option(label));
  await waitFor(`${SELECTED} === ${JSON.stringify(label)} && !document.querySelector('[role="listbox"]')`, `${label} to be chosen`);
}


await s("Page.enable");
await s("Runtime.enable");
await s("Page.addScriptToEvaluateOnNewDocument", { source: "window.__gemmyTest = true;" });
await s("Page.addScriptToEvaluateOnNewDocument", { source: `window.__pageErrors = [];
  window.addEventListener("error", (event) => window.__pageErrors.push(String(event.message)));
  window.addEventListener("unhandledrejection", (event) => window.__pageErrors.push("rejected: " + String(event.reason)));` });
await s("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
// No WebGL 2 means no picture: exit code 3 tells the caller to retry with software rendering.
if (!(await evaluate(`!!document.createElement("canvas").getContext("webgl2")`))) {
  console.error("WebGL 2 did not start");
  connection.close();
  process.exit(3);
}
await s("Page.navigate", { url: base });
await waitFor(`window.__gemmyPlayback && document.documentElement.dataset.mode === "wide"`, "the page");
await waitFor(`!document.body.classList.contains("booting")`, "the page to reveal");

const result = {};

// Screenshots for review: the chooser open for an unknown file (a), a PDB dropped alone (b) and a PDB with no cell (c), at the
// desktop size and at a phone's, and an XYZ water molecule with no cell (d).
async function shoot(name) {
  await evaluate(`new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))`);
  const { data } = await s("Page.captureScreenshot", { format: "png" });
  await mkdir(shotDir, { recursive: true });
  await writeFile(join(shotDir, name), Buffer.from(data, "base64"));
}
async function takeShots() {
  for (const [label, width, height, mobile] of [["desktop", 1280, 800, false], ["phone", 390, 844, true]]) {
    await s("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
    await drop(["notes.txt"]);
    await waitFor(CARD, "the format card for notes.txt");
    await clickOn(SELECT);
    await waitFor(option("GRO"), "the GRO option");
    await shoot(`a-chooser-${label}.png`);
    await s("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" });
    await s("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape" });
    await drop(["water.pdb"]);
    await waitFor(`document.title === "gemmy: water.pdb"`, "water.pdb to show");
    await sleep(1500);
    await shoot(`b-pdb-${label}.png`);
    await drop(["nocell.pdb"]);
    await waitFor(`document.title === "gemmy: nocell.pdb" && ${NOTE_SHOWN}`, "nocell.pdb with its note");
    await shoot(`c-nocell-${label}.png`);
    await drop(["water-nocell.xyz"]);
    await waitFor(`document.title === "gemmy: water-nocell.xyz" && ${NOTE_SHOWN}`, "water-nocell.xyz with its note");
    await shoot(`d-xyz-${label}.png`);
  }
}
const ELEMENTS = `(window.__gemmyAtomElements?.() ?? [])`;
const NO_CELL_NOTE = "No cell in the file: shown in a non-periodic box around its atoms.";
const NOTE_SHOWN = `document.body.innerText.includes(${JSON.stringify(NO_CELL_NOTE)})`;

// 1. A PDB dropped alone opens by its name: no card, its atoms on show, each with its element from the atom name.
await drop(["water.pdb"]);
await waitFor(`document.title === "gemmy: water.pdb" && ${ELEMENTS}.length > 0`, "water.pdb to show");
result.pdb = { card: await evaluate(CARD), elements: await evaluate(`[...new Set(${ELEMENTS})].sort()`) };

// 2. A GRO dropped alone opens too.
await drop(["water.gro"]);
await waitFor(`document.title === "gemmy: water.gro" && ${ELEMENTS}.length > 0`, "water.gro to show");
result.gro = { card: await evaluate(CARD), elements: await evaluate(`[...new Set(${ELEMENTS})].sort()`) };

// 3. A GRO whose name says nothing: the card guesses GRO from its layout, and lists PDB and GRO among its formats.
await drop(["mystery.txt"]);
await waitFor(CARD, "the format card for mystery.txt");
result.mystery = { selected: await evaluate(SELECTED) };
await clickOn(SELECT);
await waitFor(option("PDB"), "the PDB option");
result.options = await evaluate(`[...document.querySelectorAll('[role="option"]')].map((o) => o.textContent)`);

// 4. A PDB with no CRYST1 line opens in a made-up box, with the page's note.
await drop(["nocell.pdb"]);
await waitFor(`document.title === "gemmy: nocell.pdb" && ${ELEMENTS}.length > 0 && ${NOTE_SHOWN}`, "nocell.pdb with its note");
result.nocell = { elements: await evaluate(`${ELEMENTS}.length`), card: await evaluate(CARD) };

// 5. An XYZ water molecule with no Lattice: three atoms, and the same note.
await drop(["water-nocell.xyz"]);
await waitFor(`document.title === "gemmy: water-nocell.xyz" && ${ELEMENTS}.length > 0 && ${NOTE_SHOWN}`, "water-nocell.xyz with its note");
result.xyz = { atoms: await evaluate(`${ELEMENTS}.length`), card: await evaluate(CARD) };

if (shotDir) await takeShots();

result.pageErrors = await evaluate(`window.__pageErrors ?? []`);
console.log(JSON.stringify(result));
connection.close();
