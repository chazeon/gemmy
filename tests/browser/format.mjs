// The format card in headless Chrome, read by tests/test_browser_format.py. The page is the hosted viewer, and the files
// the driver drops are served beside it in drop/. Three drops, in order, with the mouse for the card's Select and Open:
// a LAMMPS dump whose name says nothing (traj.atom), with the head's guess preselected and a dump.toml type map beside it,
// opened as a trajectory; a POSCAR named frames.txt, with no guess, so Open waits for a choice; and a POSCAR named wrong.txt,
// read as a LAMMPS dump first (the card shows the error and stays open), then as VASP. Desktop only: 1280 x 800, light.
// Prints one JSON document. The card's screenshot (its guess, before Open) goes to the folder named by argv[4], when given.
//
// Usage: node format.mjs <devtools-port> <base-url> <frames> [screenshot-dir]
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { connect } from "./cdp.mjs";

const [portText, base, framesText, shotDir = null] = process.argv.slice(2);
const FRAMES = Number(framesText);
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

const PLAYER = `(() => { const { frameCount, loadedFrames, t, playing, reading } = window.__gemmyPlaybackState();
  return { frameCount, loadedFrames, t, playing, reading }; })()`;
// The readout without its zero padding ("0123 / 4001" reads as "123 / 4001"): the frame, not the padding, is checked here.
const READOUT = `(document.querySelector('#player-bar [data-player="readout"]')?.textContent ?? null)?.replace(/^0+(?=\\d)/, "")`;
const ERRORS_HOOK = `window.__pageErrors = [];
  window.addEventListener("error", (event) => window.__pageErrors.push(String(event.message) + " at " + event.lineno));
  window.addEventListener("unhandledrejection", (event) => window.__pageErrors.push("rejected: " + String(event.reason)));`;

await s("Page.enable");
await s("Runtime.enable");
await s("Page.addScriptToEvaluateOnNewDocument", { source: "window.__gemmyTest = true;" });
await s("Page.addScriptToEvaluateOnNewDocument", { source: ERRORS_HOOK });
await s("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
await s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
// No WebGL 2 means no picture: exit code 3 tells the caller to retry with software rendering (as the trajectory driver does).
const webgl = await evaluate(`!!document.createElement("canvas").getContext("webgl2")`);
if (!webgl) {
  console.error("WebGL 2 did not start");
  connection.close();
  process.exit(3);
}
await s("Page.navigate", { url: base });
await waitFor(`window.__gemmyPlayback && document.documentElement.dataset.mode === "wide"`, "the page");
await waitFor(`!document.body.classList.contains("booting")`, "the page to reveal");

const result = {};

// 0. The gallery's one card opens a POSCAR named frames.txt on a tab of the site: the format card asks, VASP POSCAR is chosen,
// and Open loads that tab again with the choice (a gallery tab takes the choice as a dropped file's tab does).
await waitFor(`document.querySelector('[data-example="frames"]')`, "the gallery card");
await evaluate(`document.querySelector('[data-example="frames"]').click()`);
await waitFor(CARD, "the format card for the gallery's frames.txt");
const gallerySawCard = (await evaluate(CARD_TITLE)) === "frames.txt";
await clickOn(SELECT);
await waitFor(option("VASP POSCAR"), "the VASP POSCAR option for the gallery tab");
await pick("VASP POSCAR");
await clickOn(`document.querySelector('[data-testid="format-open"]')`);
await waitFor(`document.title === "gemmy: frames.txt"`, "the gallery's frames.txt to show");
result.gallery = { card: gallerySawCard, title: await evaluate(`document.title`) };

// 1. traj.atom with dump.toml: the card names the file and preselects LAMMPS dump; Open plays it as a trajectory.
await drop(["traj.atom", "dump.toml"]);
await waitFor(CARD, "the format card for traj.atom");
result.guessed = { title: await evaluate(CARD_TITLE), selected: await evaluate(SELECTED), openDisabled: await evaluate(OPEN_DISABLED) };
if (shotDir) {
  await evaluate(`new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))`);
  const { data } = await s("Page.captureScreenshot", { format: "png" });
  await mkdir(shotDir, { recursive: true });
  await writeFile(join(shotDir, "format-card.png"), Buffer.from(data, "base64"));
}
await clickOn(`document.querySelector('[data-testid="format-open"]')`);
await waitFor(`window.__gemmyPlaybackState().loadedFrames === ${FRAMES} && !window.__gemmyPlaybackState().reading`,
  "the dump's frames to be read");
result.opened = { card: await evaluate(CARD), player: await evaluate(PLAYER), readout: await evaluate(READOUT) };

// 2. frames.txt (a POSCAR): no guess, Open is disabled; a choice of VASP POSCAR and Open shows the structure.
await drop(["frames.txt"]);
await waitFor(CARD, "the format card for frames.txt");
result.unguessed = { title: await evaluate(CARD_TITLE), selected: await evaluate(SELECTED), openDisabled: await evaluate(OPEN_DISABLED) };
await clickOn(SELECT);
await waitFor(option("VASP POSCAR"), "the VASP POSCAR option");
await pick("VASP POSCAR");
await clickOn(`document.querySelector('[data-testid="format-open"]')`);
await waitFor(`document.title === "gemmy: frames.txt"`, "frames.txt to show");
result.structure = { card: await evaluate(CARD), title: await evaluate(`document.title`) };

// 3. wrong.txt (a POSCAR) read as a LAMMPS dump first: the card shows the error and stays open; VASP then opens it.
await drop(["wrong.txt"]);
await waitFor(CARD, "the format card for wrong.txt");
await clickOn(SELECT);
await waitFor(option("LAMMPS dump"), "the LAMMPS dump option");
await pick("LAMMPS dump");
await clickOn(`document.querySelector('[data-testid="format-open"]')`);
await waitFor(ALERT, "the card's error");
result.wrong = { title: await evaluate(CARD_TITLE), alert: await evaluate(ALERT), selected: await evaluate(SELECTED) };
await clickOn(SELECT);
await waitFor(option("VASP POSCAR"), "the VASP POSCAR option again");
await pick("VASP POSCAR");
await clickOn(`document.querySelector('[data-testid="format-open"]')`);
await waitFor(`document.title === "gemmy: wrong.txt"`, "wrong.txt to show");
result.retried = { card: await evaluate(CARD), title: await evaluate(`document.title`) };

result.pageErrors = await evaluate(`window.__pageErrors ?? []`);
console.log(JSON.stringify(result));
connection.close();
