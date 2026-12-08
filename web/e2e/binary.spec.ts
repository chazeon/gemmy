// Dropped binary trajectories on the hosted site (the "binary" group of the old tests/test_browser_binary.py (deleted, git
// history), ported from the old driver tests/browser/binary.mjs (deleted, git history)). A DCD dropped alone says what it
// needs; an XTC with its extended XYZ topology plays its five frames; a cut DCD with its topology plays four, and the note
// says the last frame was dropped. Each test opens a fresh page and drops its own files. The fixtures are
// web/test/fixtures/binary (scripts/make_binary_fixtures.mjs); they are read here and sent to the page as bytes, so the run
// serves nothing extra. Waits are expect.poll on the player's state (the playback hook), never on time.
import { readFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { expect, type Page } from "@playwright/test";
import { type DroppedFile, dropFiles } from "./support/drop";
import { test } from "./support/test";
import { type TestWindow } from "./support/viewer-hooks";

// A file to drop as its bytes (base64).
type DroppedBytes = Extract<DroppedFile, { kind: "bytes" }>;

import { openSite } from "./support/open";
import { bodyText } from "./support/text";

const FIXTURES = path.resolve(__dirname, "../test/fixtures/binary");
// Each wait polls the player, which may be reading a file in a worker: a long deadline, as in drops.spec.ts.
const WAIT = { timeout: 30_000 };

// The fixture of this name, as a file to drop (its bytes, base64).
function fixture(name: string): DroppedBytes {
  return { kind: "bytes", name, base64: readFileSync(path.join(FIXTURES, name)).toString("base64") };
}

// The player's frame count and whether a read is still running (the playback hook, read once).
const player = (page: Page) =>
  page.evaluate(() => {
    const state = (window as TestWindow).__gemmyPlaybackState?.();
    return { frameCount: state?.frameCount, reading: state?.reading };
  });

// A 201 MB GRO: six atoms, then 201 MB of blank padding, built in the page from one shared piece. Its first frame is the
// topology, so only that is read (R3.2).
async function dropWithLargeGro(page: Page, xtc: DroppedBytes): Promise<void> {
  await page.evaluate(
    async ({ xtc }) => {
      const atoms = ["N", "CA", "C", "O", "OW", "HW1"].map(
        (name, k) => `    1ALA${name.padStart(7)}${String(k + 1).padStart(5)}   0.100   0.100   0.100\n`,
      );
      const head = new Blob([`six atoms\n    6\n${atoms.join("")}   3.00000   3.00000   3.00000\n`]);
      const piece = new Blob([new Uint8Array(1024 * 1024).fill(32)]);
      const big = new File([head, ...Array(201).fill(piece)], "large.gro", { type: "application/octet-stream" });
      const bytes = Uint8Array.from(atob(xtc.base64), (char) => char.charCodeAt(0));
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes], xtc.name, { type: "application/octet-stream" }));
      transfer.items.add(big);
      window.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
    },
    { xtc },
  );
}

test.use({ colorScheme: "light", viewport: { width: 1280, height: 800 } });

test("a DCD dropped alone says it needs its topology", async ({ page }) => {
  await openSite(page);
  await dropFiles(page, [fixture("orth.dcd")]);
  await expect.poll(() => bodyText(page), WAIT).toContain("no atom names or elements");
  expect(await bodyText(page)).toContain("Drop its topology with it");
});

test("an XTC with its topology plays its five frames", async ({ page }) => {
  await openSite(page);
  await dropFiles(page, [fixture("orth.xtc"), fixture("topo6.xyz")]);
  await expect.poll(() => player(page), WAIT).toEqual({ frameCount: 5, reading: false });
});

test("a held binary read spans the whole run before any frame loads", async ({ page }) => {
  await openSite(page);
  // The read is held before its first batch: the slider already spans the file's five frames, exactly, and nothing loaded.
  await page.evaluate(() => (window as TestWindow).__gemmyMotion?.setReadHold("first"));
  await dropFiles(page, [fixture("orth.xtc"), fixture("topo6.xyz")]);
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const state = (window as TestWindow).__gemmyPlaybackState?.();
          return state?.reading === true && state.exactCount === true;
        }),
      WAIT,
    )
    .toBe(true);
  const held = await page.evaluate(() => {
    const state = (window as TestWindow).__gemmyPlaybackState?.();
    return { frameCount: state?.frameCount, exactCount: state?.exactCount, loadedFrames: state?.loadedFrames };
  });
  expect(held).toEqual({ frameCount: 5, exactCount: true, loadedFrames: 0 });
  await page.evaluate(() => (window as TestWindow).__gemmyMotion?.releaseRead());
  await page.evaluate(() => (window as TestWindow).__gemmyMotion?.setReadHold("none"));
  await expect.poll(() => player(page), WAIT).toEqual({ frameCount: 5, reading: false });
});

test("a cut DCD plays its complete frames and says so", async ({ page }) => {
  await openSite(page);
  await dropFiles(page, [fixture("cut836.dcd"), fixture("topo6.xyz")]);
  await expect.poll(() => player(page), WAIT).toEqual({ frameCount: 4, reading: false });
  // The player finishes reading before the worker sends the final warning.
  await expect.poll(() => bodyText(page), WAIT).toContain("4 frames kept");
});

test("a GRO or PDB of three frames plays as a trajectory on its own", async ({ page }) => {
  await openSite(page);
  await dropFiles(page, [fixture("multi.gro")]);
  await expect.poll(() => player(page), WAIT).toEqual({ frameCount: 3, reading: false });
  await dropFiles(page, [fixture("multi.pdb")]);
  await expect
    .poll(async () => (await bodyText(page)).includes("multi.pdb") && (await player(page)).frameCount === 3, WAIT)
    .toBe(true);
  await expect.poll(() => player(page), WAIT).toEqual({ frameCount: 3, reading: false });
});

test("a multi-member pdb.gz plays all three frames", async ({ page }) => {
  await openSite(page);
  const pdb = Buffer.from(fixture("multi.pdb").base64, "base64");
  // Split inside the PDB so later frames can only come from the second gzip member.
  const split = Math.floor(pdb.length / 2);
  const bytes = Buffer.concat([gzipSync(pdb.subarray(0, split)), gzipSync(pdb.subarray(split))]);
  await dropFiles(page, [{ kind: "bytes", name: "multi.pdb.gz", base64: bytes.toString("base64") }]);
  await expect
    .poll(async () => {
      const text = await bodyText(page);
      return text.includes("The gzip data could not be read") ? "gzip read failed" : player(page);
    }, WAIT)
    .toEqual({ frameCount: 3, reading: false });
});

test("a pdb.gz whose compressed and decoded sizes match plays all three frames", async ({ page }) => {
  await openSite(page);
  const pdb = Buffer.from(fixture("multi.pdb").base64, "base64");
  const gzip = gzipSync(pdb);
  // Set the gzip comment flag and fill the gap with a zero-terminated comment.
  const comment = Buffer.alloc(pdb.length - gzip.length, 65);
  comment[comment.length - 1] = 0;
  gzip[3] |= 0x10;
  const bytes = Buffer.concat([gzip.subarray(0, 10), comment, gzip.subarray(10)]);
  expect(bytes.length).toBe(pdb.length);
  await dropFiles(page, [{ kind: "bytes", name: "equal-size.pdb.gz", base64: bytes.toString("base64") }]);
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const state = (window as TestWindow).__gemmyPlaybackState?.();
          return { loaded: state?.loadedFrames, reading: state?.reading };
        }),
      WAIT,
    )
    .toEqual({ loaded: 3, reading: false });
});

test("a GRO whose atom count changes names the frame", async ({ page }) => {
  await openSite(page);
  await dropFiles(page, [fixture("changing.gro")]);
  await expect.poll(() => bodyText(page), WAIT).toContain("frame 3 has 3 atoms, but frame 1 has 4");
});

test("an XTC with a gzipped PDB topology plays its five frames", async ({ page }) => {
  await openSite(page);
  // The topology is decompressed, as it is when it is opened on its own.
  await dropFiles(page, [fixture("orth.xtc"), fixture("topo6.pdb.gz")]);
  await expect.poll(() => player(page), WAIT).toEqual({ frameCount: 5, reading: false });
});

test("an XTC with a plain GRO topology over the size limit plays its five frames", async ({ page }) => {
  // The GRO is 201 MB: the test builds it in the page and reads only its first frame.
  test.setTimeout(180_000);
  await openSite(page);
  await dropWithLargeGro(page, fixture("orth.xtc"));
  await expect.poll(() => player(page), WAIT).toEqual({ frameCount: 5, reading: false });
});

test("an XTC with a PDB topology that starts with a byte order mark plays its five frames", async ({ page }) => {
  await openSite(page);
  // The mark is cut off before chemfiles reads the topology, which would skip its first atom record.
  const atoms = ["N", "CA", "C", "O", "OW", "HW1"].map(
    (name, k) =>
      `ATOM  ${String(k + 1).padStart(5)} ${name.padEnd(4)} ALA A   1       1.000   1.000   1.000  1.00  0.00\n`,
  );
  await page.evaluate(
    async ({ xtc, pdb }) => {
      const bytes = Uint8Array.from(atob(xtc), (char) => char.charCodeAt(0));
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes], "orth.xtc", { type: "application/octet-stream" }));
      transfer.items.add(
        new File([new Uint8Array([0xef, 0xbb, 0xbf]), pdb], "bom.pdb", { type: "application/octet-stream" }),
      );
      window.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
    },
    { xtc: fixture("orth.xtc").base64, pdb: atoms.join("") },
  );
  await expect.poll(() => player(page), WAIT).toEqual({ frameCount: 5, reading: false });
});
