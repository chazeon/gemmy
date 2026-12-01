// Dropped trajectories in headless Chrome, read by tests/test_browser_trajectory.py. The page is the hosted viewer, and the
// files the driver drops are served beside it in drop/. One run, in order: a paused click past the end of a streaming file
// (the head lands on the hold limit and stays there); a trajectory drop (the player, a step, playing,
// the last frame and its screenshot); a recompile mid-play (a config edit, the head kept); a second file, then the first
// revisited (it starts again); two drops back to back (the shown tab's own count); a gzip trajectory; a LAMMPS dump with
// its type map; a big trajectory played while it streams in (the head never wraps before the read ends); and a single
// frame POSCAR (no player), a bond that breaks and re-forms in the player (the bake). Desktop only: 1280 x 800, light, keys and drops only. Prints one JSON document.
//
// Usage: node trajectory.mjs <devtools-port> <base-url> <frames> [screenshot-dir]
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { connect } from "./cdp.mjs";

const [portText, base, framesText, shotDir = null] = process.argv.slice(2);
const FRAMES = Number(framesText);
const POLL_MS = 100;
const WAIT_MS = 60000;
// The displacement (Å) above which a point counts as moved.
const MOVED_ABOVE = 1e-6;
// How often the streaming sampler reads the play state, and the big file's frame count (drop/big.xyz).
const SAMPLE_MS = 20;
const BIG_FRAMES = 6000;
// The five-frame trajectory the end-mode checks drop (drop/five.xyz): its frame count.
const QUICK = 5;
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
    motion: document.documentElement.dataset.motion ?? null, body: document.body.className,
    playback: typeof window.__gemmyPlayback, title: document.title, errors: window.__pageErrors ?? null })`);
  throw new Error(`timeout waiting for ${what}: ${state}`);
}

// Drops files on the window as the browser does: each name is fetched from drop/ beside the page (as bytes, so a gzip file
// keeps its bytes) and becomes a File. The drop is not waited for: the caller waits for what the drop shows.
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

// A key pressed and released with the focus on the page (not in a field), as a keyboard sends it.
async function pressKey(key, code, keyCode) {
  await evaluate(`document.activeElement?.blur?.()`);
  const press = { key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode };
  await s("Input.dispatchKeyEvent", { type: "keyDown", ...press, text: key === " " || key === "." ? key : "" });
  await s("Input.dispatchKeyEvent", { type: "keyUp", ...press });
}
const SPACE = [" ", "Space", 32];
// The pair's head positions to read: a frame in each of its three phases (frames 1, 7 and 13 of 15).
const PAIR_FRAMES = 15;
const PAIR_PHASES = [0, 6, 12];
const PERIOD = [".", "Period", 190];

async function screenshot(name) {
  if (!shotDir) return;
  // Two frames: the canvas has drawn the frame the head is on.
  await evaluate(`new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))`);
  const { data } = await s("Page.captureScreenshot", { format: "png" });
  await mkdir(shotDir, { recursive: true });
  await writeFile(join(shotDir, `${name}.png`), Buffer.from(data, "base64"));
}

// Shows a file from the file island's menu (a click on the trigger, then its item), as a user chooses a tab.
async function chooseFile(label) {
  await evaluate(`document.querySelector('[data-testid="file-trigger"]').dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" }))`);
  await waitFor(`!!document.getElementById("file-panel")`, "the file menu");
  await evaluate(`document.querySelector(${JSON.stringify(`[data-testid="file-item"][data-label=${JSON.stringify(label)}]`)}).click()`);
}

const PLAYER = `(() => { const { frameCount, loadedFrames, t, playing, reading } = window.__gemmyPlaybackState();
  return { frameCount, loadedFrames, t, playing, reading }; })()`;
const MOTION = `document.documentElement.dataset.motion`;
// The readout without its zero padding ("0123 / 4001" reads as "123 / 4001"): the frame, not the padding, is checked here.
const READOUT = `(document.querySelector('#player-bar [data-player="readout"]')?.textContent ?? null)?.replace(/^0+(?=\\d)/, "")`;
const READOUT_TITLE = `document.querySelector('#player-bar [data-player="readout"]')?.getAttribute("title") ?? null`;
// The XDATCAR the run drops (test_browser_trajectory.py writes it): its frame count.
const XDATCAR_FRAMES = 6;
const BAR_SHOWN = `document.querySelector("#player-bar")?.getClientRects().length > 0`;
// Two animation frames: the frame loop has moved the points to the head by then.
const settle = () => evaluate(`new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))`);
// Every drawn scene point, in scene order, as [x, y, z] (empty when the scene has no trajectory on show).
const DRAWN_POSITIONS = `(() => { const out = []; for (let k = 0; ; k++) { const p = window.__gemmyMotion.positionOf(k); if (p === null) break; out.push(p); } return out; })()`;
const ATTACHMENTS = `window.__gemmyMotion.attachments()`;
// The picked atom's highlight center (world coordinates), or null with no atom selected.
const HIGHLIGHT = `window.__gemmyHighlight?.()?.center ?? null`;
const BAKE_SHOWN = `window.__gemmyMotion.bakeShown()`;
const ALIVE_BONDS = `window.__gemmyMotion.aliveBondCount()`;
const FILE_READS = `window.__gemmyMotion.fileReads()`;
const seekTo = (t) => evaluate(`window.__gemmyPlayback.seek(${t})`);
const readoutIs = (text) => `(${READOUT}) === ${JSON.stringify(text)}`;
// The first frame's shown, loaded and paused: the player's state after a drop of a trajectory with `frames` frames.
const shownAt = (frames) =>
  `window.__gemmyPlaybackState().loadedFrames === ${frames} && ${MOTION} === "paused" && ${readoutIs(`1 / ${frames}`)}`;

// How many points moved between two readings of their drawn positions.
function movedCount(before, after) {
  let moved = 0;
  before.forEach((point, k) => {
    const distance = Math.hypot(...point.map((value, axis) => value - after[k][axis]));
    if (distance > MOVED_ABOVE) moved += 1;
  });
  return moved;
}

// The largest displacement between two readings (Å): zero when a recompile left the drawn positions as they were.
function largestDifference(before, after) {
  let largest = 0;
  before.forEach((point, k) => {
    const distance = Math.hypot(...point.map((value, axis) => value - after[k][axis]));
    largest = Math.max(largest, distance);
  });
  return largest;
}

// The radius of the O atoms (a config value, in the dock's Atoms section, in the O folder): its number input.
const FOLDER_O = `[...document.querySelectorAll("#inspector .tp-fldv")].find((f) => f.querySelector(":scope > .tp-fldv_b")?.title === "O")`;
const RADIUS_INPUT = `[...(${FOLDER_O}).querySelectorAll(".tp-lblv")].find((r) =>
  r.querySelector(".tp-lblv_l")?.textContent.trim() === "Radius").querySelectorAll("input")[0]`;

// The page's uncaught errors are kept for a failed wait to report (the driver reads no events).
const ERRORS_HOOK = `window.__pageErrors = [];
  window.addEventListener("error", (event) => window.__pageErrors.push(String(event.message) + " at " + event.lineno));
  window.addEventListener("unhandledrejection", (event) => window.__pageErrors.push("rejected: " + String(event.reason)));`;

// The page's domains are on before the first navigation (the drop driver does the same: the page's frames, and so its
// reveal, need them). The test flag is set before the page's own script runs.
await s("Page.enable");
await s("Runtime.enable");
await s("Page.addScriptToEvaluateOnNewDocument", { source: "window.__gemmyTest = true;" });
await s("Page.addScriptToEvaluateOnNewDocument", { source: ERRORS_HOOK });
await s("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
await s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
// No WebGL 2 means no picture: exit code 3 tells the caller to retry with software rendering (as player.mjs does).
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

// 0. A paused click past the loaded end of a file that is still streaming (drop/stream.xyz, 1200 frames): the head lands on
// the hold limit, not on the frame clicked, and nothing moves it as the rest of the file arrives. The drawn frame and the
// readout are sampled while the read runs and after it ends.
await drop(["stream.xyz"]);
await waitFor(`window.__gemmyPlaybackState().loadedFrames >= 30 && window.__gemmyPlaybackState().reading`, "the stream's first frames");
await evaluate(`window.__gemmyPlayback.pause()`);
const streamClick = await evaluate(`(() => { const track = document.querySelector('#player-bar [data-slot=slider-track]').getBoundingClientRect();
  return { x: track.left + track.width * 0.9, y: track.top + track.height / 2 }; })()`);
await s("Input.dispatchMouseEvent", { type: "mousePressed", ...streamClick, button: "left", buttons: 1, clickCount: 1 });
await s("Input.dispatchMouseEvent", { type: "mouseReleased", ...streamClick, button: "left", buttons: 0, clickCount: 1 });
const landed = await evaluate(`window.__gemmyPlaybackState()`);
// The frame number only: the total is the run's estimate while the file streams, and it grows as the file does.
const streamReadout = `document.querySelector('[data-player=readout]').textContent.split(' / ')[0]`;
const seenT = new Set([landed.t]);
// The readout is drawn a frame after the click (playback/presenter.ts): its first sample waits until it shows the frame the
// landed head is on, so the first sample is not the readout from before the click.
await waitFor(`parseInt(document.querySelector('[data-player=readout]').textContent, 10) === ${Math.floor(landed.t) + 1}`, "the readout shows the landed frame");
const seenReadout = new Set([await evaluate(streamReadout)]);
for (let waited = 0; waited < WAIT_MS; waited += SAMPLE_MS) {
  const snapshot = await evaluate(`window.__gemmyPlaybackState()`);
  seenT.add(snapshot.t);
  seenReadout.add(await evaluate(streamReadout));
  if (!snapshot.reading) break;
  await sleep(SAMPLE_MS);
}
const finished = await evaluate(`window.__gemmyPlaybackState()`);
result.streamSeek = {
  readingAtClick: landed.reading,
  landedT: landed.t,
  finalT: finished.t,
  loadedAtEnd: finished.loadedFrames,
  frameCount: finished.frameCount,
  distinctT: seenT.size,
  distinctReadouts: seenReadout.size,
  playing: finished.playing,
};

// 1. A trajectory: the player appears with every frame, paused on frame 1; a step; playing; the last frame.
await drop(["traj.xyz"]);
await waitFor(shownAt(FRAMES), "the trajectory's player on frame 1");
result.dropped = { player: await evaluate(PLAYER), motion: await evaluate(MOTION), readout: await evaluate(READOUT), bar: await evaluate(BAR_SHOWN) };
await settle();
const atFrameOne = await evaluate(DRAWN_POSITIONS);
result.pointCount = atFrameOne.length;
await screenshot("frame-1");

await pressKey(...PERIOD);
await waitFor(`window.__gemmyPlaybackState().t === 1`, "the head to step to frame 2");
await settle();
result.stepped = { player: await evaluate(PLAYER), readout: await evaluate(READOUT), moved: movedCount(atFrameOne, await evaluate(DRAWN_POSITIONS)) };

await pressKey(...SPACE);
await waitFor(`window.__gemmyPlaybackState().t > 2`, "the head to play past frame 3");
result.playing = await evaluate(PLAYER);
await pressKey(...SPACE);
await waitFor(`!window.__gemmyPlaybackState().playing`, "playback to pause");
result.paused = await evaluate(PLAYER);

await seekTo(FRAMES - 1);
await waitFor(readoutIs(`${FRAMES} / ${FRAMES}`), "the readout at the last frame");
result.last = { player: await evaluate(PLAYER), readout: await evaluate(READOUT) };
await screenshot(`frame-${FRAMES}`);

// 1b. The dock and the card follow the picks and the play head. With a selection and the dock open: a second click on the
// same object flashes its folder again (a new pick), and two seconds of playback flash nothing and change nothing in the dock.
// The card changes only when the readout does: both are sampled each frame, and they change on the same frames.
const stageBox = await evaluate(`(() => { const r = document.getElementById("stage").getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; })()`);
const clickPoint = async (at) => {
  await s("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
  await s("Input.dispatchMouseEvent", { type: "mousePressed", ...at, button: "left", buttons: 1, clickCount: 1 });
  await s("Input.dispatchMouseEvent", { type: "mouseReleased", ...at, button: "left", buttons: 0, clickCount: 1 });
};
let picked = null;
for (let fy = 0.3; fy < 0.75 && picked === null; fy += 0.04) {
  for (let fx = 0.25; fx < 0.75 && picked === null; fx += 0.04) {
    const at = { x: stageBox.l + stageBox.w * fx, y: stageBox.t + stageBox.h * fy };
    await clickPoint(at);
    await sleep(120);
    if (await evaluate(`!!window.__gemmyHighlight?.()`)) picked = at;
  }
}
if (picked === null) throw new Error("no atom under the stage's grid to pick");
await waitFor(`!document.querySelector("#inspector .dock-flash")`, "the flash of the pick to end");
await evaluate(`(() => {
  // A flash is one animation start of the folder's title row (style.css, .dock-flash): a restarted flash counts again.
  window.__dock = { flashes: 0, mutations: 0 };
  const dock = document.getElementById("inspector");
  dock.addEventListener("animationstart", (event) => { if (event.animationName === "dock-flash") window.__dock.flashes += 1; });
  new MutationObserver((records) => { window.__dock.mutations += records.length; })
    .observe(dock, { subtree: true, childList: true, characterData: true, attributes: true });
})()`);
await clickPoint(picked);
await waitFor(`window.__dock.flashes > 0`, "the folder to flash on a second click of the same object");
await waitFor(`!document.querySelector("#inspector .dock-flash")`, "the flash to end");
await sleep(400);
const dockAtPlay = await evaluate(`({ ...window.__dock })`);
await evaluate(`(() => {
  window.__card = { on: true, samples: [] };
  const bar = () => document.querySelector('#player-bar [data-player="readout"]')?.textContent ?? "";
  const card = () => document.getElementById("info-body")?.textContent ?? "";
  const tick = () => { if (window.__card.on) { window.__card.samples.push([bar(), card()]); requestAnimationFrame(tick); } };
  requestAnimationFrame(tick);
})()`);
await pressKey(...SPACE);
await sleep(2000);
await pressKey(...SPACE);
const playSamples = await evaluate(`(() => { window.__card.on = false; return window.__card.samples; })()`);
const dockAfterPlay = await evaluate(`({ ...window.__dock })`);
const countChanges = (column) => playSamples.reduce((n, sample, i) => n + (i > 0 && sample[column] !== playSamples[i - 1][column] ? 1 : 0), 0);
result.picks = {
  secondClickFlashes: dockAtPlay.flashes,
  playbackFlashes: dockAfterPlay.flashes - dockAtPlay.flashes,
  playbackDockMutations: dockAfterPlay.mutations - dockAtPlay.mutations,
  readoutChanges: countChanges(0),
  cardChanges: countChanges(1),
  frames: playSamples.length,
};

// 1c. A pause shows the head's frame at once: the readout and the card show the paused frame, not one held over from the
// play (the readout holds a frame for up to 160 ms while playing). The frame is read again after a seek away and back,
// which draws the frame the head is on; the paused readout and card must equal those.
const CARD = `document.getElementById("info-body")?.textContent ?? ""`;
result.pauses = [];
for (const playMs of [300, 420, 540]) {
  await pressKey(...SPACE);
  await sleep(playMs);
  await pressKey(...SPACE);
  await settle();
  const head = await evaluate(`window.__gemmyPlaybackState().t`);
  const headFrame = Math.min(Math.floor(head), FRAMES - 1);
  const paused = { readout: await evaluate(READOUT), card: await evaluate(CARD) };
  await seekTo(headFrame === 0 ? 1 : headFrame - 1);
  await settle();
  await seekTo(head);
  await settle();
  result.pauses.push({ expected: `${headFrame + 1} / ${FRAMES}`, paused, redrawn: { readout: await evaluate(READOUT), card: await evaluate(CARD) } });
}

// 2. A recompile mid-play keeps the head: the head is held on frame 6, a config edit (an element's radius) recompiles the
// scene, and the drawn points are where they were at that head.
await seekTo(5);
await waitFor(`window.__gemmyPlaybackState().t === 5`, "the head to hold on frame 6");
await settle();
const beforeRecompile = await evaluate(DRAWN_POSITIONS);
const attachmentsBefore = await evaluate(ATTACHMENTS);
// Audit 3 item 3: the picked atom's highlight and the card follow the head across the recompile. The atom is read on frame 1
// first, so the check can tell a highlight that stayed at frame 1 from one on the head (it must move between them).
await seekTo(0);
await waitFor(`window.__gemmyPlaybackState().t === 0`, "the head to return to frame 1");
await settle();
const highlightOnFrameOne = await evaluate(HIGHLIGHT);
await seekTo(5);
await waitFor(`window.__gemmyPlaybackState().t === 5`, "the head to hold on frame 6 again");
await settle();
const highlightBeforeRecompile = await evaluate(HIGHLIGHT);
const cardBeforeRecompile = await evaluate(CARD);
// The O folder of the Atoms section is opened as a user opens it (a press on its title), then the field is edited.
const pressAt = async (expression) => {
  // The dock may have scrolled (a click reveals a style folder), so the target is brought into view first.
  const at = await evaluate(`(() => { const el = ${expression}; el.scrollIntoView({ block: "center" }); const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await s("Input.dispatchMouseEvent", { type: "mousePressed", ...at, button: "left", buttons: 1, clickCount: 1 });
  await s("Input.dispatchMouseEvent", { type: "mouseReleased", ...at, button: "left", buttons: 0, clickCount: 1 });
};
const folderOpen = `(${FOLDER_O}).classList.contains("tp-fldv-expanded")`;
if (!(await evaluate(folderOpen))) {
  await pressAt(`(${FOLDER_O}).querySelector(".tp-fldv_b")`);
  await waitFor(folderOpen, "the O folder to open");
  await sleep(500); // the fold animates; a press is made once the folder has stopped moving
}
// The field is typed into as a user types: a mouse press focuses it, its text is selected and replaced, and Enter commits.
const fieldCenter = await evaluate(`(() => { const el = ${RADIUS_INPUT}; el.scrollIntoView({ block: "center" });
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
await s("Input.dispatchMouseEvent", { type: "mousePressed", ...fieldCenter, button: "left", buttons: 1, clickCount: 1 });
await s("Input.dispatchMouseEvent", { type: "mouseReleased", ...fieldCenter, button: "left", buttons: 0, clickCount: 1 });
await evaluate(`(${RADIUS_INPUT}).select()`);
await s("Input.insertText", { text: "0.73" });
await s("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: "\r" });
await s("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
await waitFor(`${ATTACHMENTS} > ${attachmentsBefore}`, "the scene to recompile and take its motion again");
await settle();
result.recompiled = {
  player: await evaluate(PLAYER),
  readout: await evaluate(READOUT),
  attachedAgain: (await evaluate(ATTACHMENTS)) > attachmentsBefore,
  largestDifference: largestDifference(beforeRecompile, await evaluate(DRAWN_POSITIONS)),
  highlight: { frameOne: highlightOnFrameOne, before: highlightBeforeRecompile, after: await evaluate(HIGHLIGHT) },
  card: { before: cardBeforeRecompile, after: await evaluate(CARD) },
};

// 2b. A rebake while still paused on frame 6 with the atom picked: Ignore blips goes to 7 in the Motion section, the bake
// arrives and replaces the scene, and the highlight and the card must stay on the head (audit 3 item 3, the rebake path).
const rebakeBefore = { attachments: await evaluate(ATTACHMENTS), highlight: await evaluate(HIGHLIGHT), card: await evaluate(CARD) };
const blipsField = `[...document.querySelectorAll("#inspector .tp-lblv")].find((r) =>
  r.querySelector(".tp-lblv_l")?.textContent.trim() === "Ignore blips")?.querySelector("input")`;
await waitFor(`!!(${blipsField})`, "the Motion section's Ignore blips field");
const blipsAt = await evaluate(`(() => { const el = ${blipsField}; el.scrollIntoView({ block: "center" });
  const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
await s("Input.dispatchMouseEvent", { type: "mousePressed", ...blipsAt, button: "left", buttons: 1, clickCount: 1 });
await s("Input.dispatchMouseEvent", { type: "mouseReleased", ...blipsAt, button: "left", buttons: 0, clickCount: 1 });
await evaluate(`(${blipsField}).select()`);
await s("Input.insertText", { text: "7" });
await s("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: "\r" });
await s("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
await waitFor(`${ATTACHMENTS} > ${rebakeBefore.attachments}`, "the rebake to take the motion again");
await settle();
result.rebaked = {
  player: await evaluate(PLAYER),
  readout: await evaluate(READOUT),
  highlight: { before: rebakeBefore.highlight, after: await evaluate(HIGHLIGHT) },
  card: { before: rebakeBefore.card, after: await evaluate(CARD) },
};

// 2c. A late frame, then a bake and a recompile while it is paused: the head is on the last frame but one, with the atom
// still picked. The highlight and the card are at that frame's positions (not frame 1's), and a rebake and a radius
// recompile each leave them where they are (playback/presenter.ts draws one snapshot per frame).
const LATE = FRAMES - 2;
const commitField = async (field, text) => {
  const at = await evaluate(`(() => { const el = ${field}; el.scrollIntoView({ block: "center" });
    const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await s("Input.dispatchMouseEvent", { type: "mousePressed", ...at, button: "left", buttons: 1, clickCount: 1 });
  await s("Input.dispatchMouseEvent", { type: "mouseReleased", ...at, button: "left", buttons: 0, clickCount: 1 });
  await evaluate(`(${field}).select()`);
  await s("Input.insertText", { text });
  await s("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: "\r" });
  await s("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
};
await seekTo(0);
await waitFor(`window.__gemmyPlaybackState().t === 0`, "the head to return to frame 1 for the late check");
await settle();
const lateFrameOne = await evaluate(HIGHLIGHT);
await seekTo(LATE);
await waitFor(`window.__gemmyPlaybackState().t === ${LATE}`, "the head to hold on the late frame");
await settle();
const late = { readout: await evaluate(READOUT), highlight: await evaluate(HIGHLIGHT), card: await evaluate(CARD), frameOne: lateFrameOne };
const lateAttachments = await evaluate(ATTACHMENTS);
await commitField(blipsField, "8");
await waitFor(`${ATTACHMENTS} > ${lateAttachments}`, "the late frame's rebake to take the motion again");
await settle();
const lateRebaked = { highlight: await evaluate(HIGHLIGHT), card: await evaluate(CARD), readout: await evaluate(READOUT) };
const lateRecompileAttachments = await evaluate(ATTACHMENTS);
await commitField(RADIUS_INPUT, "0.61");
await waitFor(`${ATTACHMENTS} > ${lateRecompileAttachments}`, "the late frame's recompile to take the motion again");
await settle();
result.late = {
  frame: LATE + 1,
  readout: late.readout,
  frameOne: late.frameOne,
  highlight: { before: late.highlight, rebaked: lateRebaked.highlight, recompiled: await evaluate(HIGHLIGHT) },
  card: { before: late.card, rebaked: lateRebaked.card, recompiled: await evaluate(CARD) },
  readoutAfter: await evaluate(READOUT),
  player: await evaluate(PLAYER),
};

// 2d. A read that fails while the head is on the late frame with the atom still picked: the trajectory stops, the scene is
// drawn at frame 1's rest positions, and the highlight goes there with it (not left on the late frame).
const lateStopHighlight = await evaluate(HIGHLIGHT);
await evaluate(`window.__gemmyMotion.failRead()`);
await waitFor(`${MOTION} === "none"`, "the failed read to stop the trajectory");
await settle();
result.lateStop = { frameOne: lateFrameOne, late: lateStopHighlight, stopped: await evaluate(HIGHLIGHT), player: await evaluate(PLAYER) };

// 3. A second file opens its own tab (its player shows its own count), and the first tab, revisited, starts again.
await drop(["traj8.xyz"]);
await waitFor(shownAt(8), "the second file's player");
result.second = { player: await evaluate(PLAYER), readout: await evaluate(READOUT) };
await chooseFile("traj.xyz");
await waitFor(shownAt(FRAMES), "the first file revisited, on frame 1");
result.revisited = { player: await evaluate(PLAYER), readout: await evaluate(READOUT) };

// 4. Two drops back to back, with no wait between: the shown tab is the last one, with its own count.
await drop(["quick.xyz"]);
await drop(["dump.dump", "dump.toml"]);
await waitFor(shownAt(6), "the dump's player (the last drop)");
result.quick = { player: await evaluate(PLAYER), readout: await evaluate(READOUT) };

// 5. A gzip trajectory.
await drop(["traj.xyz.gz"]);
await waitFor(shownAt(FRAMES), "the gzip trajectory's player");
result.gzip = { player: await evaluate(PLAYER), readout: await evaluate(READOUT) };

// 5b. A VASP XDATCAR: its frames are its configuration lines, and the readout counts them with no timestep in the title.
// It plays from frame 1 to past frame 2, then pauses.
await drop(["XDATCAR"]);
await waitFor(shownAt(XDATCAR_FRAMES), "the XDATCAR's player");
await pressKey(...SPACE);
await waitFor(`window.__gemmyPlaybackState().t > 1`, "the XDATCAR to play past frame 2");
await pressKey(...SPACE);
await waitFor(`!window.__gemmyPlaybackState().playing`, "the XDATCAR to pause");
result.xdatcar = { player: await evaluate(PLAYER), readout: await evaluate(READOUT), title: await evaluate(READOUT_TITLE) };

// 9. The end mode (playback/model.ts): a 5-frame trajectory at 4x. With the Motion section's Loop box unticked, the head stops
// on frame 5 and the bar shows Play. The choice is kept across a reload.
const LOOP_BOX = `[...document.querySelectorAll("#inspector .tp-lblv")].find((r) =>
  r.querySelector(".tp-lblv_l")?.textContent.trim() === "Loop")?.querySelector("input[type=checkbox]")`;
const clickLoop = async () => {
  const at =
    await evaluate(`(() => { const el = ${LOOP_BOX}; el.scrollIntoView({ block: "center" }); const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await s("Input.dispatchMouseEvent", { type: "mousePressed", ...at, button: "left", buttons: 1, clickCount: 1 });
  await s("Input.dispatchMouseEvent", { type: "mouseReleased", ...at, button: "left", buttons: 0, clickCount: 1 });
};
await drop(["five.xyz"]);
await waitFor(shownAt(QUICK), "the 5-frame trajectory's player");
await evaluate(`window.__gemmyPlayback.setSpeed(4)`);
await waitFor(`!!(${LOOP_BOX})`, "the Motion section's Loop box");
result.endMode = { initial: await evaluate(`(${LOOP_BOX}).checked`) };
await clickLoop();
result.endMode.afterClick = await evaluate(`(${LOOP_BOX}).checked`);
await pressKey(...SPACE);
await waitFor(`!window.__gemmyPlaybackState().playing`, "the head to stop on the last frame");
await waitFor(readoutIs(`${QUICK} / ${QUICK}`), "the readout to show the last frame");
result.endMode.stopped = {
  t: await evaluate(`window.__gemmyPlaybackState().t`),
  readout: await evaluate(READOUT),
  motion: await evaluate(MOTION),
  playLabel: await evaluate(`document.querySelector('#player-bar [data-player="play"]').getAttribute("aria-label")`),
};
// The unticked box is kept per browser: a second page of the same origin opens with Loop off.
{
  const second = await connection.send("Target.createTarget", { url: "about:blank" });
  const attached = await connection.send("Target.attachToTarget", { targetId: second.targetId, flatten: true });
  const there = (method, params = {}) => connection.send(method, params, attached.sessionId);
  await there("Page.enable");
  await there("Page.addScriptToEvaluateOnNewDocument", { source: "window.__gemmyTest = true;" });
  await there("Page.navigate", { url: base });
  let kept = null;
  for (let waited = 0; waited < WAIT_MS && kept === null; waited += POLL_MS) {
    const reply = await there("Runtime.evaluate", { expression: `window.__gemmyPlayback?.endMode.value ?? null`, returnByValue: true });
    kept = reply.result.value ?? null;
    if (kept === null) await sleep(POLL_MS);
  }
  result.endMode.reloaded = kept;
  await connection.send("Target.closeTarget", { targetId: second.targetId });
}
// Loop ticked again and the speed back to 1, as the later checks expect.
await clickLoop();
await evaluate(`window.__gemmyPlayback.setSpeed(1)`);

// 5c. The loading state: the read is held before its first frames are published, so the bar shows the loading state (the
// play button disabled and busy, the slider disabled, the readout "1 / …") and Space does nothing. Released, the frames
// arrive and the bar goes on to paused in the same box.
const LOADING_BAR = `(() => {
  const bar = document.querySelector("#player-bar");
  const play = bar.querySelector('[data-player="play"]');
  const slider = bar.querySelector('[data-player="slider"]');
  const r = bar.getBoundingClientRect();
  return {
    box: [r.x, r.y, r.width, r.height],
    busy: play.getAttribute("aria-busy"),
    disabled: play.disabled,
    sliderDisabled: slider.hasAttribute("data-disabled"),
    loaded: slider.style.getPropertyValue("--loaded"),
    readout: bar.querySelector('[data-player="readout"]').textContent,
  };
})()`;
await evaluate(`window.__gemmyMotion.setReadHold("first")`);
await drop(["five.xyz"]);
await waitFor(`${MOTION} === "loading"`, "the player's loading state");
await settle();
result.loading = { held: await evaluate(LOADING_BAR), motion: await evaluate(MOTION) };
await pressKey(...SPACE);
result.loading.spaceIgnored = (await evaluate(PLAYER)).playing === false && (await evaluate(MOTION)) === "loading";
await screenshot("loading");
await evaluate(`window.__gemmyMotion.releaseRead()`);
await waitFor(`${MOTION} === "paused"`, "the player to leave loading once the frames arrive");
await settle();
result.loading.after = { held: await evaluate(LOADING_BAR), motion: await evaluate(MOTION) };
await evaluate(`window.__gemmyMotion.setReadHold("none")`);

// 6. A big trajectory played while it streams in: the head never moves back while the read is going on, and it never
// passes what has arrived. The read is held once its first frames are posted (window.__gemmyMotion.setReadHold), so the
// page plays while the read has certainly not ended, whatever the machine's speed. Once the play state has been seen
// with the read held, the read is released and sampled to its end.
await evaluate(`window.__gemmyMotion.setReadHold("after")`);
await drop(["big.xyz"]);
await waitFor(`window.__gemmyPlaybackState().loadedFrames > 0`, "the first frames of the big file");
await pressKey(...SPACE);
const samples = [];
const sampleOnce = async () => {
  const sample = await evaluate(PLAYER);
  samples.push(sample);
  return sample;
};
const started = Date.now();
while (!(await sampleOnce()).playing) {
  if (Date.now() - started > WAIT_MS) throw new Error("the big file never played while it was held");
  await sleep(SAMPLE_MS);
}
// The head plays on a few more samples while the read is held, then the read goes on.
for (let k = 0; k < 10; k++) {
  await sleep(SAMPLE_MS);
  await sampleOnce();
}
await evaluate(`window.__gemmyMotion.releaseRead()`);
for (;;) {
  const sample = await sampleOnce();
  if (!sample.reading && sample.loadedFrames === BIG_FRAMES) break;
  if (Date.now() - started > WAIT_MS) break;
  await sleep(SAMPLE_MS);
}
const streaming = samples.filter((sample) => sample.reading);
let wrapped = false;
for (let k = 1; k < streaming.length; k++) {
  if (streaming[k].playing && streaming[k].t < streaming[k - 1].t - 1e-9) wrapped = true;
}
result.streaming = {
  readingSamples: streaming.length,
  wrapped,
  passedLoaded: streaming.some((sample) => sample.t > sample.loadedFrames - 1 + 1e-9),
  final: samples[samples.length - 1],
};
await evaluate(`window.__gemmyMotion.setReadHold("none")`);
await pressKey(...SPACE);

// 6b. A walker that crosses the cell's edge: the whole-run scene draws its periodic image beyond the edge, and the view still
// does not move when it replaces frame 0's (ui/stage.ts swapScene).
await drop(["walker.xyz", "pair.toml"]);
await waitFor(shownAt(PAIR_FRAMES), "the walker's player on frame 1");
await waitFor(BAKE_SHOWN, "the walker's bake to be shown");
result.walkerSwap = await evaluate(`JSON.parse(JSON.stringify(window.__gemmyStage.lastSwap))`);
await screenshot("walker-whole-run");

// 7. A bond breaks and re-forms: the pair is within the bond's cutoff on frames 1-4 and 11-15, and beyond it on 5-10 (more
// than the hysteresis). Once the bake is shown, the bonds alive on a frame of each phase are 1, 0 and 1.
await drop(["pair.xyz", "pair.toml"]);
await waitFor(shownAt(PAIR_FRAMES), "the pair's player on frame 1");
await waitFor(BAKE_SHOWN, "the bake to be shown");
const aliveBonds = [];
for (const t of PAIR_PHASES) {
  await seekTo(t);
  await waitFor(`window.__gemmyPlaybackState().t === ${t}`, `the head to seek to ${t}`);
  aliveBonds.push(await evaluate(ALIVE_BONDS));
}
result.bond = { bakeShown: await evaluate(BAKE_SHOWN), aliveBonds };
// The stage just before and just after the whole-run scene replaced frame 0's (ui/stage.ts swapScene).
result.swap = await evaluate(`JSON.parse(JSON.stringify(window.__gemmyStage.lastSwap))`);
await screenshot("pair-whole-run");

// 7b. Ignore blips raised to 7 frames in the Motion section fills the six-frame gap (a gap shorter than 7 is a blip): the bond is alive on the middle frame
// too. Only pass 2 runs again (a retune), so the file is not read again.
await seekTo(PAIR_PHASES[1]);
await waitFor(`window.__gemmyPlaybackState().t === ${PAIR_PHASES[1]}`, "the head to seek to the gap");
const readsBefore = await evaluate(FILE_READS);
const blips = `[...document.querySelectorAll("#inspector .tp-lblv")].find((r) =>
  r.querySelector(".tp-lblv_l")?.textContent.trim() === "Ignore blips")?.querySelector("input")`;
await waitFor(`!!(${blips})`, "the Motion section's Ignore blips field");
const blipsCenter = await evaluate(`(() => { const el = ${blips}; el.scrollIntoView({ block: "center" });
  const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
await s("Input.dispatchMouseEvent", { type: "mousePressed", ...blipsCenter, button: "left", buttons: 1, clickCount: 1 });
await s("Input.dispatchMouseEvent", { type: "mouseReleased", ...blipsCenter, button: "left", buttons: 0, clickCount: 1 });
await evaluate(`(${blips}).select()`);
await s("Input.insertText", { text: "7" });
await s("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: "\r" });
await s("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
await waitFor(`${ALIVE_BONDS} === 1`, "the retuned bake to fill the gap");
result.retuned = { aliveInGap: await evaluate(ALIVE_BONDS), reads: (await evaluate(FILE_READS)) - readsBefore };

// 7c. A rebake whose worker cannot start keeps the frames and the player. The motion worker's meta is taken out, then the
// first Periodic tick box is unticked: that changes a rule the retune cannot change, so the file is read again, and the
// read cannot start. The page keeps the frames and the player, and says the bake failed.
await evaluate(`document.querySelector('meta[name="gemmy-motion"]')?.remove(), true`);
const periodicFirst = `[...document.querySelectorAll("#inspector .tp-lblv")].find((r) =>
  r.querySelector(".tp-lblv_l")?.textContent.trim() === "Periodic")?.querySelector("input[type=checkbox]")`;
await waitFor(`!!(${periodicFirst})`, "the Cell section's Periodic tick boxes");
const periodicCenter = await evaluate(`(() => { const el = ${periodicFirst}; el.scrollIntoView({ block: "center" });
  const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
await s("Input.dispatchMouseEvent", { type: "mousePressed", ...periodicCenter, button: "left", buttons: 1, clickCount: 1 });
await s("Input.dispatchMouseEvent", { type: "mouseReleased", ...periodicCenter, button: "left", buttons: 0, clickCount: 1 });
await waitFor(`document.body.innerText.includes("has no motion worker")`, "the failed rebake's message");
result.rebake = { player: await evaluate(PLAYER), motion: await evaluate(MOTION), bar: await evaluate(BAR_SHOWN) };

// 8. A single-frame POSCAR dropped after it: the trajectory is left, its player goes, and the structure stays.
await drop(["POSCAR"]);
await waitFor(`${MOTION} === "none"`, "the player to go");
result.poscar = { motion: await evaluate(MOTION), bar: await evaluate(BAR_SHOWN), drawnPositions: (await evaluate(DRAWN_POSITIONS)).length };

connection.close();
console.log(JSON.stringify(result));
