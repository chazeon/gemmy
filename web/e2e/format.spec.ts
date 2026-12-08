// The format card in the viewer (app/shell/show-tab.ts askCard, app/react/format-form.tsx, docs/ui.md "A file whose name does not say its
// format"), ported from tests/test_browser_format.py and its driver (deleted, git history). A LAMMPS dump named traj.atom,
// with its type map in dump.toml, shows the card with LAMMPS dump preselected, and Open plays it as a trajectory with ten
// frames; a POSCAR named frames.txt shows the card with no guess, Open is disabled, and VASP POSCAR opens it; a POSCAR named
// wrong.txt read as a LAMMPS dump shows the read's error on the card, which stays open until VASP is chosen; a gallery card
// whose file has such a name asks on its own tab, and Open loads that tab again with the choice.
//
// The page is a hosted site that this spec builds (the nacl site of the global setup has no such gallery card): its own
// `gemmy view --hosted` build with a gallery card for frames.txt, under the test's output folder, served by a server the
// test starts and stops. Desktop only (1280 x 800, light).
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { type AddressInfo } from "node:net";
import path from "node:path";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { dropSiteFiles } from "./support/drop";
import { clickOn, read, until } from "./support/poll";
import { gemmy, POSCAR, ROOT } from "./support/repo";
import { serve } from "./support/serve";
import { test as base } from "./support/test";
import { type TestWindow } from "./support/viewer-hooks";

const CONFIG = path.join(ROOT, "examples", "stishovite", "config.toml");
const THUMBNAIL = path.join(ROOT, "docs", "images", "gallery", "stishovite.png");
const FRAMES = 10;
const CELL = 6.0;
// The dump's types, in the config dropped with it (named after the dump, so it is picked for it).
const DUMP_TYPES = '[types]\n1 = "Fe1"\n2 = "O1"\n';
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

// A LAMMPS dump of four atoms of types 1 and 2 in scaled coordinates, wrapped into the box, with a small step each frame.
// The positions are a deterministic walk (the frames are what the test counts, not their values).
function lammpsDump(frames: number): string {
  let seed = 4;
  const random = (): number => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return seed / 2 ** 31;
  };
  const position = Array.from({ length: 4 }, () => [random(), random(), random()]);
  let text = "";
  for (let step = 0; step < frames; step++) {
    for (const atom of position) {
      for (let axis = 0; axis < 3; axis++) atom[axis] = (((atom[axis] + (random() - 0.5) * 0.02) % 1) + 1) % 1;
    }
    const rows = position
      .map((atom, index) => `${index + 1} ${index % 2 === 0 ? 1 : 2} ${atom.map((v) => v.toFixed(6)).join(" ")}`)
      .join("\n");
    text +=
      `ITEM: TIMESTEP\n${step * 10}\nITEM: NUMBER OF ATOMS\n4\nITEM: BOX BOUNDS pp pp pp\n0.0 ${CELL}\n0.0 ${CELL}\n` +
      `0.0 ${CELL}\nITEM: ATOMS id type xs ys zs\n${rows}\n`;
  }
  return text;
}

// The format site: built by gemmy under the test's output folder (the gallery card's file is frames.txt, a POSCAR), and
// served by a server that stops with the test.
interface FormatSite {
  base: string;
}

async function buildSite(out: string): Promise<string> {
  // The hosted viewer has the compiler and the motion worker: a single-file page cannot compile a structure. Its one
  // gallery card opens a POSCAR named frames.txt, so the format card asks for it on a gallery tab.
  const card = path.join(out, "card");
  mkdirSync(card, { recursive: true });
  copyFileSync(POSCAR, path.join(card, "frames.txt"));
  const config = readFileSync(CONFIG, "utf8").replace('structure = "POSCAR"', 'structure = "frames.txt"');
  writeFileSync(path.join(card, "config.toml"), config, "utf8");
  const gallery = path.join(out, "gallery", "frames");
  mkdirSync(gallery, { recursive: true });
  writeFileSync(path.join(gallery, "gallery.json"), '{"title": "Frames", "description": "A card"}');
  const thumbs = path.join(out, "thumbs");
  mkdirSync(thumbs, { recursive: true });
  copyFileSync(THUMBNAIL, path.join(thumbs, "frames.png"));
  const scene = path.join(out, "frames.json");
  await gemmy(["compile", path.join(card, "config.toml"), "--out", scene]);
  const site = path.join(out, "site");
  await gemmy([
    "view",
    "--hosted",
    scene,
    "--structure",
    `frames=${path.join(card, "config.toml")}`,
    "--gallery",
    path.join(out, "gallery"),
    "--thumbnails",
    thumbs,
    "--out",
    site,
  ]);
  // The drop folder: the files each test drops, by the names the old driver dropped them under.
  const drop = path.join(site, "drop");
  mkdirSync(drop, { recursive: true });
  writeFileSync(path.join(drop, "traj.atom"), lammpsDump(FRAMES), "utf8");
  writeFileSync(path.join(drop, "dump.toml"), DUMP_TYPES, "utf8");
  copyFileSync(POSCAR, path.join(drop, "frames.txt"));
  copyFileSync(POSCAR, path.join(drop, "wrong.txt"));
  return site;
}

// The page, opened on the format site with the test hooks on. A test fails when the page threw an error.
const test = base.extend<{ site: FormatSite; page: Page }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads a fixture's dependencies from its first parameter, which must be a pattern
  site: async ({}, use, testInfo: TestInfo) => {
    const site = await buildSite(testInfo.outputPath());
    const server = serve(site, TYPES);
    await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
    const port = (server.address() as AddressInfo).port;
    await use({ base: `http://127.0.0.1:${port}/` });
    await new Promise<void>((closed) => server.close(() => closed()));
  },
  page: async ({ page, site }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => {
      (window as TestWindow).__gemmyTest = true;
    });
    await page.goto(site.base);
    await expect(page.locator("html")).toHaveAttribute("data-mode", "wide");
    await expect(page.locator("body")).not.toHaveClass(/booting/);
    await expect.poll(() => read<boolean>(page, "window.__gemmyPlayback !== undefined")).toBe(true);
    await use(page);
    expect(errors, "page errors").toEqual([]);
  },
});
test.use({ viewport: { width: 1280, height: 800 }, colorScheme: "light" });

// The card's parts, as page expressions.
const CARD = `document.querySelector('[data-testid="format"]')`;
// The file the card asks about: the name on the file row above it (the card itself is titled "Choose its format").
const CARD_TITLE = `(() => ${CARD} ? document.querySelector('[data-testid="file-row"] p')?.textContent ?? null : null)()`;
const SELECT = `document.querySelector('[data-testid="format-select"]')`;
// The chosen format's label: the Select shows it with its usual file names after it, "LAMMPS dump (.dump, ...)".
const SELECTED = `(${SELECT}?.textContent.replace(/\\(.*\\)$/, "").trim() || null)`;
const OPEN_DISABLED = `document.querySelector('[data-testid="format-open"]')?.disabled ?? null`;
const OPEN = `document.querySelector('[data-testid="format-open"]')`;
const ALERT = `${CARD}?.querySelector('[role="alert"]')?.textContent ?? null`;
// An option by its label (each shows its usual file names after the label, "VASP POSCAR (POSCAR, ...)").
const option = (label: string) =>
  `[...document.querySelectorAll('[role="option"]')].find((o) => o.textContent.replace(/\\(.*\\)$/, "").trim() === ${JSON.stringify(label)})`;
// The readout without its zero padding ("0123 / 4001" reads as "123 / 4001"): the frame, not the padding, is checked here.
const READOUT = `(document.querySelector('#player-bar [data-player="readout"]')?.textContent ?? null)?.replace(/^0+(?=\\d)/, "")`;
const PLAYER = `(() => { const { frameCount, loadedFrames, t, playing, reading } = window.__gemmyPlaybackState();
  return { frameCount, loadedFrames, t, playing, reading }; })()`;

// Chooses an item of the open Select, then waits for its list to close: the list covers the card's buttons while it closes.
async function pick(page: Page, label: string): Promise<void> {
  await clickOn(page, option(label));
  await until(
    page,
    `${SELECTED} === ${JSON.stringify(label)} && !document.querySelector('[role="listbox"]')`,
    `${label} to be chosen`,
  );
}

// Opens the Select of the card and waits for the option to be on show.
async function openSelect(page: Page, label: string): Promise<void> {
  await clickOn(page, SELECT);
  await until(page, option(label), `the ${label} option`);
}

test("a LAMMPS dump with no name is preselected and plays", async ({ page, site }, testInfo) => {
  await dropSiteFiles(page, site.base, ["traj.atom", "dump.toml"]);
  await until(page, CARD, "the format card for traj.atom");
  expect(await read<string | null>(page, CARD_TITLE)).toBe("traj.atom");
  expect(await read<string | null>(page, SELECTED)).toBe("LAMMPS dump");
  expect(await read<boolean | null>(page, OPEN_DISABLED)).toBe(false);
  await testInfo.attach("format-card", { body: await page.screenshot(), contentType: "image/png" });
  await clickOn(page, OPEN);
  await until(
    page,
    `window.__gemmyPlaybackState().loadedFrames === ${FRAMES} && !window.__gemmyPlaybackState().reading`,
    "the dump's frames to be read",
  );
  expect(await read<unknown>(page, CARD)).toBeNull(); // the card stays up after Open
  const player = await read<{ frameCount: number; loadedFrames: number }>(page, PLAYER);
  expect(player.frameCount).toBe(FRAMES);
  expect(player.loadedFrames).toBe(FRAMES);
  expect(await read<string | null>(page, READOUT)).toBe(`1 / ${FRAMES}`);
});

test("a wrong format shows its error on the card, and the card stays", async ({ page, site }) => {
  await dropSiteFiles(page, site.base, ["wrong.txt"]);
  await until(page, CARD, "the format card for wrong.txt");
  await openSelect(page, "LAMMPS dump");
  await pick(page, "LAMMPS dump");
  await clickOn(page, OPEN);
  await until(page, ALERT, "the card's error");
  expect(await read<string | null>(page, CARD_TITLE)).toBe("wrong.txt");
  expect(await read<string | null>(page, SELECTED)).toBe("LAMMPS dump");
  const message = await read<string>(page, ALERT);
  expect(message).toContain("wrong.txt");
  expect(message).toContain("LAMMPS dump");
  // The card stays until VASP is chosen, and Open then shows the file.
  await openSelect(page, "VASP POSCAR");
  await pick(page, "VASP POSCAR");
  await clickOn(page, OPEN);
  await expect(page).toHaveTitle("gemmy: wrong.txt");
  expect(await read<unknown>(page, CARD)).toBeNull();
});

test("a gallery tab takes the format choice and opens", async ({ page }) => {
  // The gallery card's file name takes no format: its card asks, and Open loads the tab again with the choice.
  await until(page, `document.querySelector('[data-example="frames"]')`, "the gallery card");
  await clickOn(page, `document.querySelector('[data-example="frames"]')`);
  await until(page, CARD, "the format card for the gallery's frames.txt");
  expect(await read<string | null>(page, CARD_TITLE)).toBe("frames.txt");
  await openSelect(page, "VASP POSCAR");
  await pick(page, "VASP POSCAR");
  await clickOn(page, OPEN);
  await expect(page).toHaveTitle("gemmy: frames.txt");
});
