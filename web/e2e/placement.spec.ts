// The GPU placement against the CPU reference (phase-4 contract R49.5): the stage draws the sample with the shader's placement, then the
// same sample placed on the CPU by the sampler's math (view/scene/cpu-reference.ts), both rendered in one task through the test hook
// (window.__gemmyCompareWithCpu, app/shell/test-hooks.ts), and the two pictures are compared within one pixel (view/scene/pixel-diff.ts).
// Three fixtures, each of a small SrTiO3 supercell with Ti-O bonds and TiO6 octahedra (so the instances, the bonds' pieces and the
// solids' triangles, edges and outlines are all in the picture):
//   static:        one frame of the structure, opened alone;
//   paused:        the trajectory paused on a frame;
//   interpolating: the trajectory playing, compared on a frame that lies between two (a share strictly between 0 and 1).
// Desktop only (1280 x 800, light); the specs run on the desktop machine (scripts/remote-check.sh), not on the Mac.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { pageUrl } from "./run-state";
import { FRAMES, srtio3Extxyz } from "./support/srtio3";
import { test as base } from "./support/test";
import { type TestWindow } from "./support/viewer-hooks";

const TRAJECTORY = "placed.xyz";
const STATIC = "static.xyz";
const SEED = 3;
const CELLS = 2;
const ATOMS_PER_CELL = 5;
const HEADER_LINES = 2;
// The share of the covered pixels that may differ by more than a pixel's rounding between the two placements.
const MAX_DIFFERING_SHARE = 0.002;
// The shares the interpolating fixture compares at: strictly between two frames.
const BETWEEN = { least: 0.15, most: 0.85 };
const PAUSED_FRAME = 4;
const LIMIT_MS = 60_000;

const CONFIG_TEXT = `[elements.Sr]
radius = 0.9
color = [0.3, 0.7, 0.3, 1.0]
material = "matte"
[elements.Ti]
radius = 0.6
color = [0.6, 0.6, 0.8, 1.0]
material = "matte"
[elements.O]
radius = 0.5
color = [0.9, 0.05, 0.05, 1.0]
material = "matte"
[materials.covalent]
type = "principled"
base_color = [0.85, 0.85, 0.85, 1.0]
roughness = 0.4
[[bonds]]
a = "Ti"
b = "O"
min = 1.5
max = 2.3
radius = 0.08
material = "covalent"
[[polyhedra]]
name = "TiO6"
center = "Ti"
ligands = ["O"]
min = 1.5
max = 2.3
`;

function urlOf(name: string): string {
  return new URL(`placement/${name}`, pageUrl("site-drop")).href;
}

// The files each worker serves: the trajectory, and its first frame alone.
function writeFiles(testInfo: TestInfo): Record<string, string> {
  const folder = path.join(testInfo.project.outputDir, "placement");
  mkdirSync(folder, { recursive: true });
  const text = srtio3Extxyz(SEED, CELLS);
  const frameLines = ATOMS_PER_CELL * CELLS ** 3 + HEADER_LINES;
  const files = {
    [TRAJECTORY]: text,
    [STATIC]: text.split("\n").slice(0, frameLines).join("\n").concat("\n"),
  };
  const written: Record<string, string> = {};
  for (const [name, content] of Object.entries(files)) {
    written[name] = path.join(folder, `worker-${testInfo.parallelIndex}-${name}`);
    writeFileSync(written[name], content, "utf8");
  }
  return written;
}

const test = base.extend<{ page: Page }>({
  page: async ({ page }, use, testInfo) => {
    const files = writeFiles(testInfo);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => {
      (window as TestWindow).__gemmyTest = true;
    });
    for (const [name, file] of Object.entries(files)) {
      await page.route(urlOf(name), (route) => route.fulfill({ path: file, contentType: "text/plain" }));
    }
    await page.goto(pageUrl("site-drop"));
    await expect(page.locator("html")).toHaveAttribute("data-mode", "wide");
    await expect(page.locator("body")).not.toHaveClass(/booting/);
    await use(page);
    expect(errors, "page errors").toEqual([]);
  },
});
test.use({ viewport: { width: 1280, height: 800 }, colorScheme: "light" });

// Drops a structure file and the config on the window, as the browser does.
async function drop(page: Page, file: string): Promise<void> {
  await page.evaluate(
    async ({ url, name, config, configName }) => {
      const transfer = new DataTransfer();
      const bytes = await (await fetch(url)).arrayBuffer();
      transfer.items.add(new File([bytes], name, { type: "application/octet-stream" }));
      transfer.items.add(new File([config], configName, { type: "text/plain" }));
      window.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
    },
    { url: urlOf(file), name: file, config: CONFIG_TEXT, configName: file.replace(/\.xyz$/, ".toml") },
  );
}

type Comparison = Awaited<ReturnType<typeof compare>>;

// One comparison of the frame on the canvas, or null before a frame is drawn.
function compare(page: Page) {
  return page.evaluate(() => {
    const hook = (window as TestWindow).__gemmyCompareWithCpu;
    if (hook === undefined) throw new Error("the CPU reference hook is not on the page");
    return hook();
  });
}

// The first comparison of a frame the page has drawn that `wanted` accepts: each comparison is one task of the page, so the sample
// it compares is whole.
async function compareWhen(page: Page, wanted: (sample: Comparison["sample"]) => boolean): Promise<Comparison> {
  let found: Comparison | undefined;
  await expect
    .poll(
      async () => {
        const result = await compare(page).catch(() => undefined);
        found = result !== undefined && wanted(result.sample) ? result : undefined;
        return found !== undefined;
      },
      { timeout: LIMIT_MS },
    )
    .toBe(true);
  return found as Comparison;
}

function expectSamePicture(result: Comparison): void {
  test.info().annotations.push({
    type: "placement",
    description: `${result.differing} of ${result.covered} covered pixels differ, at k ${result.sample.k} share ${result.sample.alphaEff}`,
  });
  expect(result.covered, "the stage draws the structure").toBeGreaterThan(0);
  expect(result.differing / result.covered).toBeLessThanOrEqual(MAX_DIFFERING_SHARE);
}

test("a static structure is placed as the CPU places it", async ({ page }) => {
  await drop(page, STATIC);
  expectSamePicture(await compareWhen(page, () => true));
});

test("a paused trajectory is placed as the CPU places it", async ({ page }) => {
  await drop(page, TRAJECTORY);
  await expect
    .poll(() => page.evaluate(() => (window as TestWindow).__gemmyPlaybackState?.().loadedFrames), {
      timeout: LIMIT_MS,
    })
    .toBe(FRAMES);
  await page.evaluate((k) => (window as TestWindow).__gemmyPlayback?.seek(k), PAUSED_FRAME);
  expectSamePicture(await compareWhen(page, (sample) => sample.k === PAUSED_FRAME && sample.alphaEff === 0));
});

test("a trajectory between two frames is placed as the CPU places it", async ({ page }) => {
  await drop(page, TRAJECTORY);
  await expect
    .poll(() => page.evaluate(() => (window as TestWindow).__gemmyPlaybackState?.().loadedFrames), {
      timeout: LIMIT_MS,
    })
    .toBe(FRAMES);
  await page.keyboard.press("Space"); // plays: the head moves through the frames, each draw at a share
  expectSamePicture(
    await compareWhen(page, (sample) => sample.alphaEff >= BETWEEN.least && sample.alphaEff <= BETWEEN.most),
  );
});
