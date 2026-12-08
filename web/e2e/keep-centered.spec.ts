// Keep centered, the page's wiring (docs/ui.md, "Motion"). The rule (the centered frames, the shift each frame carries,
// the box's bounds) is in web/test/trajectory/keep-centered.test.ts. This one browser test keeps the wiring: a three-atom molecule (no
// periodic axis) dropped on the hosted viewer, its config unset, drifts across the box's x = 1 face over eight frames, and
// every drawn point of every frame stays inside the box. Ported from tests/test_browser_keep_centered.py and
// tests/browser/keepcentered.mjs (deleted, git history). Each test opens a fresh page and drops its own files. The last
// frame's screenshot is attached to the test report (it was saved to a folder by env).
import { expect, type Page } from "@playwright/test";
import { dropFiles } from "./support/drop";
import { settle } from "./support/gl-counters";
import { openDropPage } from "./support/open";
import { test } from "./support/test";
import { type TestWindow } from "./support/viewer-hooks";

const FRAMES = 8;
const EDGE = 10.0;
const CUBE = [
  [EDGE, 0.0, 0.0],
  [0.0, EDGE, 0.0],
  [0.0, 0.0, EDGE],
];
const WAIT = { timeout: 60_000 };

// One extended XYZ frame whose atoms are given in fractional coordinates; the file holds them as Cartesian (angstroms). The
// same text tests/trajectory_text.py writes (its numbers at twelve decimals).
function extxyzFractional(lattice: number[][], pbc: boolean[], atoms: [string, number[]][]): string {
  const cell = lattice
    .flat()
    .map((x) => x.toFixed(12))
    .join(" ");
  const flags = pbc.map((periodic) => (periodic ? "T" : "F")).join(" ");
  const rows = atoms.map(([element, fractional]) => {
    const [x, y, z] = [0, 1, 2].map((axis) =>
      [0, 1, 2].reduce((sum, row) => sum + fractional[row] * lattice[row][axis], 0),
    );
    return `${element} ${x.toFixed(12)} ${y.toFixed(12)} ${z.toFixed(12)}`;
  });
  const header = `Lattice="${cell}" Properties=species:S:1:pos:R:3 pbc="${flags}"`;
  return `${[String(atoms.length), header, ...rows].join("\n")}\n`;
}

// Three carbons 1.2 angstroms apart along a, moving +0.15 of the cell a frame from 0.5: by the last frame they are past x = 1.
const DRIFT = Array.from({ length: FRAMES }, (_, k) =>
  extxyzFractional(
    CUBE,
    [false, false, false],
    [0, 1, 2].map((n): [string, number[]] => ["C", [0.5 + 0.15 * k + 0.12 * n, 0.5, 0.5]]),
  ),
).join("");

// Waits for the named file to be the page's file and to be loaded and baked over every frame.
async function loaded(page: Page, name: string): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(
          ([name, frames]) =>
            document.title === `gemmy: ${name}` &&
            (window as TestWindow).__gemmyPlaybackState?.().loadedFrames === frames &&
            Boolean((window as TestWindow).__gemmyMotion?.runSettled()),
          [name, FRAMES] as const,
        ),
      WAIT,
    )
    .toBe(true);
}

// Every drawn point on every frame: how many points there are, and the least and largest coordinate seen on any axis.
async function walk(page: Page): Promise<{ points: number; low: number; high: number }> {
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  let points = 0;
  for (let frame = 0; frame < FRAMES; frame++) {
    await page.evaluate((frame) => (window as TestWindow).__gemmyPlayback?.seek(frame), frame);
    await settle(page);
    const drawn = await page.evaluate(() => {
      const out: number[][] = [];
      for (let k = 0; ; k++) {
        const position = (window as TestWindow).__gemmyMotion?.positionOf(k) ?? null;
        if (position === null) break;
        out.push(position);
      }
      return out;
    });
    points = drawn.length;
    for (const point of drawn) for (const x of point) [low, high] = [Math.min(low, x), Math.max(high, x)];
  }
  return { points, low, high };
}

test("a molecule is kept centered by default, so no atom leaves the box", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openDropPage(page);
  await dropFiles(page, [{ kind: "text", name: "drift.xyz", text: DRIFT }]);
  await loaded(page, "drift.xyz");
  const seen = await walk(page);
  await testInfo.attach("centered-last-frame", { body: await page.screenshot(), contentType: "image/png" });
  expect(seen.points).toBe(3);
  expect(seen.low).toBeGreaterThanOrEqual(0);
  expect(seen.high).toBeLessThanOrEqual(EDGE + 1e-3);
  expect(errors).toEqual([]);
});
