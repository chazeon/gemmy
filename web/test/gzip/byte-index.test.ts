import { crc32, gzipSync } from "node:zlib";
import { expect, it, vi } from "vitest";
import { GzipByteIndex } from "@/read/gzip/byte-index";
import { gzipModule } from "@/read/gzip/module";

vi.mock("@/read/gzip/module", async (importOriginal) => {
  const module = await importOriginal<typeof import("@/read/gzip/module")>();
  const address = new URL("../../vendor/gzindex/gzindex.mjs", import.meta.url).href;
  return { ...module, gzipModule: () => module.gzipModule(address) };
});

it("restarts after the first point and reads across a member boundary", async () => {
  const first = Uint8Array.from({ length: 240_000 }, (_, k) => k % 251);
  const tail = Uint8Array.of(5, 7, 9, 11, 13, 15, 17, 19);
  const file = new Blob([gzipSync(first, { level: 0 }), gzipSync(tail)]);
  const index = new GzipByteIndex(file, 32 * 1024);
  await index.prepare(first.length + tail.length);
  const read = vi.spyOn(file, "slice");
  const bytes = await index.slice(first.length - 8, first.length + tail.length);
  expect(read.mock.calls[0][0]).toBeGreaterThan(10);
  expect(bytes).toEqual(Uint8Array.from([...first.slice(-8), ...tail]));
});

// A single final fixed-Huffman block of literal A bytes, with no internal restart point.
function longBlock(plain: Uint8Array): Blob {
  // A's reversed fixed-Huffman code is 0x8e, written after 3 header bits. The end code is seven zero bits.
  const literal = 0x8e;
  const body = new Uint8Array(plain.length + 2).fill((literal << 3) | (literal >>> 5));
  body[0] = (literal << 3) | 3;
  body[plain.length] = literal >>> 5;
  body[plain.length + 1] = 0;
  const header = Uint8Array.of(31, 139, 8, 0, 0, 0, 0, 0, 0, 255);
  const trailer = new DataView(new ArrayBuffer(8));
  trailer.setUint32(0, crc32(plain), true);
  trailer.setUint32(4, plain.length, true);
  return new Blob([header, body, trailer.buffer]);
}

it("streams a single large deflate block without reading its whole compressed span", async () => {
  const plain = new Uint8Array(2 * 1024 * 1024 + 17).fill(65);
  const file = longBlock(plain);
  const index = new GzipByteIndex(file);
  await index.prepare(plain.length);
  const read = vi.spyOn(file, "slice");
  expect(await index.slice(plain.length - 23, plain.length)).toEqual(plain.slice(-23));
  expect(read.mock.calls.length).toBeGreaterThan(1);
  expect(Math.max(...read.mock.results.map(({ value }) => value.size))).toBeLessThanOrEqual(1024 * 1024);
});

it("does not open a native restart if replay is canceled while awaiting the module", async () => {
  const index = new GzipByteIndex(new Blob([gzipSync(new Uint8Array(24))]));
  await index.prepare(24);
  const open = vi.spyOn(await gzipModule(), "_gz_open");
  try {
    const abort = new AbortController();
    const pending = index.slice(1, 14, abort.signal);
    abort.abort();
    await expect(pending).rejects.toHaveProperty("name", "AbortError");
    expect(open).not.toHaveBeenCalled();
  } finally {
    open.mockRestore();
  }
});

it("does not leak a native restart when allocating the output fails", async () => {
  const index = new GzipByteIndex(new Blob([gzipSync(new Uint8Array(24))]));
  await index.prepare(24);
  const gz = await gzipModule();
  const open = vi.spyOn(gz, "_gz_open");
  const close = vi.spyOn(gz, "_gz_close");
  vi.stubGlobal(
    "Uint8Array",
    new Proxy(Uint8Array, {
      construct(Target, args) {
        if (args[0] === 13) throw new RangeError("Output allocation failed");
        return Reflect.construct(Target, args);
      },
    }),
  );
  try {
    await expect(index.slice(1, 14)).rejects.toThrow("Output allocation failed");
    expect(open.mock.calls).toHaveLength(close.mock.calls.length);
  } finally {
    for (const { value } of open.mock.results) {
      if (!close.mock.calls.some(([handle]) => handle === value)) gz._gz_close(value);
    }
    vi.unstubAllGlobals();
    close.mockRestore();
    open.mockRestore();
  }
});
