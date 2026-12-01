// The views that read point positions follow the frame, in headless Chrome, read by tests/test_browser_followview.py. The
// page is the hosted viewer with a dropped trajectory (traj.xyz, beside it in drop/). Desktop only: 1280 x 800, light, with
// mouse input. One run: pick an atom with real clicks; read its highlight and the details card at frame 1, export the SVG
// there; step to the last frame, read them again and export the SVG again; press Center and wait until the atom is in the
// middle of the screen. Prints one JSON document.
//
// Usage: node followview.mjs <devtools-port> <base-url> <frames> <download-dir>
import { readFile, rm, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { connect } from "./cdp.mjs";

const [portText, base, framesText, downloadDir] = process.argv.slice(2);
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
  const state = await evaluate(`JSON.stringify({ href: location.href, mode: document.documentElement.dataset.mode ?? null,
    motion: document.documentElement.dataset.motion ?? null, errors: window.__pageErrors ?? null })`);
  throw new Error(`timeout waiting for ${what}: ${state}`);
}

// Drops files on the window as the browser does (see trajectory.mjs): each is fetched from drop/ beside the page.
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

// Two animation frames: the frame loop has drawn the frame the head is on by then.
const settle = () => evaluate(`new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))`);
const seekTo = (t) => evaluate(`window.__gemmyPlayback.seek(${t})`);
// The readout without its zero padding ("0123 / 4001" reads as "123 / 4001"): the frame, not the padding, is checked here.
const READOUT = `(document.querySelector('#player-bar [data-player="readout"]')?.textContent ?? null)?.replace(/^0+(?=\\d)/, "")`;
const MOTION = `document.documentElement.dataset.motion`;
const shownAt = (frames) =>
  `window.__gemmyPlaybackState().loadedFrames === ${frames} && ${MOTION} === "paused" && (${READOUT}) === "1 / ${frames}"`;
const CARD = `document.querySelector('[aria-label="Selection details"]')?.textContent ?? ""`;
const HIGHLIGHT = `window.__gemmyHighlight?.() ?? null`;
// A card whose title is an atom's: "<label> atom", the first words of the card.
const isAtomCard = (text) => /^\s*\S+ atom/.test(text);

// A click with the mouse, as a user makes it: a move, a press and a release on the same point.
async function clickAt(x, y) {
  await s("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await s("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
  await s("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
}

// The middle of the element an expression finds, in CSS pixels, or null when it finds none.
async function centerOf(expression) {
  return evaluate(`(() => { const e = ${expression}; if (!e) return null;
    const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
}

// Clicks a grid over the stage until a click picks an atom; returns the card's text.
async function pickAtom() {
  const stage = await evaluate(`(() => { const r = document.getElementById("stage").getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height }; })()`);
  for (const fy of [0.5, 0.4, 0.6, 0.3, 0.7]) {
    for (const fx of [0.5, 0.42, 0.58, 0.35, 0.65, 0.2, 0.8]) {
      await clickAt(stage.left + stage.width * fx, stage.top + stage.height * fy);
      await settle();
      const text = await evaluate(CARD);
      if (isAtomCard(text)) return text;
    }
  }
  throw new Error("no click on the grid picked an atom");
}

// Exports the SVG through the Export menu (a real click on Export, then on SVG) and returns the file's text.
async function exportSvg() {
  const file = join(downloadDir, "view.svg");
  await rm(file, { force: true });
  downloads.clear();
  const exportAt = await centerOf(`[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Export")`);
  await clickAt(exportAt.x, exportAt.y);
  await waitFor(`[...document.querySelectorAll('[role="menuitem"]')].some((m) => m.textContent.trim() === "SVG")`, "the Export menu");
  const svgAt = await centerOf(`[...document.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent.trim() === "SVG")`);
  await clickAt(svgAt.x, svgAt.y);
  for (let waited = 0; waited < WAIT_MS; waited += POLL_MS) {
    const done = [...downloads.values()].some((d) => d.name === "view.svg" && d.state === "completed");
    if (done) {
      const text = await readFile(file, "utf8");
      await rm(file, { force: true });
      return text;
    }
    await sleep(POLL_MS);
  }
  throw new Error("the SVG download did not complete");
}

await s("Page.enable");
await s("Runtime.enable");
await s("Page.addScriptToEvaluateOnNewDocument", { source: "window.__gemmyTest = true;" });
await s("Page.addScriptToEvaluateOnNewDocument", {
  source: `window.__pageErrors = [];
    window.addEventListener("error", (event) => window.__pageErrors.push(String(event.message)));`,
});
await s("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
await s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
await mkdir(downloadDir, { recursive: true });
// The download events say when a file is whole: Chrome creates it empty and fills it in, so a file that exists is not yet done.
const downloads = new Map(); // guid -> { name, state } for the downloads begun since the last clear
connection.on("Browser.downloadWillBegin", ({ guid, suggestedFilename }) =>
  downloads.set(guid, { name: suggestedFilename, state: "inProgress" }),
);
connection.on("Browser.downloadProgress", ({ guid, state }) => {
  const download = downloads.get(guid);
  if (download) download.state = state;
});
await connection.send("Browser.setDownloadBehavior", {
  behavior: "allow",
  downloadPath: downloadDir,
  eventsEnabled: true,
});

// No WebGL 2 means no picture: exit code 3 tells the caller to retry with software rendering (as trajectory.mjs does).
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
await drop(["traj.xyz"]);
await waitFor(shownAt(FRAMES), "the trajectory's player on frame 1");
await settle();
result.card = { frameOne: await pickAtom() };
result.highlight = { frameOne: await evaluate(HIGHLIGHT) };
result.svg = { frameOne: await exportSvg() };

await seekTo(FRAMES - 1);
await waitFor(`(${READOUT}) === "${FRAMES} / ${FRAMES}"`, "the readout at the last frame");
await settle();
result.card.last = await evaluate(CARD);
result.highlight.last = await evaluate(HIGHLIGHT);
result.svg.last = await exportSvg();

const center = await centerOf(`document.querySelector('[aria-label="Center and fit this object"]')`);
await clickAt(center.x, center.y);
await waitFor(`(() => { const h = ${HIGHLIGHT}; return h !== null && Math.hypot(h.ndc[0], h.ndc[1]) < 0.01; })()`, "Center");
await settle();
result.highlight.centered = await evaluate(HIGHLIGHT);

console.log(JSON.stringify(result));
connection.close();
