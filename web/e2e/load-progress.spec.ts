// The load progress (docs/ui.md "Load progress") on the hosted site. A gallery example's files come from its own folder,
// so the test holds them with a route until it releases them: while held, the card shows the stage the load is in as a
// spinner (aria-busy, the stage's name, and no progress bar, since a fetched file has no byte count); once released the
// example draws, and the indicator goes. Waits are the locators' and expect's own (no sleeps). The address is the setup's
// (run-state.ts).
import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";
import { dropPath, pageUrl } from "./run-state";
import { dropFiles, textFromDisk } from "./support/drop";
import { test } from "./support/test";

// The page's test hook (app/shell/test-hooks.ts): set before the page loads so the hooks are exposed.
interface TestPage {
  __gemmyTest?: boolean;
  __gemmyAtomPositions?: () => number[][];
  __gemmyFileRead?: { hold: (at: number) => void; release: () => void };
  motionStarts?: string[];
}

test("starts and reuses both motion workers from page load", async ({ page }) => {
  const realms = new Map<string, number>();
  page.on("console", (message) => {
    const prefix = "GEMMY_READ_START ";
    if (!message.text().startsWith(prefix)) return;
    const { phase, timeOrigin } = JSON.parse(message.text().slice(prefix.length));
    if (!realms.has(phase)) realms.set(phase, timeOrigin);
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "hardwareConcurrency", { get: () => 10 });
    const starts: string[] = [];
    (window as unknown as TestPage).motionStarts = starts;
    const NativeWorker = Worker;
    window.Worker = class extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        starts.push(options?.name ?? "");
      }
    };
  });
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/motion(?:\.[\w-]+)?\.js$/, async (route) => {
    await released;
    await route.continue();
  });
  const starts = () => page.evaluate(() => (window as unknown as TestPage).motionStarts);
  try {
    await page.goto(pageUrl("site-drop"), { waitUntil: "domcontentloaded" });
    await expect.poll(starts).toEqual(["", "gemmy-warm-parse"]);
  } finally {
    release();
  }
  await dropFiles(page, [
    { kind: "text", name: "warm.xyz", text: "2\nframe 1\nH 0 0 0\nO 1 0 0\n2\nframe 2\nH 0 0 0\nO 1.1 0 0\n" },
  ]);
  await expect(page.locator("html")).toHaveAttribute("data-motion", "paused");
  await expect(page.locator('#player-bar [data-player="play"]')).toBeEnabled();
  expect(await starts()).toEqual(["", "gemmy-warm-parse"]);
  expect(realms.get("warm-parser-ready")).toBeDefined();
  expect(realms.get("parser-start")).toBe(realms.get("warm-parser-ready"));
});

test("a held load shows its stage as a spinner, then goes at the first frame", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    (window as unknown as TestPage).__gemmyTest = true;
  });

  // The example's files wait here until the test lets them through.
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/stishovite/**", async (route) => {
    await released;
    await route.continue();
  });

  await page.goto(pageUrl("site-front"));
  await page.locator('[data-example="stishovite"]').click();

  const indicator = page.getByTestId("load-progress");
  await expect(indicator).toHaveAttribute("data-placement", "card");
  await expect(indicator).toHaveAttribute("data-stage", "Reading the file");
  // The stage is a spinner: busy, named, and not a bar (the held file has no byte count).
  await expect(indicator.locator('[aria-busy="true"]')).toContainText("Reading the file");
  await expect(indicator.getByRole("progressbar")).toHaveCount(0);

  release();
  // The indicator goes once the first frame is drawn, and the example is on the stage.
  await expect(indicator).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as TestPage).__gemmyAtomPositions?.().length ?? 0))
    .toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

// A streamed read of a structure file, held by the page's test hook (core/bytes/source.ts holdFileRead): the read waits after 2 MB
// and again after 6 MB of an 8 MB GRO, and the test reads the bar at each wait. So the bar is observed at known byte counts on
// any machine: a read that finished under the 150 ms show threshold would show no bar at all, which is why the read is held
// rather than made longer. The bar is a progressbar with min 0 and max 100, and its value moves forward with the bytes read.
test("a streamed read shows a progressbar whose value moves forward with the bytes read", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as TestPage).__gemmyTest = true;
  });
  await page.goto(pageUrl("site-front"));
  await page.evaluate(() => (window as unknown as TestPage).__gemmyFileRead?.hold(2 * 1024 * 1024));
  await page.evaluate(() => {
    const atoms = ["N", "CA", "C", "O", "OW", "HW1"].map(
      (name, k) => `    1ALA${name.padStart(7)}${String(k + 1).padStart(5)}   0.100   0.100   0.100\n`,
    );
    const head = new Blob([`six atoms\n    6\n${atoms.join("")}   3.00000   3.00000   3.00000\n`]);
    const piece = new Blob([new Uint8Array(1024 * 1024).fill(32)]);
    const file = new File([head, ...Array(8).fill(piece)], "held.gro", { type: "application/octet-stream" });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    window.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
  });

  const indicator = page.getByTestId("load-progress");
  const bar = indicator.getByRole("progressbar");
  const value = () =>
    page.evaluate(() => {
      const now = document
        .querySelector('[data-testid="load-progress"] [role="progressbar"]')
        ?.getAttribute("aria-valuenow");
      return Number(now ?? -1);
    });

  // The first wait: the read has passed 2 MB, so the bar shows a quarter of the file and no more.
  await expect(indicator).toHaveAttribute("data-stage", "Reading the file");
  await expect(bar).toHaveAttribute("aria-valuemin", "0");
  await expect(bar).toHaveAttribute("aria-valuemax", "100");
  await expect.poll(value).toBeGreaterThan(24);
  const first = await value();
  expect(first).toBeLessThan(100);

  // Arm the next wait before letting this one go, so the read stops again at 6 MB: three quarters of the file.
  await page.evaluate(() => {
    const hook = (window as unknown as TestPage).__gemmyFileRead;
    hook?.hold(6 * 1024 * 1024);
    hook?.release();
  });
  await expect.poll(value).toBeGreaterThan(74);
  const second = await value();
  expect(second).toBeGreaterThan(first);
  expect(second).toBeLessThan(100);

  // Let the read finish; the indicator goes once the load is drawn or has failed.
  await page.evaluate(() => (window as unknown as TestPage).__gemmyFileRead?.release());
  await expect(indicator).toHaveCount(0);
});

// A reload of the tab on the stage (app/shell/loader.ts placementOf: "message"). The one user action that reloads a shown tab is
// the Undo of a saved type map that was used: the file is loaded again without the map, and the form opens. Its read is held
// at half the file (the file is padded with blank lines to 512 KB, so the held read stops at a known byte count): the bar
// sits under the toolbar island, a progressbar from 0 to 100 whose value is at least the held share, and it goes once the
// read is released and the load ends at the form.
test("a reload of the shown tab shows its read under the toolbar, and the bar goes when the reload ends", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    (window as unknown as TestPage).__gemmyTest = true;
  });
  await page.goto(pageUrl("site-drop"));
  await expect(page.locator("html")).toHaveAttribute("data-ready", "");

  // The masses map is saved by the form on the masses-types file (the same masses as masses-auto.data).
  await dropFiles(page, [textFromDisk("masses-types.data", dropPath("masses-types.data"))]);
  const form = page.locator('[data-testid="type-map"]');
  await expect(form).toBeVisible();
  await page.locator("#type-list").fill("Mg, O");
  await page.locator('[data-testid="type-apply"]').click();
  await expect(form).toHaveCount(0);

  // masses-auto.data with 512 KB of blank lines after its atoms: the same masses, so the saved map applies to it.
  const text = readFileSync(dropPath("masses-auto.data"), "utf8") + "\n".repeat(512 * 1024);
  const size = text.length; // ASCII, so the characters are the bytes
  await dropFiles(page, [{ kind: "text", name: "masses-auto.data", text }]);
  const undo = page.locator("#message .message-action");
  await expect(undo).toHaveText("Undo");

  // Held at half the file: the next read that passes it stops there until the test releases it.
  const held = Math.floor(size / 2);
  await page.evaluate((at) => (window as unknown as TestPage).__gemmyFileRead?.hold(at), held);
  await undo.click();

  const indicator = page.getByTestId("load-progress");
  await expect(indicator).toHaveAttribute("data-placement", "message");
  await expect(indicator).toHaveAttribute("data-stage", "Reading the file");
  // Under the toolbar island: the message line's stack, below the island, and never a card.
  await expect(page.locator(".tools-stack").getByTestId("load-progress")).toHaveCount(1);
  await expect(page.locator('[data-placement="card"]')).toHaveCount(0);
  const bar = indicator.getByRole("progressbar");
  await expect(bar).toHaveAttribute("aria-valuemin", "0");
  await expect(bar).toHaveAttribute("aria-valuemax", "100");
  const value = () =>
    page.evaluate(() => {
      const now = document
        .querySelector('[data-testid="load-progress"] [role="progressbar"]')
        ?.getAttribute("aria-valuenow");
      return Number(now ?? -1);
    });
  // The held read has passed half the file. How far past the hold it stands is the stream's chunk size (on the desktop a
  // chunk can be the whole padded file), so only the held share is asserted, not an end short of 100.
  await expect.poll(value).toBeGreaterThanOrEqual((held / size) * 100);

  await page.evaluate(() => (window as unknown as TestPage).__gemmyFileRead?.release());
  // The reload ends at the type map form (the saved map was turned off by Undo), and the indicator goes with it.
  await expect(indicator).toHaveCount(0);
  await expect(form).toBeVisible();
  expect(errors).toEqual([]);
});
