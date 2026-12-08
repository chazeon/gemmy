// The player bar (web/src/app/react/player-bar.tsx, docs/ui.md "Player bar"), ported from tests/test_browser_player.py and its driver
// tests/browser/player.mjs (deleted, git history). At 1280 x 800, 700 x 800 and 393 x 852, with the dock shut and open (the
// phone's sheet), the bar is level with the lens row and the corner island when the room between them is enough, and above
// the bottom row when it is not. It never overlaps them, and its controls share one line. The keys, the step buttons, the
// slider and the popups run on a five-frame trajectory the page is given through window.__gemmyPlayback (the page's test
// hook). Each test opens a fresh page at its own viewport on the view page (view-closed). Waits are state waits; the few
// clocks the old driver had are kept where they are, marked with a comment.
import { type BrowserContext, expect, type Page } from "@playwright/test";
import { pageUrl } from "./run-state";
import { test as base } from "./support/test";
import { type TestWindow } from "./support/viewer-hooks";

type Theme = "light" | "dark";
interface Viewport {
  name: "desktop" | "narrow" | "phone";
  width: number;
  height: number;
  mode: "wide" | "phone";
  isMobile: boolean;
  hasTouch: boolean;
}
const DESKTOP: Viewport = { name: "desktop", width: 1280, height: 800, mode: "wide", isMobile: false, hasTouch: false };
const NARROW: Viewport = { name: "narrow", width: 700, height: 800, mode: "wide", isMobile: false, hasTouch: false };
// The phone as the old driver had it (a mobile viewport, a fine pointer: the step boxes are 24 px). PHONE_TOUCH adds touch
// for the one test that taps with a finger.
const PHONE: Viewport = { name: "phone", width: 393, height: 852, mode: "phone", isMobile: true, hasTouch: false };
const PHONE_TOUCH: Viewport = { ...PHONE, hasTouch: true };

// The trajectory the page shows in most tests: five frames.
const FRAMES = 5;
const HEAD = 1.5;
// A control's height is the stock button's (36 px) and the center lines agree to half a pixel.
const CONTROL_HEIGHT = 36;
const LINE_TOLERANCE = 0.5;
// How close the bar may come to a neighbor before it counts as overlapping (a rounding margin, in pixels).
const NO_OVERLAP = 0.5;
// The --gap between islands, and the bar's widest (style.css tokens).
const GAP = 8;
const BAR_MAX = 560;
// The bar's stack, by "<viewport> <state>": "level" when the room between the lens row and the corner island is at least
// --bar-level-min (320 px), else "above" the bottom row. The dock open at 1280 px leaves 272 px, so it goes above.
const STACK: Record<string, "level" | "above"> = {
  "desktop shut": "level",
  "desktop open": "above",
  "narrow shut": "above",
  "narrow open": "above",
  "phone shut": "above",
  "phone sheet": "above",
};

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
  cy: number;
}
type Control = "play" | "separator" | "speed" | "slider" | "stepBack" | "readout" | "stepForward";
// The boxes the layout checks read, as the page draws them now. A box is null when the element is not shown.
interface Measure {
  viewport: { width: number; height: number };
  scrollWidth: number;
  motion: string | null;
  stack: string | null;
  separatorRole: string | null;
  bar: Box | null;
  controls: Record<Control, Box | null>;
  readout: string | null;
  lens: Box[];
  corner: Box | null;
}
interface PlayerState {
  playing: boolean;
  t: number;
}
interface Popups {
  speed: boolean;
  exportMenu: boolean;
}
interface PanelState {
  name: string;
  open: boolean;
}
interface Run {
  viewport: Viewport;
  states: PanelState[];
}

const SHUT: PanelState = { name: "shut", open: false };
const OPEN: PanelState = { name: "open", open: true };
const SHEET: PanelState = { name: "sheet", open: true };
// The panel states of each viewport: the dock shut and open on a wide screen, the sheet shut and open on the phone.
const WIDE_RUN = [SHUT, OPEN];
const PHONE_RUN = [SHUT, SHEET];
const ALL_RUNS: Run[] = [
  { viewport: DESKTOP, states: WIDE_RUN },
  { viewport: NARROW, states: WIDE_RUN },
  { viewport: PHONE, states: PHONE_RUN },
];

const SPEED = '#player-bar [data-player="speed"]';
const SLIDER = '#player-bar [data-player="slider"]';
const THUMB = "#player-bar [role=slider]";
const READOUT = '#player-bar [data-player="readout"]';
const STEP_BACK = '#player-bar [data-player="step-back"]';
const STEP_FORWARD = '#player-bar [data-player="step-forward"]';

// Opens a fresh page at the viewport, waits for the page to be ready (the playback hook, the boot done, the mode), and closes
// its context after the test.
const test = base.extend<{ open: (viewport: Viewport) => Promise<Page> }>({
  open: async ({ browser }, use) => {
    const contexts: BrowserContext[] = [];
    await use(async (viewport) => {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        isMobile: viewport.isMobile,
        hasTouch: viewport.hasTouch,
      });
      contexts.push(context);
      const page = await context.newPage();
      await page.addInitScript(() => {
        (window as TestWindow).__gemmyTest = true;
      });
      await page.goto(pageUrl("view-closed"));
      await expect
        .poll(() =>
          page.evaluate((mode) => {
            const hooks = window as TestWindow;
            return (
              hooks.__gemmyPlayback !== undefined &&
              !document.body.classList.contains("booting") &&
              (document.getElementById("zoom-level")?.textContent ?? "") !== "" &&
              document.documentElement.dataset.mode === mode
            );
          }, viewport.mode),
        )
        .toBe(true);
      return page;
    });
    for (const context of contexts) await context.close();
  },
});

// The page's trajectory: `total` frames in the file, `loaded` of them arrived, the head at `head` (in frames), paused or not.
async function setTrajectory(
  page: Page,
  { total = FRAMES, loaded = FRAMES, head = HEAD, paused = false } = {},
): Promise<void> {
  await page.evaluate(
    ({ total, loaded, head, paused }) => {
      const playback = (window as TestWindow).__gemmyPlayback;
      if (playback === undefined) throw new Error("the page has no playback hook");
      playback.frames.setEstimatedFrames(total);
      playback.frames.setLoaded(loaded);
      if (paused) playback.pause();
      playback.seek(head);
    },
    { total, loaded, head, paused },
  );
}

function playerState(page: Page): Promise<PlayerState> {
  return page.evaluate(() => {
    const state = (window as TestWindow).__gemmyPlaybackState?.();
    return { playing: state?.playing ?? false, t: state?.t ?? Number.NaN };
  });
}

function popups(page: Page): Promise<Popups> {
  // A closing menu stays in the page until its exit animation ends, which an idle page does not run, so "open" is the menu's
  // data-state, not its presence.
  return page.evaluate(() => ({
    speed: !!document.querySelector("[data-slot=dropdown-menu-content][data-state=open] [role=menuitemradio]"),
    exportMenu: !!document.querySelector("#export-panel[data-state=open]"),
  }));
}

// The dock's slide finishes at once: an idle headless page draws no frames, so its transitions would not advance.
function finishSlides(page: Page): Promise<void> {
  return page.evaluate(() => {
    for (const animation of document.getAnimations()) animation.finish();
  });
}

// Asserts that a value is within `abs` of the expected one (the old pytest.approx checks).
function expectNear(actual: number, expected: number, abs = 1e-6): void {
  expect(Math.abs(actual - expected), `${actual} is not ${expected}`).toBeLessThanOrEqual(abs);
}

// The dock (on a wide screen) or the customize sheet (on a phone): open or shut.
async function setPanel(page: Page, viewport: Viewport, open: boolean): Promise<void> {
  const current = await page.evaluate(() => document.documentElement.dataset.dock);
  if ((current === "open") === open) return;
  const button = viewport.mode === "phone" ? "#customize-button" : "#inspector-tab";
  await page.locator(button).click();
  await expect(page.locator("html")).toHaveAttribute("data-dock", open ? "open" : "shut");
  await finishSlides(page);
}

// The page's own colors follow the scheme on the next style pass: two frames, not a delay.
async function setTheme(page: Page, theme: Theme): Promise<void> {
  await page.emulateMedia({ colorScheme: theme });
  await page.evaluate(() => new Promise<void>((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok()))));
}

// The layout the page shows now: boxes of the bar, its controls, its neighbors and the page's width.
function measure(page: Page): Promise<Measure> {
  return page.evaluate((): Measure => {
    const box = (el: Element | null): Box | null => {
      if (!el || el.getClientRects().length === 0) return null;
      const r = el.getBoundingClientRect();
      return {
        left: r.left,
        right: r.right,
        top: r.top,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
        cy: (r.top + r.bottom) / 2,
      };
    };
    const at = (selector: string) => box(document.querySelector(selector));
    const control = (name: string) => at(`#player-bar [data-player="${name}"]`);
    return {
      viewport: { width: innerWidth, height: innerHeight },
      scrollWidth: document.documentElement.scrollWidth,
      motion: document.documentElement.dataset.motion ?? null,
      stack: document.getElementById("player-bar")?.dataset.stack ?? null,
      separatorRole: document.querySelector('#player-bar [role="separator"]')?.getAttribute("role") ?? null,
      bar: at("#player-bar"),
      controls: {
        play: control("play"),
        separator: at('#player-bar [role="separator"]'),
        speed: control("speed"),
        slider: control("slider"),
        stepBack: control("step-back"),
        readout: control("readout"),
        stepForward: control("step-forward"),
      },
      readout: document.querySelector('#player-bar [data-player="readout"]')?.textContent ?? null,
      lens: [...document.querySelectorAll("#lens-column .island")]
        .map((el) => box(el))
        .filter((b): b is Box => b !== null),
      corner: at("#corner-buttons"),
    };
  });
}

// The layout measured on each run, in each state and theme, keyed "<viewport> <state> <theme>". `shot`, when given, is
// called with each measured state's name (the review screenshots).
async function measureRuns(
  open: (viewport: Viewport) => Promise<Page>,
  runs: Run[],
  themes: Theme[],
  shot?: (name: string, page: Page) => Promise<void>,
): Promise<Record<string, Measure>> {
  const measured: Record<string, Measure> = {};
  for (const run of runs) {
    const page = await open(run.viewport);
    await setTrajectory(page);
    for (const state of run.states) {
      await setPanel(page, run.viewport, state.open);
      for (const theme of themes) {
        await setTheme(page, theme);
        measured[`${run.viewport.name} ${state.name} ${theme}`] = await measure(page);
        await shot?.(`${run.viewport.name}-${state.name}-${theme}`, page);
      }
    }
  }
  return measured;
}

// Failures of the controls: they share the bar's center line, and the play and speed buttons are the stock height.
function controlFailures(where: string, m: Measure): string[] {
  const bar = m.bar;
  if (bar === null) return [`${where}: the player bar is not shown`];
  const failures: string[] = [];
  if (m.motion !== "paused") failures.push(`${where}: data-motion is ${JSON.stringify(m.motion)}, expected 'paused'`);
  for (const [name, c] of Object.entries(m.controls)) {
    if (c === null) failures.push(`${where}: the ${name} is not shown`);
    else if (Math.abs(c.cy - bar.cy) > LINE_TOLERANCE)
      failures.push(`${where}: the ${name} center ${c.cy.toFixed(2)} is off the bar's ${bar.cy.toFixed(2)}`);
  }
  for (const name of ["play", "speed"] as const) {
    const c = m.controls[name];
    if (c && Math.abs(c.height - CONTROL_HEIGHT) > LINE_TOLERANCE)
      failures.push(`${where}: the ${name} is ${c.height} px tall, expected ${CONTROL_HEIGHT}`);
  }
  return failures;
}

// Level: on the center line of the lens row and the corner island, --gap from each, at most --bar-max wide.
function levelFailures(where: string, m: Measure): string[] {
  const failures = controlFailures(where, m);
  const { bar, corner, lens } = m;
  if (bar === null || corner === null || lens.length === 0)
    return [...failures, `${where}: the bar, the corner island or the lens row is not shown`];
  for (const island of lens) {
    if (Math.abs(island.cy - bar.cy) > LINE_TOLERANCE)
      failures.push(`${where}: the lens row's center ${island.cy.toFixed(2)} is off the bar's ${bar.cy.toFixed(2)}`);
    if (bar.left < island.right + GAP - NO_OVERLAP)
      failures.push(`${where}: the bar starts at ${bar.left.toFixed(1)}, closer than --gap to the lens row`);
  }
  if (Math.abs(corner.cy - bar.cy) > LINE_TOLERANCE)
    failures.push(`${where}: the corner island's center ${corner.cy.toFixed(2)} is off the bar's ${bar.cy.toFixed(2)}`);
  if (bar.right > corner.left - GAP + NO_OVERLAP)
    failures.push(`${where}: the bar ends at ${bar.right.toFixed(1)}, closer than --gap to the corner island`);
  if (bar.width > BAR_MAX + LINE_TOLERANCE)
    failures.push(`${where}: the bar is ${bar.width.toFixed(1)} px wide, more than --bar-max ${BAR_MAX}`);
  return failures;
}

// Above: the bar sits above the bottom row, its controls on one line, inside the window.
function aboveFailures(where: string, m: Measure): string[] {
  const failures = controlFailures(where, m);
  const { bar, corner, lens } = m;
  if (bar === null || corner === null || lens.length === 0)
    return [...failures, `${where}: the bar, the corner island or the lens row is not shown`];
  const bottomRowTop = Math.min(corner.top, ...lens.map((island) => island.top));
  if (bar.bottom > bottomRowTop - GAP + NO_OVERLAP)
    failures.push(
      `${where}: the bar ends at ${bar.bottom.toFixed(1)}, not --gap above the bottom row from ${bottomRowTop.toFixed(1)}`,
    );
  if (bar.left < 0 || bar.right > m.viewport.width) failures.push(`${where}: the bar is outside the window`);
  return failures;
}

// The bar's stack and its neighbors, and that the page does not scroll sideways.
function barFailures(key: string, where: string, m: Measure): string[] {
  const expected = STACK[key.split(" ").slice(0, 2).join(" ")];
  const failures: string[] = [];
  if (m.stack !== expected) failures.push(`${where}: the bar is ${JSON.stringify(m.stack)}, expected '${expected}'`);
  failures.push(...(expected === "level" ? levelFailures(where, m) : aboveFailures(where, m)));
  if (m.scrollWidth > m.viewport.width) failures.push(`${where}: the page is ${m.scrollWidth} px wide`);
  return failures;
}

// The bar reads play, the separator, speed, the slider, then the stepper, and the controls fit (no overlaps).
function orderFailures(where: string, m: Measure): string[] {
  const failures: string[] = [];
  const c = m.controls;
  if (c.play === null || c.separator === null || c.speed === null || c.slider === null || c.stepBack === null)
    return [`${where}: a control is not shown`];
  if (m.bar === null || c.stepForward === null || c.readout === null)
    return [`${where}: the bar or a stepper control is not shown`];
  if (
    !(
      c.play.left < c.separator.left &&
      c.separator.left < c.speed.left &&
      c.speed.left < c.slider.left &&
      c.slider.left < c.stepBack.left
    )
  )
    failures.push(`${where}: the order is not play, separator, speed, slider, stepper`);
  if (!(c.play.right <= c.separator.left && c.separator.right <= c.speed.left))
    failures.push(`${where}: the separator overlaps play or speed`);
  if (Math.abs(c.separator.cy - m.bar.cy) > LINE_TOLERANCE)
    failures.push(`${where}: the separator is not centered on the bar's line`);
  if (m.separatorRole !== "separator")
    failures.push(`${where}: the divider is not the shared Divider (role separator)`);
  if (Math.abs(c.separator.height - (CONTROL_HEIGHT - 12)) > LINE_TOLERANCE)
    failures.push(`${where}: the divider is ${c.separator.height} px tall, expected the row less its my-1.5`);
  if (!(c.stepBack.right <= c.readout.left && c.readout.right <= c.stepForward.left))
    failures.push(`${where}: the readout is not between the two steps`);
  if (c.stepForward.right > m.bar.right + 0.5) failures.push(`${where}: the stepper runs past the bar`);
  for (const name of ["stepBack", "stepForward"] as const) {
    const step = c[name];
    if (step && Math.abs(step.width - 24) > LINE_TOLERANCE)
      failures.push(`${where}: the ${name} is ${step.width} px wide, expected 24`);
  }
  return failures;
}

// The center of an element, in page pixels, for a real mouse or finger.
async function centerOf(page: Page, selector: string): Promise<{ x: number; y: number }> {
  const box = await page.locator(selector).boundingBox();
  if (box === null) throw new Error(`no box for ${selector}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

// A press and release with the mouse at a point, as a user makes it (Radix menus open on a press).
async function clickPoint(page: Page, x: number, y: number): Promise<void> {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.up();
}

async function press(page: Page, selector: string): Promise<void> {
  const { x, y } = await centerOf(page, selector);
  await clickPoint(page, x, y);
}

// A press held on an element's center for `ms`, then released: the press a user holds on a step button.
async function holdPress(page: Page, selector: string, ms: number): Promise<void> {
  const { x, y } = await centerOf(page, selector);
  await page.mouse.move(x, y);
  await page.mouse.down();
  // The hold is the test's clock: the step button repeats while it is held, for this long.
  await page.waitForTimeout(ms);
  await page.mouse.up();
}

// A key pressed and released with the focus on the page: a button left focused would take Space for itself.
async function pressKey(page: Page, key: string): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press(key);
}

// A key held down: its first press, then the three auto-repeats the OS sends while it is held, then its release.
async function holdKey(page: Page, key: string): Promise<void> {
  await page.keyboard.down(key);
  for (let repeat = 0; repeat < 3; repeat++) await page.keyboard.down(key);
  await page.keyboard.up(key);
}

const SPACE = "Space";
const COMMA = ",";
const PERIOD = ".";
const RIGHT = "ArrowRight";
const ESCAPE = "Escape";

test.describe("the player bar", () => {
  test.describe.configure({ timeout: 120_000 });

  test("the bar is level on the desktop when there is room", async ({ open }) => {
    const measured = await measureRuns(open, [{ viewport: DESKTOP, states: [SHUT] }], ["light", "dark"]);
    const failures = [
      ...barFailures("desktop shut", "desktop shut light", measured["desktop shut light"]),
      ...barFailures("desktop shut", "desktop shut dark", measured["desktop shut dark"]),
    ];
    expect(failures).toEqual([]);
  });

  test("the bar goes above the bottom row when the room is under the minimum", async ({ open }) => {
    const measured = await measureRuns(
      open,
      [
        { viewport: DESKTOP, states: [OPEN] },
        { viewport: NARROW, states: WIDE_RUN },
        { viewport: PHONE, states: PHONE_RUN },
      ],
      ["light"],
    );
    const failures = ["desktop open", "narrow shut", "narrow open", "phone shut", "phone sheet"].flatMap((key) =>
      barFailures(key, `${key} light`, measured[`${key} light`]),
    );
    expect(failures).toEqual([]);
  });

  test("the controls share the bar center line in both themes", async ({ open }) => {
    const measured = await measureRuns(open, ALL_RUNS, ["light", "dark"]);
    const failures = Object.entries(measured).flatMap(([where, m]) => controlFailures(where, m));
    expect(failures).toEqual([]);
  });

  test("the page does not scroll sideways at any width", async ({ open }) => {
    const measured = await measureRuns(open, ALL_RUNS, ["light"]);
    const failures = Object.entries(measured)
      .filter(([, m]) => m.scrollWidth > m.viewport.width)
      .map(([where, m]) => `${where}: the page is ${m.scrollWidth} px wide`);
    expect(failures).toEqual([]);
  });

  test("a page with no trajectory shows no player bar", async ({ open }) => {
    const page = await open(DESKTOP);
    const m = await measure(page);
    expect(m.motion).toBe("none");
    expect(m.bar).toBeNull();
  });

  test("the keys do nothing without a trajectory", async ({ open }) => {
    const page = await open(DESKTOP);
    await pressKey(page, SPACE);
    await pressKey(page, COMMA);
    expect(await playerState(page)).toEqual({ playing: false, t: 0 });
  });

  test("the arrows turn the view and leave the head", async ({ open }) => {
    const page = await open(DESKTOP);
    await setTrajectory(page, { loaded: FRAMES, paused: true });
    await pressKey(page, RIGHT);
    expect((await playerState(page)).playing).toBe(false);
    expectNear((await playerState(page)).t, HEAD);
  });

  // @timing: the play runs for a set time and the head must stay paused for a set time (the clocks are the assertions).
  test("comma and period step a frame, and space plays and pauses", { tag: "@timing" }, async ({ open }) => {
    const page = await open(DESKTOP);
    await setTrajectory(page, { loaded: FRAMES, paused: true });
    expectNear((await playerState(page)).t, HEAD);
    await pressKey(page, PERIOD);
    const stepped = await playerState(page);
    expect(stepped.playing).toBe(false);
    expectNear(stepped.t, 2, 1e-6);
    await pressKey(page, COMMA);
    const steppedBack = await playerState(page);
    expect(steppedBack.playing).toBe(false);
    expectNear(steppedBack.t, 1, 1e-6);
    await pressKey(page, SPACE);
    // The test's clock: a play of a few frames. At speed 1 the head covers 30 frames a second, so 300 ms is about nine,
    // and the loop keeps it in the run.
    await page.waitForTimeout(300);
    const playing = await playerState(page);
    expect(playing.playing).toBe(true);
    expect(playing.t, "the head did not move while it played").not.toBeCloseTo(steppedBack.t, 3);
    await pressKey(page, SPACE);
    // A pause eases the head to the nearest frame over 120 ms: the test's clock waits that out, then the head must stay put.
    await page.waitForTimeout(200);
    const paused = await playerState(page);
    expect(paused.playing).toBe(false);
    expectNear(paused.t, Math.round(paused.t), 1e-6);
    await page.waitForTimeout(200);
    expectNear((await playerState(page)).t, paused.t, 1e-6);
    await pressKey(page, COMMA);
    // A step back goes from the frame the paused head is on, to the frame before it. A head on the first frame has none
    // before it: Previous is disabled and the head stays where it is.
    const drawn = Math.floor(paused.t);
    const back = await playerState(page);
    // The message names the states the step started from: this check failed once (2026-12-07) and did not repeat in 120 runs.
    expect(
      Math.abs(back.t - (drawn === 0 ? paused.t : drawn - 1)),
      `step back from paused t=${paused.t} gave t=${back.t} (playing ${back.playing})`,
    ).toBeLessThanOrEqual(1e-6);
  });

  // @timing: the holds are measured in milliseconds (a step button repeats while it is held for a set time).
  test("the step buttons step, repeat when held, and stop at the ends", { tag: "@timing" }, async ({ open }) => {
    const page = await open(DESKTOP);
    await setTrajectory(page, { loaded: FRAMES, head: 0, paused: true });
    await expect(page.locator(STEP_BACK), "Previous is disabled at the first frame").toBeDisabled();
    await press(page, STEP_FORWARD);
    expectNear((await playerState(page)).t, 1, 1e-6);
    await press(page, STEP_BACK);
    expectNear((await playerState(page)).t, 0, 1e-6);
    await holdPress(page, STEP_FORWARD, 1000);
    expectNear((await playerState(page)).t, 4, 1e-6);
    await expect(page.locator(STEP_FORWARD), "Next is disabled at the last frame").toBeDisabled();
    await holdPress(page, STEP_BACK, 1000);
    expectNear((await playerState(page)).t, 0, 1e-6);
    // Only three frames have arrived: Next stops at the last one that has.
    await page.evaluate(() => {
      const playback = (window as TestWindow).__gemmyPlayback;
      playback?.frames.setLoaded(3);
      playback?.seek(1);
    });
    await press(page, STEP_FORWARD);
    expectNear((await playerState(page)).t, 2, 1e-6);
    await expect(page.locator(STEP_FORWARD), "Next is disabled at the last frame that has arrived").toBeDisabled();
  });

  test("a held space toggles once, and its repeats are consumed", async ({ open }) => {
    const page = await open(DESKTOP);
    await setTrajectory(page, { loaded: FRAMES, paused: true });
    await pressKey(page, SPACE);
    expect((await playerState(page)).playing).toBe(true);
    // The hold is one press and three repeats. The press pauses the head; the repeats do nothing.
    await holdKey(page, SPACE);
    expect((await playerState(page)).playing).toBe(false);
  });

  test("a press beside the play head grabs the thumb and does not jump", async ({ open }) => {
    const page = await open(DESKTOP);
    await setTrajectory(page, { loaded: FRAMES, paused: true });
    const before = await playerState(page);
    // The grab area is wider than the 3 px line: a press 6 px to its side is on the thumb, so the head does not move.
    const grab = await centerOf(page, THUMB);
    await page.mouse.move(grab.x + 6, grab.y);
    await page.mouse.down();
    await page.mouse.up();
    expectNear((await playerState(page)).t, before.t, 0.02);
  });

  test("a press above the track and a drag land on whole frames", async ({ open }) => {
    const page = await open(DESKTOP);
    await setTrajectory(page, { loaded: FRAMES, head: 0, paused: true });
    // The slider's area includes the bar row 12 px above the track's center line.
    const track = await page.locator("#player-bar [data-slot=slider-track]").boundingBox();
    if (track === null) throw new Error("no slider track");
    const y = track.y + track.height / 2 - 12;
    await page.mouse.move(track.x + track.width * 0.9, y);
    await page.mouse.down();
    expect((await playerState(page)).t).toBe(4);
    // The pointer goes from frame time 3.6 to 2.36, using the unrounded press position.
    await page.mouse.move(track.x + track.width * 0.59, y);
    expect((await playerState(page)).t).toBe(2);
    await expect(page.locator(THUMB)).toHaveAttribute("aria-valuenow", "2");
    await page.mouse.up();
    expect((await playerState(page)).t).toBe(2);
  });

  test("the slider keys step from the focused thumb", async ({ open }) => {
    const page = await open(DESKTOP);
    await setTrajectory(page, { loaded: FRAMES, paused: true });
    await page.locator(THUMB).focus();
    expectNear((await playerState(page)).t, HEAD, 1e-6);
    // The keys are pressed on the thumb itself, so the focus stays there (pressKey would move it to the page).
    await page.keyboard.press(RIGHT);
    expectNear((await playerState(page)).t, 2, 1e-6);
    await page.keyboard.press("ArrowDown");
    expectNear((await playerState(page)).t, 1, 1e-6);
    await page.keyboard.press("PageUp");
    expectNear((await playerState(page)).t, 4, 1e-6);
    await page.keyboard.press("PageDown");
    expectNear((await playerState(page)).t, 0, 1e-6);
    await page.keyboard.press(RIGHT);
    await page.keyboard.press(RIGHT);
    await page.keyboard.press("Home");
    expectNear((await playerState(page)).t, 0, 1e-6);
  });

  test("the slider keys land on whole frames within a fractional streaming limit", async ({ open }) => {
    const page = await open(DESKTOP);
    await setTrajectory(page, { total: 50, loaded: 0, head: 0, paused: true });
    await page
      .evaluate(() => {
        const playback = (window as TestWindow).__gemmyPlayback!;
        let time = 0;
        performance.now = () => time;
        playback.frames.setReading(true);
        for (let loaded = 1; loaded <= 10; loaded++, time += 100) playback.frames.setLoaded(loaded);
        time = 960;
        playback.seek(0);
        return playback.limit.peek();
      })
      .then((limit) => expect(limit).toBeCloseTo(8.6, 6));

    const thumb = page.locator(THUMB);
    await thumb.focus();
    for (const [key, frame] of [
      ["End", 8],
      ["ArrowRight", 8],
      ["ArrowLeft", 7],
      ["PageUp", 8],
      ["PageDown", 0],
      ["ArrowUp", 1],
      ["Home", 0],
    ] as const) {
      await thumb.press(key);
      expect((await playerState(page)).t).toBe(frame);
      await expect(thumb).toHaveAttribute("aria-valuenow", String(frame));
    }
  });

  test("scrubbing pauses a playing head, and release resumes it", async ({ open }) => {
    const page = await open(DESKTOP);
    await setTrajectory(page, { loaded: FRAMES });
    await page.evaluate(() => (window as TestWindow).__gemmyPlayback?.play());
    const track = await centerOf(page, SLIDER);
    await page.mouse.move(track.x, track.y);
    await page.mouse.down();
    expect((await playerState(page)).playing, "the pointer down did not pause").toBe(false);
    await page.mouse.up();
    await expect
      .poll(async () => (await playerState(page)).playing, { message: "the release did not resume" })
      .toBe(true);
  });

  test("a click on the thumb that moves nothing resumes a playing head", async ({ open }) => {
    const page = await open(DESKTOP);
    await setTrajectory(page, { loaded: FRAMES, paused: true });
    // Stop the clock so the head stays under the pointer until the click.
    await page.evaluate(() => {
      const playback = (window as TestWindow).__gemmyPlayback;
      if (playback) playback.advance = () => {};
    });
    await page.evaluate(() => (window as TestWindow).__gemmyPlayback?.play());
    const onHead = await centerOf(page, THUMB);
    await clickPoint(page, onHead.x, onHead.y);
    expect((await playerState(page)).playing, "a click that did not move the value left the head paused").toBe(true);
    expect((await playerState(page)).t).toBe(HEAD);
  });

  test("a touch tap on the phone opens the speed menu", async ({ open }) => {
    const page = await open(PHONE_TOUCH);
    await setTrajectory(page);
    const { x, y } = await centerOf(page, SPEED);
    await page.touchscreen.tap(x, y);
    await expect.poll(async () => (await popups(page)).speed, { message: "the speed menu did not open" }).toBe(true);
    expect(await popups(page)).toEqual({ speed: true, exportMenu: false });
  });

  test("the speed menu and the export menu shut each other, both ways", async ({ open }) => {
    const page = await open(DESKTOP);
    await setTrajectory(page, { loaded: FRAMES, paused: true });
    await press(page, SPEED);
    await expect.poll(async () => (await popups(page)).speed).toBe(true);
    expect(await popups(page), "the speed menu alone").toEqual({ speed: true, exportMenu: false });
    await press(page, "#export-button");
    await expect.poll(async () => (await popups(page)).exportMenu).toBe(true);
    expect(await popups(page), "the export menu opened").toEqual({ speed: false, exportMenu: true });
    await pressKey(page, ESCAPE);
    // A closing menu holds the pointer until its exit animation ends, and an idle page does not run it: finish it here.
    await finishSlides(page);
    await expect.poll(async () => (await popups(page)).exportMenu).toBe(false);
    await press(page, "#export-button");
    await expect.poll(async () => (await popups(page)).exportMenu).toBe(true);
    await press(page, SPEED);
    await expect.poll(async () => (await popups(page)).speed).toBe(true);
    expect(await popups(page), "the speed menu opened after the export menu").toEqual({
      speed: true,
      exportMenu: false,
    });
    await pressKey(page, ESCAPE);
    await finishSlides(page);
    await expect.poll(async () => (await popups(page)).speed).toBe(false);
  });

  test("the bar reads play, separator, speed, slider, then the stepper", async ({ open }) => {
    // Play leads (the main action), the island's divider (the same one the lens row uses) sets it apart from the settings and
    // the run, speed sits beside the divider, the slider takes the room, and the stepper (a frame back, the frame number, a
    // frame forward) is on the right. The step boxes are 24 px on a fine pointer, close to the readout. The divider is
    // centered on the bar's line and clears both neighbors, so nothing overlaps on a 360 px bar or a 375 px phone.
    const measured = await measureRuns(open, ALL_RUNS, ["light"]);
    const failures = Object.entries(measured).flatMap(([where, m]) => orderFailures(where, m));
    expect(failures).toEqual([]);
  });

  test("the paused readout shows the exact padded frame", async ({ open }) => {
    const page = await open(DESKTOP);
    // Paused at 122.5 of 1234 frames: frame 123, zero-padded to the run's digits, at once (no throttle when paused).
    await setTrajectory(page, { total: 1234, loaded: 1234, head: 122.5, paused: true });
    await expect(page.locator(READOUT)).toHaveText("0123 / 1234");
  });
});
