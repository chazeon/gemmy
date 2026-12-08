// The page's byte source (web/src/read/gzip/source.ts): a gzip file is read the same way on every path, and a truncated one
// fails with one message. A plain file is sliced. Moved from tests/test_ts_bytes.py.
import { gzipSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { decodeText, MEGABYTE } from "@/core/bytes/source";
import { openSource } from "@/read/gzip/source";
import { headText } from "@/read/structure/format-guess";
import { readCapped } from "@/view/scene/read";

vi.mock("@/read/gzip/module", async (importOriginal) => {
  const module = await importOriginal<typeof import("@/read/gzip/module")>();
  const address = new URL("../../vendor/gzindex/gzindex.mjs", import.meta.url).href;
  return { ...module, gzipModule: () => module.gzipModule(address) };
});

const TEXT = Array.from({ length: 400 }, (_, k) => `line ${k} with some words in it\n`).join("");
const GZIP_FAILED = /^The gzip data could not be read/;
const encoder = new TextEncoder();

// The file's bytes as the page reads a dropped file.
const fileOf = (bytes: Uint8Array): File => new File([bytes], "file.bin");

// The whole text of a file read through its source, as view/scene/read.ts reads it (gunzipped when gzip).
async function gzipWholeText(bytes: Uint8Array): Promise<string> {
  const source = await openSource(fileOf(bytes));
  return decodeText(await readCapped(source.stream(), "the file"));
}

// The head the page reads of a file (read/structure/format-guess.ts headText), budget decoded bytes.
const gzipHeadText = (bytes: Uint8Array, budget: number): Promise<string> => headText(fileOf(bytes), budget);

// The byte count a file's source streams (the decompressed bytes of a gzip file), and whether it is seekable.
async function sourceShape(bytes: Uint8Array): Promise<{ seekable: boolean; streamed: number }> {
  const source = await openSource(fileOf(bytes));
  let streamed = 0;
  for await (const chunk of source.stream()) streamed += chunk.byteLength;
  return { seekable: source.seekable, streamed };
}

// The gzip stream cut before its trailer: the decompressor fails at the cut.
const truncated = (bytes: Uint8Array): Uint8Array => bytes.subarray(0, bytes.length - 20);

describe("a gzip file", () => {
  it("reads to its text on every path", async () => {
    const raw = new Uint8Array(gzipSync(encoder.encode(TEXT)));
    expect(await gzipWholeText(raw)).toBe(TEXT);
    expect(await gzipHeadText(raw, TEXT.length * 2)).toBe(TEXT);
    expect(await sourceShape(raw)).toEqual({ seekable: false, streamed: encoder.encode(TEXT).length });
  });

  it("reads the head across gzip members after delivering a native prefix", async () => {
    const prefix = "a".repeat(MEGABYTE + 17);
    const suffix = "second member";
    const file = new Blob([gzipSync(prefix, { level: 0 }), gzipSync(suffix)]);
    expect(await headText(file, prefix.length + suffix.length)).toBe(prefix + suffix);
  });

  it("feeds native inflate bounded compressed slices", async () => {
    const bytes = new Uint8Array(3 * MEGABYTE);
    const file = fileOf(new Uint8Array(gzipSync(bytes, { level: 0 })));
    const slice = vi.spyOn(file, "slice");
    const source = await openSource(file);
    let streamed = 0;
    for await (const chunk of source.stream()) streamed += chunk.byteLength;
    expect(streamed).toBe(bytes.byteLength);
    expect(slice.mock.results.length).toBeGreaterThanOrEqual(4);
    expect(slice.mock.results.every(({ value }) => value.size <= MEGABYTE)).toBe(true);
  });

  it("truncated fails the same way on every path", async () => {
    const raw = truncated(new Uint8Array(gzipSync(encoder.encode(TEXT))));
    await expect(gzipWholeText(raw)).rejects.toThrow(GZIP_FAILED);
    await expect(gzipHeadText(raw, TEXT.length * 2)).rejects.toThrow(GZIP_FAILED);
    await expect(sourceShape(raw)).rejects.toThrow(GZIP_FAILED);
  });
});

describe("a plain file", () => {
  it("is seekable and streams its own bytes", async () => {
    expect(await sourceShape(encoder.encode(TEXT))).toEqual({
      seekable: true,
      streamed: encoder.encode(TEXT).length,
    });
  });
});
