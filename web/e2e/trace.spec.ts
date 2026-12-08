// The SVG export's dashes on a motion frame (web/src/view/trace/traced.ts, motion-frame.ts; audit 3 item 4). A dashed Si-O bond is
// 6 angstroms long on frame 1, 12 on frame 2, and 20 on frame 3 (past its break length, so hidden). The canvas decides its
// dashes at rest, so frames 1 and 2 show the same count; the SVG export must show the canvas's count on each frame, and none
// on frame 3. Ported from tests/test_browser_trace.py and tests/browser/trace.mjs (deleted, git history). Each test opens a
// fresh page on the hosted viewer, drops the walk with its config, and steps the player with the period key.
import { expect, type Page } from "@playwright/test";
import { pageUrl } from "./run-state";
import { COUNTERS, settle } from "./support/gl-counters";
import { playerState } from "./support/player";
import { test } from "./support/test";
import { type TestWindow } from "./support/viewer-hooks";

const CELL = 40.0;
const SI_X = 5.0;
const O_FRAME_ONE = 11.0; // 6 A from the Si
const O_FRAME_TWO = 17.0; // 12 A from the Si
const O_FRAME_THREE = 25.0; // 20 A from the Si: past the bond's break length (15 A and its hysteresis), so it is hidden
const LATTICE = `${CELL} 0 0 0 ${CELL} 0 0 0 ${CELL}`;
const WAIT = { timeout: 60_000 };

// A rule that holds the bond at both lengths (the break is past 15 A) and is drawn dashed.
const TRACE_CONFIG =
  '[[bonds]]\na = "Si"\nb = "O"\nmin = 1.0\nmax = 15.0\nradius = 0.1\nmaterial = "covalent"\nstyle = "dashed"\n';

// One extended XYZ frame; the positions are Cartesian (angstroms). The same text tests/trajectory_text.py writes.
function extxyzCartesian(rows: [string, number, number, number][]): string {
  const body = rows.map(([element, x, y, z]) => `${element} ${x} ${y} ${z}`).join("\n");
  return `${rows.length}\nLattice="${LATTICE}" Properties=species:S:1:pos:R:3 pbc="T T T"\n${body}\n`;
}

// Three frames of one Si and one O on the x axis: the O is 6 A away, then 12 A, then 20 A.
const TRACE_WALK = [O_FRAME_ONE, O_FRAME_TWO, O_FRAME_THREE]
  .map((x) =>
    extxyzCartesian([
      ["Si", SI_X, 20.0, 20.0],
      ["O", x, 20.0, 20.0],
    ]),
  )
  .join("");

// The page's dashes: the canvas's dashed pieces and the SVG export's dashed objects, on the frame shown now.
type Pieces = { canvas: number; svg: number };

// Opens the hosted viewer's start page, drops the walk and its config, and waits for frame 1 of 3 to show, paused.
async function openWalk(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as TestWindow).__gemmyTest = true;
  });
  await page.addInitScript(COUNTERS);
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(pageUrl("site-drop"));
  await expect(page.locator("html")).toHaveAttribute("data-mode", "wide");
  await expect(page.locator("body")).not.toHaveClass(/booting/);
  await page.evaluate(
    ({ walk, config }) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([walk], "trace.xyz", { type: "text/plain" }));
      transfer.items.add(new File([config], "trace.toml", { type: "text/plain" }));
      window.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
    },
    { walk: TRACE_WALK, config: TRACE_CONFIG },
  );
  await expect.poll(() => playerState(page), WAIT).toEqual({ loaded: 3, motion: "paused", readout: "1 / 3" });
  await settle(page);
}

// Steps the player one frame forward with the period key, and waits for the readout to say `readout`, then settles.
async function stepTo(page: Page, readout: string): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press(".");
  await expect.poll(async () => (await playerState(page)).readout, WAIT).toBe(readout);
  await settle(page);
}

function piecesNow(page: Page): Promise<Pieces> {
  return page.evaluate(() => (window as TestWindow).__gemmyTrace?.dashedPieces() ?? { canvas: 0, svg: 0 });
}

test("the player is on frame one, and the bond has dashes on the canvas", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openWalk(page);
  expect((await playerState(page)).readout).toBe("1 / 3");
  expect((await piecesNow(page)).canvas).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test("a hidden bond has no dashes on the canvas or in the SVG", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openWalk(page);
  await stepTo(page, "2 / 3");
  await stepTo(page, "3 / 3");
  expect(await piecesNow(page)).toEqual({ canvas: 0, svg: 0 });
  expect(errors).toEqual([]);
});
