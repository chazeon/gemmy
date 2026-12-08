import { expect, type Page, test } from "@playwright/test";
import {
  CHECKPOINT_CONFIG,
  CHECKPOINT_FRAME,
  CHECKPOINT_FRAMES,
  CHECKPOINT_XYZ,
  watchPreview,
} from "./support/cutoff-checkpoint";
import { dropFiles } from "./support/drop";
import { HIDDEN_CENTER_CONFIG, HIDDEN_CENTER_FRAMES, HIDDEN_CENTER_XYZ } from "./support/hidden-center";
import { openDropPage, openSite } from "./support/open";
import { type TestWindow } from "./support/viewer-hooks";

test("a widening preview draws newly admitted atoms and their hull before exact coverage", async ({ page }) => {
  await holdExactEdit(page);
  const { draws } = watchPreview(page);
  await openDropPage(page);
  await dropFiles(page, [
    { kind: "text", name: "widen.xyz", text: HIDDEN_CENTER_XYZ },
    {
      kind: "text",
      name: "widen.toml",
      text: HIDDEN_CENTER_CONFIG.replace("visible = false", "visible = true").replace(
        "max = 2.4",
        "max = 1.9\nhide_covered_bonds = true",
      ),
    },
  ]);
  const frame = HIDDEN_CENTER_FRAMES - 1;
  await expect.poll(() => page.evaluate(() => (window as TestWindow).__gemmyMotion!.runSettled())).toBe(true);
  await page.evaluate((k) => (window as TestWindow).__gemmyPlayback!.seek(k), frame);
  const picture = () =>
    page.evaluate(() => {
      const test = window as TestWindow;
      return {
        ...test.__gemmyMotion!.installedRun(),
        atoms: test.__gemmyAtomElements!().sort(),
        hulls: test.__gemmyShapeStyles!().length,
      };
    });
  await expect.poll(picture).toMatchObject({ drawnFrame: frame, revision: 1, atoms: ["Fe"], hulls: 0 });
  const canvas = page.locator("#stage > canvas");
  const before = await canvas.screenshot();
  await page.evaluate(() => (window as TestWindow).__gemmyMotion!.windowEdit(0.3));
  await expect.poll(picture).toMatchObject({
    drawnFrame: frame,
    revision: 1,
    drawnRevision: 2,
    atoms: ["O", "O", "O", "O"],
    hulls: 1,
  });
  await expect.poll(() => draws).toEqual([expect.objectContaining({ drawnAtoms: 4, drawnPolyhedra: 1 })]);
  expect((await canvas.screenshot()).equals(before)).toBe(false);
  await page.evaluate(() => window.dispatchEvent(new Event("release-edited-exact")));
  await expect.poll(picture).toMatchObject({ revision: 2, drawnRevision: 2 });
});

test("a cutoff preview beyond the shared reach draws checkpoint images and the untouched hull", async ({ page }) => {
  await holdExactEdit(page);
  const { draws, seeds } = watchPreview(page);
  await openDropPage(page);
  await dropFiles(page, [
    { kind: "text", name: "held.xyz", text: CHECKPOINT_XYZ },
    { kind: "text", name: "held.toml", text: CHECKPOINT_CONFIG },
  ]);
  await expect.poll(() => page.evaluate(() => (window as TestWindow).__gemmyMotion!.runSettled())).toBe(true);
  await page.evaluate((k) => (window as TestWindow).__gemmyPlayback!.seek(k), CHECKPOINT_FRAME);
  const read = () =>
    page.evaluate(() => {
      const test = window as TestWindow;
      return {
        ...test.__gemmyMotion!.installedRun(),
        atoms: test.__gemmyAtomElements!().length,
        hulls: test.__gemmyShapeStyles!().length,
      };
    });
  await expect.poll(read).toMatchObject({ drawnFrame: CHECKPOINT_FRAME, revision: 1, atoms: 15, hulls: 1 });
  await page.evaluate(() => (window as TestWindow).__gemmyMotion!.windowEdit(0.3));
  await expect
    .poll(read)
    .toMatchObject({ drawnFrame: CHECKPOINT_FRAME, revision: 1, drawnRevision: 2, atoms: 15, hulls: 3 });
  await expect.poll(() => draws).toEqual([expect.objectContaining({ drawnAtoms: 15, drawnPolyhedra: 3 })]);
  await expect
    .poll(() => seeds)
    .toEqual(expect.arrayContaining([expect.objectContaining({ placement: true, hulls: 1 })]));
  await page.evaluate(() => window.dispatchEvent(new Event("release-edited-exact")));
  await expect.poll(read).toMatchObject({ revision: 2, drawnRevision: 2, atoms: 15, hulls: 3 });
  await expect.poll(read).toMatchObject({ covered: CHECKPOINT_FRAMES });
});

async function holdExactEdit(page: Page): Promise<void> {
  await page.addInitScript(() => {
    let holding = true;
    window.addEventListener(
      "release-edited-exact",
      () => {
        holding = false;
      },
      { once: true },
    );
    const NativeWorker = Worker;
    globalThis.Worker = class extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.addEventListener("message", ({ data }) => {
          if (data.kind !== "run-port") return;
          const port = data.port as MessagePort;
          const pending: unknown[] = [];
          const hold = (event: MessageEvent) => {
            if (!holding || event.data.kind !== "run-range" || event.data.tags.configRevision === 1) return;
            event.stopImmediatePropagation();
            pending.push(event.data);
          };
          port.addEventListener("message", hold);
          window.addEventListener(
            "release-edited-exact",
            () => {
              port.removeEventListener("message", hold);
              for (const data of pending) port.dispatchEvent(new MessageEvent("message", { data }));
            },
            { once: true },
          );
        });
      }
    };
  });
}

test("head updates move the thumb without rewriting the exact-block gradient", async ({ page }) => {
  await openSite(page);
  await page.evaluate(() => {
    const player = (window as TestWindow).__gemmyPlayback!;
    player.frames.begin("text");
    player.frames.setExactFrames(21);
    player.frames.setLoaded(21);
    player.frames.setReading(false);
    const source = { blocks: () => [[0, 21]] as const, request() {} };
    player.setExactSource(() => source);
  });
  const slider = page.locator('[data-player="slider"]');
  const thumb = page.getByRole("slider", { name: "Frame" });
  await expect(thumb).toHaveAttribute("aria-valuenow", "0");
  const gradient = () => slider.evaluate((node) => node.style.getPropertyValue("--track-background"));
  const original = await gradient();
  expect(original).toMatch(/^linear-gradient/);
  const before = await thumb.boundingBox();
  const stops = new Set<string>();
  for (let frame = 1; frame <= 12; frame++) {
    await page.evaluate((target) => (window as TestWindow).__gemmyPlayback!.seek(target), frame);
    await expect(thumb).toHaveAttribute("aria-valuenow", String(frame));
    stops.add(await gradient());
  }
  expect(stops.size).toBe(1);
  expect([...stops][0]).toBe(original);
  expect((await thumb.boundingBox())!.x).toBeGreaterThan(before!.x);
});

test("the player shades read and exact frames and plays through the gaps", async ({ page }) => {
  await openSite(page);
  await page.evaluate(() => {
    const player = (window as TestWindow).__gemmyPlayback!;
    player.frames.begin("text");
    player.frames.setExactFrames(21);
    player.frames.setReading(true);
    player.frames.setLoaded(17);
    player.setExactSource(() => ({
      blocks: () => [
        [0, 3],
        [7, 11],
        [15, 17],
      ],
      request() {},
    }));
  });

  const track = page.locator('[data-player="slider"] [data-slot="slider-track"]');
  await expect
    .poll(() =>
      track.evaluate((element) => {
        const reference = document.createElement("span");
        reference.style.backgroundImage = `linear-gradient(to right,
          var(--buffered) 0%,
          var(--buffered) 0%, var(--buffered-exact) 0% 12.5%, var(--buffered) 12.5%,
          var(--buffered) 32.5%, var(--buffered-exact) 32.5% 52.5%, var(--buffered) 52.5%,
          var(--buffered) 72.5%, var(--buffered-exact) 72.5% 82.5%, var(--buffered) 82.5%,
          var(--buffered) 82.5%, var(--color-muted) 82.5% 100%)`;
        element.append(reference);
        const expected = getComputedStyle(reference).backgroundImage;
        reference.remove();
        const actual = getComputedStyle(element).backgroundImage;
        return actual === expected ? actual : { actual, expected };
      }),
    )
    .toEqual(expect.stringMatching(/^linear-gradient/));

  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.getByRole("slider", { name: "Frame" })).toHaveAttribute("aria-valuenow", "16");
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
});

test("play and seek draw read frames before the worker's exact blocks arrive", async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "hardwareConcurrency", { value: 6 });
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, options?: Transferable[] | StructuredSerializeOptions) {
      if (message.kind === "run-priority" && message.seek)
        document.documentElement.dataset.workerRequested = String(message.frame);
      Reflect.apply(post, this, [message, options]);
    };
    let allowFirst = false;
    let allowAll = false;
    window.addEventListener("release-first-block", () => {
      allowFirst = true;
    });
    window.addEventListener("release-exact-blocks", () => {
      allowAll = true;
    });
    const WorkerClass = Worker;
    globalThis.Worker = class extends WorkerClass {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.addEventListener("message", ({ data }) => {
          if (data.kind !== "run-port") return;
          const port = data.port as MessagePort;
          const packets: { from: number }[] = [];
          const buffer = (event: MessageEvent) => {
            if (event.data.kind !== "run-range" || allowAll || (allowFirst && event.data.from === 0)) return;
            event.stopImmediatePropagation();
            packets.push(event.data);
          };
          port.addEventListener("message", buffer);
          window.addEventListener("release-first-block", () => {
            const i = packets.findIndex(({ from }) => from === 0);
            if (i !== -1) port.dispatchEvent(new MessageEvent("message", { data: packets.splice(i, 1)[0] }));
          });
          window.addEventListener("release-exact-blocks", () => {
            port.removeEventListener("message", buffer);
            for (const data of packets) port.dispatchEvent(new MessageEvent("message", { data }));
          });
        });
      }
    };
  });
  await openDropPage(page);
  const start = page.evaluate(
    () =>
      new Promise<{ playable: number; firstMotion: number; ranges: unknown }>((resolve) => {
        const { __gemmyPlayback: player, __gemmyMotion: motion } = window as TestWindow;
        let first = 0;
        let playable = 0;
        function poll(now: number) {
          if (motion!.positionOf(0) !== null) first ||= now;
          if (first && !playable && player!.hasTrajectory.peek() && !player!.loading.peek()) {
            playable = now;
            player!.play();
          }
          if (playable && (motion!.installedRun().drawnFrame ?? 0) >= 1 && (motion!.positionOf(0)?.[0] ?? 0) > 1.005) {
            player!.pause();
            resolve({ playable: playable - first, firstMotion: now - first, ranges: player!.exactRanges.peek() });
          } else requestAnimationFrame(poll);
        }
        requestAnimationFrame(poll);
      }),
  );
  const text = Array.from(
    { length: 80 },
    (_, k) => `2
Lattice="10 0 0 0 10 0 0 0 10" Properties=species:S:1:pos:R:3 pbc="T T T"
H ${1 + k / 100} 1 1
H ${(k < 40 ? 1.6 : 3.4) + k / 100} 1 1
`,
  ).join("");
  await dropFiles(page, [
    { kind: "text", name: "gap.xyz", text },
    {
      kind: "text",
      name: "gap.toml",
      text: `[[bonds]]
a = "H"
b = "H"
min = 0.3
max = 1.2
[motion]
window = 80
debounce = 0
keep_centered = false
`,
    },
  ]);
  const timing = await start;
  const ranges = () => page.evaluate(() => (window as TestWindow).__gemmyPlayback!.exactRanges.peek());
  expect(timing.ranges).toEqual([]);
  await expect.poll(() => page.evaluate(() => (window as TestWindow).__gemmyPlayback!.supply.peek().loaded)).toBe(80);
  await expect
    .poll(() => page.evaluate(() => (window as TestWindow).__gemmyPlayback!.supply.peek().reading))
    .toBe(false);
  expect(await ranges()).toEqual([]);
  await page.evaluate(() => window.dispatchEvent(new Event("release-first-block")));
  await expect.poll(ranges).toEqual([[0, expect.any(Number)]]);
  const gap = 60;
  expect((await ranges())?.[0]?.[1]).toBeLessThan(gap);

  const seek = await page.evaluate(
    (target) =>
      new Promise<{ ms: number; x: number; bonds: number | null; attachments: number }>((resolve) => {
        const {
          __gemmyPlayback: player,
          __gemmyMotion: motion,
          __gemmyAtomPositions: positions,
        } = window as TestWindow;
        const started = performance.now();
        player!.seek(target);
        function poll() {
          if (motion!.installedRun().drawnFrame !== target) requestAnimationFrame(poll);
          else
            resolve({
              ms: performance.now() - started,
              x: Math.min(...positions!().map(([x]) => x)),
              bonds: motion!.drawnBondCount(),
              attachments: motion!.attachments(),
            });
        }
        requestAnimationFrame(poll);
      }),
    gap,
  );
  expect(seek.x).toBeCloseTo(1.6, 3);
  expect(seek.bonds).toBe(1);
  await expect(page.locator("html")).toHaveAttribute("data-worker-requested", String(gap));
  await page.evaluate(() => window.dispatchEvent(new Event("release-exact-blocks")));
  await expect.poll(ranges).toEqual([[0, 80]]);
  await expect.poll(() => page.evaluate(() => (window as TestWindow).__gemmyMotion!.drawnBondCount())).toBe(0);
  await expect
    .poll(() => page.evaluate(() => (window as TestWindow).__gemmyMotion!.attachments()))
    .toBe(seek.attachments);
  await expect(page.getByRole("slider", { name: "Frame" })).toHaveAttribute("aria-valuenow", String(gap));
  testInfo.annotations.push({ type: "timing", description: JSON.stringify({ ...timing, seekMs: seek.ms }) });
  console.log("R61.13 timing", JSON.stringify({ ...timing, seekMs: seek.ms }));
});

test("a cold exact seek draws new positions on the next animation frame", async ({ page }) => {
  await openDropPage(page);
  const frames = 800;
  const text = Array.from(
    { length: frames },
    (_, k) => `2
Lattice="10 0 0 0 10 0 0 0 10" Properties=species:S:1:pos:R:3 pbc="T T T"
H ${1 + k / 1000} 1 1
H ${1.6 + k / 1000} 1 1
`,
  ).join("");
  await dropFiles(page, [
    { kind: "text", name: "cold.xyz", text },
    { kind: "text", name: "cold.toml", text: "[motion]\nwindow = 8\nkeep_centered = false\n" },
  ]);
  await expect
    .poll(() => page.evaluate(() => (window as TestWindow).__gemmyPlayback!.exactRanges.peek()))
    .toEqual([[0, frames]]);

  for (const target of [777, 277]) {
    const result = await page.evaluate(
      (frame) =>
        new Promise<{ elapsed: number; frame: number | undefined; x: number; before: number; after: number }>(
          (resolve) => {
            const { __gemmyPlayback: player, __gemmyMotion: motion, __gemmyFrames: renders } = window as TestWindow;
            const before = motion!.attachments();
            const rendered = renders!();
            player!.setSpeed(4);
            player!.play();
            player!.seek(frame);
            requestAnimationFrame(() => {
              const result = {
                elapsed: renders!() - rendered,
                frame: motion!.installedRun().drawnFrame,
                x: motion!.positionOf(0)![0],
                before,
                after: motion!.attachments(),
              };
              player!.pause();
              resolve(result);
            });
          },
        ),
      target,
    );
    expect(result.frame).toBe(target);
    expect(result.x).toBeCloseTo(1 + target / 1000, 3);
    expect(result.elapsed).toBe(1);
    expect(result.after).toBe(result.before);
    await expect
      .poll(() => page.evaluate(() => (window as TestWindow).__gemmyMotion!.attachments()))
      .toBe(result.before + 1);
    console.log("Cold exact seek", JSON.stringify({ target, frames: result.elapsed }));
  }
});
