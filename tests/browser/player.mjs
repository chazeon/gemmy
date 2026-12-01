// The player bar in headless Chrome, read by tests/test_browser_player.py. For each viewport (the desktop, a 700 px window and
// a phone) it opens the view page, gives the page a five-frame trajectory three frames loaded with the head on frame 2
// (through window.__gemmyPlayback, which the page exposes only to a test page: window.__gemmyTest), and reads the bar's and
// its neighbors' boxes with the dock shut and open (the sheet on the phone), in light and dark. Then it runs the keys and the
// popups on a trajectory. Prints one JSON document.
//
// Usage: node player.mjs <devtools-port> <base-url> [screenshot-dir]
// tests/test_browser_player.py runs this file and asserts on the JSON it prints.
// With a screenshot directory, each measured state is also saved there as <viewport>-<state>-<theme>.png.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { connect } from "./cdp.mjs";

const [portText, base, shotDir = null] = process.argv.slice(2);

const VIEWPORTS = [
  { name: "desktop", width: 1280, height: 800, mode: "wide" },
  { name: "narrow", width: 700, height: 800, mode: "wide" },
  { name: "phone", width: 393, height: 852, mode: "phone" },
];
const THEMES = ["light", "dark"];
// The trajectory the page shows: five frames, three of them here, the head on the second one.
const FRAMES = 5;
const LOADED = 3;
const HEAD = 1.5;
const POLL_MS = 100;
const WAIT_MS = 30000;

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

// The boxes the layout test reads, as the page draws them now. A box is null when the element is not shown.
const MEASURE = `(() => {
  const box = (el) => {
    if (!el || el.getClientRects().length === 0) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, cy: (r.top + r.bottom) / 2 };
  };
  const at = (selector) => box(document.querySelector(selector));
  const bar = (name) => at('#player-bar [data-player="' + name + '"]');
  return {
    viewport: { width: innerWidth, height: innerHeight },
    separatorRole: document.querySelector('#player-bar [role="separator"]')?.getAttribute("role") ?? null,
    mode: document.documentElement.dataset.mode,
    dock: document.documentElement.dataset.dock,
    motion: document.documentElement.dataset.motion,
    stack: document.getElementById("player-bar")?.dataset.stack ?? null,
    scrollWidth: document.documentElement.scrollWidth,
    bar: at("#player-bar"),
    controls: { play: bar("play"), separator: at('#player-bar [role="separator"]'), speed: bar("speed"), slider: bar("slider"), stepBack: bar("step-back"), readout: bar("readout"), stepForward: bar("step-forward") },
    readout: document.querySelector('#player-bar [data-player="readout"]')?.textContent ?? null,
    lens: [...document.querySelectorAll("#lens-column .island")].map((el) => box(el)).filter((b) => b !== null),
    corner: at("#corner-buttons"),
    dockBox: at("#inspector"),
  };
})()`;

// Waits until the condition is true in the page, or fails with what it was waiting for and the page's state.
async function waitFor(evaluate, expression, what) {
  for (let waited = 0; waited < WAIT_MS; waited += POLL_MS) {
    if (await evaluate(`!!(${expression})`)) return;
    await sleep(POLL_MS);
  }
  const state = await evaluate(
    `JSON.stringify({ href: location.href, body: document.body.className, playback: typeof window.__gemmyPlayback, zoom: document.getElementById("zoom-level")?.textContent ?? null, title: document.title, hit: (() => { const b = document.querySelector("#player-bar [data-player=speed]")?.getBoundingClientRect(); if (!b) return null; const el = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return { rect: [b.left, b.top, b.width, b.height], hit: el?.outerHTML.slice(0, 160), state: document.querySelector("#player-bar [data-player=speed]")?.getAttribute("data-state"), menus: document.querySelectorAll("[data-slot=dropdown-menu-content]").length, items: document.querySelectorAll("[role=menuitemradio],[role=menuitem]").length }; })() })`,
  );
  throw new Error(`timeout waiting for ${what}: ${state}`);
}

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

// A plain click from script, for the dock's tab and the customize button (plain buttons).
const click = (selector) =>
  evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error(${JSON.stringify(selector)}); el.click(); return true; })()`);

// A press with the mouse on an element's center, as a user makes it (Radix menus open on a press, not a click).
async function press(selector) {
  const { x, y } = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await s("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await s("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
  await s("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
}

// The dock's slide finishes at once: an idle headless page draws no frames, so its transitions would not advance.
const finishSlides = () => evaluate(`document.getAnimations().forEach((animation) => animation.finish())`);

async function setTheme(theme) {
  await s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
  // Two frames: the page's own colors follow the scheme on the next style pass.
  await evaluate(`new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))`);
}

async function screenshot(name) {
  if (!shotDir) return;
  const { data } = await s("Page.captureScreenshot", { format: "png" });
  await mkdir(shotDir, { recursive: true });
  await writeFile(join(shotDir, `${name}.png`), Buffer.from(data, "base64"));
}

// The dock (on a wide screen) or the customize sheet (on a phone): open or shut.
async function setPanel(viewport, open) {
  const current = await evaluate(`document.documentElement.dataset.dock`);
  if ((current === "open") === open) return;
  if (viewport.name === "phone") await click("#customize-button");
  else await click("#inspector-tab");
  await waitFor(evaluate, `document.documentElement.dataset.dock === ${JSON.stringify(open ? "open" : "shut")}`, "the panel");
  await finishSlides();
}

async function setViewport(viewport) {
  await s("Emulation.setDeviceMetricsOverride", { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: false });
  await waitFor(evaluate, `document.documentElement.dataset.mode === ${JSON.stringify(viewport.mode)}`, `the ${viewport.mode} layout`);
  if (viewport.mode === "phone") {
    await s("Emulation.setDeviceMetricsOverride", { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: true });
  }
}

// A key pressed and released, as a keyboard sends it, with the focus on the page: a button the clicks above left focused
// would take Space for itself (the player's keys leave a focused control its own keys).
async function pressKey(key, code, keyCode) {
  await evaluate(`document.activeElement?.blur?.()`);
  const press = { key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode };
  await s("Input.dispatchKeyEvent", { type: "keyDown", ...press, text: key === " " || key === "," || key === "." ? key : "" });
  await s("Input.dispatchKeyEvent", { type: "keyUp", ...press });
}
// A key held down: its first press, then the auto-repeat the OS sends while it is held, then its release.
async function holdKey(key, code, keyCode) {
  const press = { key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode };
  await s("Input.dispatchKeyEvent", { type: "keyDown", ...press, text: key === " " ? key : "" });
  for (let repeat = 0; repeat < 3; repeat++) {
    await s("Input.dispatchKeyEvent", { type: "keyDown", ...press, text: key === " " ? key : "", autoRepeat: true });
  }
  await s("Input.dispatchKeyEvent", { type: "keyUp", ...press });
}
// A key pressed on the focused slider thumb: the focus stays where it is (pressKey would move it to the page).
async function pressOnThumb(key, code, keyCode) {
  const press = { key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode };
  await s("Input.dispatchKeyEvent", { type: "keyDown", ...press });
  await s("Input.dispatchKeyEvent", { type: "keyUp", ...press });
}
const PAGE_UP = ["PageUp", "PageUp", 33];
const PAGE_DOWN = ["PageDown", "PageDown", 34];
const HOME = ["Home", "Home", 36];
const DOWN = ["ArrowDown", "ArrowDown", 40];
// A finger's tap on an element's center: a touch start and end, as a phone sends it.
async function touchTap(selector) {
  const { x, y } = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await s("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  await s("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}
const PLAYER = `(() => { const { playing, t } = window.__gemmyPlaybackState(); return { playing, t }; })()`;
const SPACE = [" ", "Space", 32];
const COMMA = [",", "Comma", 188];
const PERIOD = [".", "Period", 190];
const RIGHT = ["ArrowRight", "ArrowRight", 39];
const ESCAPE = ["Escape", "Escape", 27];
// Which popups are open. A closing menu stays in the page until its exit animation ends, which an idle page does not run, so
// "open" is the menu's data-state, not its presence.
const POPUPS_OPEN = `({ speed: !!document.querySelector('[data-slot=dropdown-menu-content][data-state=open] [role=menuitemradio]'), exportMenu: !!document.querySelector('#export-panel[data-state=open]') })`;

// No WebGL 2 means no picture: the caller retries with software rendering. Exit code 3 says so, as driver.mjs does.
const webgl = await evaluate(`!!document.createElement("canvas").getContext("webgl2")`);
if (!webgl) {
  console.error("WebGL 2 did not start");
  connection.close();
  process.exit(3);
}
await s("Page.enable");
await s("Runtime.enable");
// window.__gemmyTest is the test flag the page reads (player-bar.tsx exposes the store through it, camera/view.ts glides at once).
await s("Page.addScriptToEvaluateOnNewDocument", { source: "window.__gemmyTest = true;" });
await s("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
await s("Page.navigate", { url: base });
await waitFor(
  evaluate,
  `window.__gemmyPlayback && !document.body.classList.contains("booting") && document.getElementById("zoom-level").textContent !== ""`,
  "the page to be ready",
);

// The page with no trajectory (no frames yet): the bar is not shown at all, and the keys do nothing.
const result = { none: await evaluate(MEASURE) };
await pressKey(...SPACE);
await pressKey(...COMMA);
result.keysWithoutTrajectory = await evaluate(PLAYER);

for (const viewport of VIEWPORTS) {
  await setViewport(viewport);
  // The trajectory is set on every viewport: the page keeps the frames and the head through the others.
  await evaluate(
    `(() => { const p = window.__gemmyPlayback; p.frames.setEstimatedFrames(${FRAMES}); p.frames.setLoaded(${LOADED}); p.seek(${HEAD}); return true; })()`,
  );
  // The panel states to measure: the dock shut and open on a wide screen, the sheet shut and open on the phone.
  const states = viewport.name === "phone" ? [["shut", false], ["sheet", true]] : [["shut", false], ["open", true]];
  result[viewport.name] = {};
  for (const [state, open] of states) {
    await setPanel(viewport, open);
    result[viewport.name][state] = {};
    for (const theme of THEMES) {
      await setTheme(theme);
      result[viewport.name][state][theme] = await evaluate(MEASURE);
      await screenshot(`${viewport.name}-${state}-${theme}`);
    }
  }
  await setPanel(viewport, false);
}

// The keys and the popups run on the desktop: the phone's emulation is touch, and a press there is not a mouse press.
await setViewport(VIEWPORTS[0]);
// The keys on a trajectory, from the head on frame 2 of five with every frame here. The arrows turn the view, so they leave the
// head alone; the comma and period keys step a frame; Space plays for a moment and pauses, and the head moves only while it plays.
await evaluate(`(() => { const p = window.__gemmyPlayback; p.frames.setLoaded(${FRAMES}); p.pause(); p.seek(${HEAD}); return true; })()`);
result.keys = { start: await evaluate(PLAYER) };
await pressKey(...RIGHT);
result.keys.afterArrow = await evaluate(PLAYER);
await pressKey(...PERIOD);
result.keys.stepped = await evaluate(PLAYER);
await pressKey(...COMMA);
result.keys.steppedBack = await evaluate(PLAYER);
await pressKey(...SPACE);
// A play of a few frames: at speed 1 the head covers 30 frames a second, so 300 ms is about nine, and the loop keeps it in the run.
await sleep(300);
result.keys.playing = await evaluate(PLAYER);
// Space held down repeats: the repeats are consumed, so the held key does not toggle the play again.
await holdKey(...SPACE);
result.keys.afterHeldSpace = await evaluate(PLAYER);
result.keys.paused = await evaluate(PLAYER);
await sleep(200);
result.keys.pausedLater = await evaluate(PLAYER);
await pressKey(...COMMA);
result.keys.steppedBackPaused = await evaluate(PLAYER);

// The step buttons: a click steps a frame; held, Next repeats after a delay and stops at the last frame; each is disabled at
// its end, and at the last frame that has arrived while the file is still read.
const STEP_BACK = '#player-bar [data-player="step-back"]';
const STEP_FORWARD = '#player-bar [data-player="step-forward"]';
const isDisabled = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)}).disabled`);
// A press held for `ms` on an element's center, then released: the press a user holds on a step button.
async function holdPress(selector, ms) {
  const { x, y } = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await s("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await s("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
  await sleep(ms);
  await s("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
}
await evaluate(`(() => { const p = window.__gemmyPlayback; p.frames.setLoaded(${FRAMES}); p.pause(); p.seek(0); return true; })()`);
result.steps = { startDisabled: await isDisabled(STEP_BACK) };
await press(STEP_FORWARD);
result.steps.clicked = await evaluate(PLAYER);
await press(STEP_BACK);
result.steps.clickedBack = await evaluate(PLAYER);
await holdPress(STEP_FORWARD, 1000);
result.steps.held = await evaluate(PLAYER);
result.steps.endDisabled = await isDisabled(STEP_FORWARD);
await holdPress(STEP_BACK, 1000);
result.steps.heldBack = await evaluate(PLAYER);
await evaluate(`(() => { const p = window.__gemmyPlayback; p.frames.setLoaded(3); p.seek(1); return true; })()`);
await press(STEP_FORWARD);
result.steps.readingStepped = await evaluate(PLAYER);
result.steps.readingEndDisabled = await isDisabled(STEP_FORWARD);
await evaluate(`window.__gemmyPlayback.frames.setLoaded(${FRAMES})`);

// The play head's grab area: a press 6 px beside the line grabs the thumb, so the head does not jump to the press.
await evaluate(`(() => { const p = window.__gemmyPlayback; p.frames.setLoaded(${FRAMES}); p.pause(); p.seek(${HEAD}); return true; })()`);
const grab = await evaluate(`(() => { const r = document.querySelector('#player-bar [role=slider]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
result.grab = { before: await evaluate(PLAYER) };
await s("Input.dispatchMouseEvent", { type: "mousePressed", x: grab.x + 6, y: grab.y, button: "left", buttons: 1, clickCount: 1 });
await s("Input.dispatchMouseEvent", { type: "mouseReleased", x: grab.x + 6, y: grab.y, button: "left", buttons: 0, clickCount: 1 });
result.grab.after = await evaluate(PLAYER);

// The click-to-seek area is the bar's row, not just the thin track: a press 12 px above the track's center line, three quarters
// along the track, seeks there.
await evaluate(`(() => { const p = window.__gemmyPlayback; p.frames.setLoaded(${FRAMES}); p.pause(); p.seek(0); return true; })()`);
const seekArea = await evaluate(`(() => { const t = document.querySelector('#player-bar [data-slot=slider-track]').getBoundingClientRect(); return { x: t.left + t.width * 0.75, y: t.top + t.height / 2 - 12 }; })()`);
await s("Input.dispatchMouseEvent", { type: "mousePressed", x: seekArea.x, y: seekArea.y, button: "left", buttons: 1, clickCount: 1 });
await s("Input.dispatchMouseEvent", { type: "mouseReleased", x: seekArea.x, y: seekArea.y, button: "left", buttons: 0, clickCount: 1 });
result.seekAbove = await evaluate(PLAYER);

// The slider's keys, from the focused thumb: the arrows step a frame, Page Up and Page Down ten (clamped to the run), and Home
// goes to the start (Radix's). Down is a step back, as Left is.
await evaluate(`(() => { const p = window.__gemmyPlayback; p.seek(${HEAD}); return true; })()`);
await evaluate(`document.querySelector("#player-bar [role=slider]").focus()`);
result.thumb = { start: await evaluate(PLAYER) };
await pressOnThumb(...RIGHT);
result.thumb.right = await evaluate(PLAYER);
await pressOnThumb(...DOWN);
result.thumb.down = await evaluate(PLAYER);
await pressOnThumb(...PAGE_UP);
result.thumb.pageUp = await evaluate(PLAYER);
await pressOnThumb(...PAGE_DOWN);
result.thumb.pageDown = await evaluate(PLAYER);
await pressOnThumb(...RIGHT);
await pressOnThumb(...RIGHT);
await pressOnThumb(...HOME);
result.thumb.home = await evaluate(PLAYER);
await evaluate(`document.activeElement?.blur?.()`);

// Scrubbing: the pointer down on the slider pauses a playing head, and the release resumes it.
await evaluate(`(() => { const p = window.__gemmyPlayback; p.seek(${HEAD}); p.play(); return true; })()`);
const track = await evaluate(`(() => { const r = document.querySelector('#player-bar [data-player="slider"]').getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
await s("Input.dispatchMouseEvent", { type: "mouseMoved", x: track.x, y: track.y });
await s("Input.dispatchMouseEvent", { type: "mousePressed", x: track.x, y: track.y, button: "left", buttons: 1, clickCount: 1 });
result.scrub = { during: await evaluate(PLAYER) };
await s("Input.dispatchMouseEvent", { type: "mouseReleased", x: track.x, y: track.y, button: "left", buttons: 0, clickCount: 1 });
await sleep(50);
result.scrub.after = await evaluate(PLAYER);
await pressKey(...SPACE);

// A click on the thumb that moves nothing still resumes a playing head. The clock is stopped while the pointer works, so the
// head holds its value: two clicks calibrate the pixel-to-value map, then the press lands on the head's value, Radix sees no
// change and fires no value commit. The clock is restored after.
await evaluate(`(() => { const p = window.__gemmyPlayback; window.__gemmySavedAdvance = p.advance; p.advance = () => {}; return true; })()`);
const railAt = (fraction) => evaluate(`(() => { const r = document.querySelector('#player-bar [data-player="slider"]').getBoundingClientRect();
  return { x: r.left + r.width * ${fraction}, y: r.top + r.height / 2 }; })()`);
const clickAt = async (at) => {
  await s("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
  await s("Input.dispatchMouseEvent", { type: "mousePressed", x: at.x, y: at.y, button: "left", buttons: 1, clickCount: 1 });
  await s("Input.dispatchMouseEvent", { type: "mouseReleased", x: at.x, y: at.y, button: "left", buttons: 0, clickCount: 1 });
  await sleep(50);
  return (await evaluate(PLAYER)).t;
};
const low = await railAt(0.3);
const high = await railAt(0.4);
const valueLow = await clickAt(low);
const valueHigh = await clickAt(high);
const perPixel = (valueHigh - valueLow) / (high.x - low.x);
const onHead = { x: low.x + (HEAD - valueLow) / perPixel, y: low.y };
await evaluate(`(() => { const p = window.__gemmyPlayback; p.seek(${HEAD}); p.play(); return true; })()`);
await clickAt(onHead);
result.thumbClick = await evaluate(PLAYER);
await evaluate(`(() => { const p = window.__gemmyPlayback; p.advance = window.__gemmySavedAdvance; return true; })()`);
await pressKey(...SPACE);

// The popups, both ways: the speed menu and the Export menu. Opening one closes the other (ui/panels.ts setPanel).
await press("#player-bar [data-player=speed]");
await waitFor(evaluate, `${POPUPS_OPEN}.speed`, "the speed menu to open");
result.popups = { speedAlone: await evaluate(POPUPS_OPEN) };
await press("#export-button");
await waitFor(evaluate, `${POPUPS_OPEN}.exportMenu`, "the export menu to open");
result.popups.exportOpened = await evaluate(POPUPS_OPEN);
await pressKey(...ESCAPE);
// A closing menu holds the pointer until its exit animation ends, and an idle page does not run it: finish it here.
await finishSlides();
await waitFor(evaluate, `!${POPUPS_OPEN}.exportMenu`, "the export menu to shut");
await press("#export-button");
await waitFor(evaluate, `${POPUPS_OPEN}.exportMenu`, "the export menu to open again");
await press("#player-bar [data-player=speed]");
await waitFor(evaluate, `${POPUPS_OPEN}.speed`, "the speed menu to open after the export menu");
result.popups.speedOpened = await evaluate(POPUPS_OPEN);
await pressKey(...ESCAPE);
await finishSlides();
await waitFor(evaluate, `!${POPUPS_OPEN}.speed`, "the speed menu to shut");

// The phone, with a finger: a real touch tap on the speed button opens its menu (not a mouse press, which the emulation does
// not send as one).
await setViewport(VIEWPORTS[2]);
await touchTap("#player-bar [data-player=speed]");
await waitFor(evaluate, `${POPUPS_OPEN}.speed`, "the speed menu to open on a touch tap");
result.phoneTouch = await evaluate(POPUPS_OPEN);
await pressKey(...ESCAPE);
await finishSlides();
await waitFor(evaluate, `!${POPUPS_OPEN}.speed`, "the phone's speed menu to shut");

// The paused readout shows the exact frame at once, padded to the run's digits: 1234 frames, the head at 122.5 is frame 123.
await setViewport(VIEWPORTS[0]);
await evaluate(`(() => { const p = window.__gemmyPlayback; p.frames.setEstimatedFrames(1234); p.frames.setLoaded(1234); p.pause(); p.seek(122.5); return true; })()`);
await waitFor(evaluate, `document.querySelector('#player-bar [data-player=readout]').textContent === "0123 / 1234"`, "the paused readout to show frame 123");
result.pausedExact = await evaluate(`document.querySelector('#player-bar [data-player=readout]').textContent`);
await evaluate(`window.__gemmyPlayback.frames.setEstimatedFrames(${FRAMES})`);

connection.close();
console.log(JSON.stringify(result));
