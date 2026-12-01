// The SVG export's dashes on a motion frame, in headless Chrome (read by tests/test_browser_trace.py): a dashed Si-O bond
// that is 6 A long on frame 1, 12 A long on frame 2, and 20 A long on frame 3 (past its break length, so hidden). The canvas
// decides its dashes at rest, so frames 1 and 2 show the same count; the SVG export must show the canvas's count on each
// frame, and none on frame 3. Desktop only (1280 x 800, light). Prints one JSON document.
//
// Usage: node trace.mjs <devtools-port> <base-url>
import { connect } from "./cdp.mjs";

const [portText, base] = process.argv.slice(2);
const POLL_MS = 100;
const WAIT_MS = 60000;
const PERIOD = [".", "Period", 190];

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
  const state = await evaluate(`JSON.stringify({ href: location.href, motion: document.documentElement.dataset.motion ?? null,
    errors: window.__pageErrors ?? null })`);
  throw new Error(`timeout waiting for ${what}: ${state}`);
}

// Drops files on the window as the browser does (the driver fetches them from drop/ beside the page).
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

async function pressKey(key, code, keyCode) {
  await evaluate(`document.activeElement?.blur?.()`);
  const press = { key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode };
  await s("Input.dispatchKeyEvent", { type: "keyDown", ...press, text: key });
  await s("Input.dispatchKeyEvent", { type: "keyUp", ...press });
}

const READOUT = `(document.querySelector('#player-bar [data-player="readout"]')?.textContent ?? null)?.replace(/^0+(?=\\d)/, "")`;
const settle = () => evaluate(`new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))`);
const PIECES = `window.__gemmyTrace.dashedPieces()`;

await s("Page.enable");
await s("Runtime.enable");
await s("Page.addScriptToEvaluateOnNewDocument", { source: "window.__gemmyTest = true;" });
await s("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
await s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
const webgl = await evaluate(`!!document.createElement("canvas").getContext("webgl2")`);
if (!webgl) {
  console.error("WebGL 2 did not start");
  connection.close();
  process.exit(3);
}
await s("Page.navigate", { url: base });
await waitFor(`window.__gemmyTrace && document.documentElement.dataset.mode === "wide"`, "the page");
await waitFor(`!document.body.classList.contains("booting")`, "the page to reveal");

await drop(["trace.xyz", "trace.toml"]);
await waitFor(`window.__gemmyPlaybackState().loadedFrames === 3 && document.documentElement.dataset.motion === "paused" && (${READOUT}) === "1 / 3"`,
  "the trajectory's player on frame 1");
await settle();
const frames = [{ readout: await evaluate(READOUT), pieces: await evaluate(PIECES) }];

for (const readout of ["2 / 3", "3 / 3"]) {
  await pressKey(...PERIOD);
  await waitFor(`(${READOUT}) === ${JSON.stringify(readout)}`, `the player on ${readout}`);
  await settle();
  frames.push({ readout: await evaluate(READOUT), pieces: await evaluate(PIECES) });
}

connection.close();
console.log(JSON.stringify({ frames }));
