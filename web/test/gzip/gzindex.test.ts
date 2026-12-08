// The seekable gzip (web/src/read/gzip, over web/native/gzindex/gzindex.c): an index pass over chunks, and restarts from its
// access points, each checked against node:zlib's full inflate of the same bytes. The data is made here: pseudo-random
// text rows, so the deflate blocks end at all sorts of bit positions and the points land mid-byte.
import { gunzipSync, gzipSync } from "node:zlib";
import { beforeAll, describe, expect, it } from "vitest";
import { GzipError } from "@/read/gzip/error";
import { GzipIndexer } from "@/read/gzip/indexer";
import { type GzModule, gzipModule } from "@/read/gzip/module";
import { type AccessPoint, indexBytes, pointFor } from "@/read/gzip/points";
import { GzipRestarter } from "@/read/gzip/restarter";

const GZINDEX_URL = new URL("../../vendor/gzindex/gzindex.mjs", import.meta.url).href;
const SPACING = 64 * 1024;

let gz: GzModule;
beforeAll(async () => {
  gz = await gzipModule(GZINDEX_URL);
});

// A small deterministic generator (mulberry32), so a failing case repeats.
function randomSource(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// `bytes` of text rows: an atom line with three random coordinates.
function dumpText(bytes: number, seed: number): Uint8Array {
  const random = randomSource(seed);
  const rows: string[] = [];
  let length = 0;
  for (let id = 1; length < bytes; id++) {
    const row = `${id} ${1 + Math.floor(random() * 3)} ${(random() * 40).toFixed(6)} ${(random() * 40).toFixed(6)} ${(random() * 40).toFixed(6)}\n`;
    rows.push(row);
    length += row.length;
  }
  return new TextEncoder().encode(rows.join("")).subarray(0, bytes);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const joined = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    at += part.length;
  }
  return joined;
}

// The whole file through the indexer, in chunks of the given sizes in turn: its plain bytes, points and plain length.
function indexOf(file: Uint8Array, chunkSizes: number[], spacing = SPACING) {
  const indexer = new GzipIndexer(gz, spacing);
  const plain: Uint8Array[] = [];
  let at = 0;
  for (let k = 0; at < file.length; k++) {
    const to = Math.min(file.length, at + chunkSizes[k % chunkSizes.length]);
    indexer.push(file.subarray(at, to), (view) => plain.push(view.slice()));
    at = to;
  }
  return { indexer, plain: concat(plain) };
}

// A range of the file by restart, the way a reader asks: the point before `from`, the compressed bytes from its offset.
function rangeOf(restarter: GzipRestarter, points: AccessPoint[], file: Uint8Array, from: number, to: number) {
  const point = pointFor(points, from);
  return restarter.inflateRange(point, file.subarray(point.inOffset), { from, to });
}

describe("one gzip member", () => {
  const plain = dumpText(3_000_000, 1);
  const file = new Uint8Array(gzipSync(plain, { level: 6 }));

  it("inflates to the same bytes whatever the chunking, and points are spaced", () => {
    for (const sizes of [[1 << 20], [7777], [1, 2, 3, 5000, 40000], [file.length]]) {
      const { indexer, plain: inflated } = indexOf(file, sizes);
      indexer.finish();
      expect(Buffer.from(inflated).equals(Buffer.from(plain))).toBe(true);
      expect(indexer.plainLength).toBe(plain.length);
      const { points } = indexer;
      expect(points[0].plainOffset).toBe(0);
      expect(points[0].window.length).toBe(0);
      expect(points.length).toBeGreaterThan(plain.length / (SPACING * 2));
      for (let k = 1; k < points.length; k++) {
        expect(points[k].plainOffset - points[k - 1].plainOffset).toBeGreaterThanOrEqual(SPACING);
      }
      indexer.dispose();
    }
  });

  it("restarts at every point to the bytes a full inflate gives", () => {
    const { indexer } = indexOf(file, [100_000]);
    indexer.finish();
    const { points } = indexer;
    expect(points.some((point) => point.bits > 0)).toBe(true);
    const restarter = new GzipRestarter(gz);
    const whole = Buffer.from(gunzipSync(file));
    for (const point of points) {
      const to = Math.min(plain.length, point.plainOffset + 5000);
      const range = restarter.inflateRange(point, file.subarray(point.inOffset), { from: point.plainOffset, to });
      expect(range.complete).toBe(true);
      expect(Buffer.from(range.bytes).equals(whole.subarray(point.plainOffset, to))).toBe(true);
    }
    restarter.dispose();
    indexer.dispose();
  });

  it("reads random ranges, short and spanning several points", () => {
    const { indexer } = indexOf(file, [65536]);
    indexer.finish();
    const restarter = new GzipRestarter(gz);
    const random = randomSource(7);
    for (let trial = 0; trial < 60; trial++) {
      const from = Math.floor(random() * plain.length);
      const length = trial % 3 === 0 ? 1 + Math.floor(random() * 400_000) : 1 + Math.floor(random() * 3000);
      const to = Math.min(plain.length, from + length);
      const range = rangeOf(restarter, indexer.points, file, from, to);
      expect(range.complete).toBe(true);
      expect(Buffer.from(range.bytes).equals(Buffer.from(plain.subarray(from, to)))).toBe(true);
    }
    restarter.dispose();
    indexer.dispose();
  });

  it("reports the index size: a window of 32 KB a point after the first", () => {
    const { indexer } = indexOf(file, [65536]);
    indexer.finish();
    const { points } = indexer;
    expect(indexBytes(points)).toBe(points.length * 24 + (points.length - 1) * 32768);
    indexer.dispose();
  });

  it("indexes a file with a point every 4 KB, which a block boundary still limits", () => {
    const { indexer } = indexOf(file, [65536], 4096);
    indexer.finish();
    const { points } = indexer;
    expect(points.length).toBeGreaterThan(indexOf(file, [65536]).indexer.points.length);
    const restarter = new GzipRestarter(gz);
    const middle = points[points.length >> 1];
    const range = restarter.inflateRange(middle, file.subarray(middle.inOffset), {
      from: middle.plainOffset,
      to: middle.plainOffset + 100_000,
    });
    expect(
      Buffer.from(range.bytes).equals(Buffer.from(plain.subarray(middle.plainOffset, middle.plainOffset + 100_000))),
    ).toBe(true);
    restarter.dispose();
  });
});

describe("several members", () => {
  const members = [
    dumpText(700_000, 2),
    dumpText(40_000, 3),
    new Uint8Array(0),
    dumpText(900_000, 4),
    dumpText(300, 5),
  ];
  const file = concat(members.map((member) => new Uint8Array(gzipSync(member, { level: 6 }))));
  const plain = concat(members);
  // the plain offset where each member begins
  const starts = members.map((_, k) => members.slice(0, k).reduce((total, member) => total + member.length, 0));

  it("joins the members' plain bytes, each with a fresh window", () => {
    const { indexer, plain: inflated } = indexOf(file, [30_000]);
    indexer.finish();
    expect(Buffer.from(inflated).equals(Buffer.from(plain))).toBe(true);
    expect(Buffer.from(inflated).equals(Buffer.from(gunzipSync(file)))).toBe(true);
    // a point right after a member's start holds at most that member's bytes
    for (const point of indexer.points) {
      const memberStart = starts.filter((start) => start <= point.plainOffset).at(-1) ?? 0;
      expect(point.window.length).toBeLessThanOrEqual(point.plainOffset - memberStart);
    }
    indexer.dispose();
  });

  it("restarts at every point, and across a member boundary", () => {
    const { indexer } = indexOf(file, [30_000]);
    indexer.finish();
    const restarter = new GzipRestarter(gz);
    for (const point of indexer.points) {
      const to = Math.min(plain.length, point.plainOffset + 20_000);
      const range = restarter.inflateRange(point, file.subarray(point.inOffset), { from: point.plainOffset, to });
      expect(Buffer.from(range.bytes).equals(Buffer.from(plain.subarray(point.plainOffset, to)))).toBe(true);
    }
    for (const boundary of starts.slice(1)) {
      for (const [before, after] of [
        [10, 10],
        [5000, 90_000],
        [100, 1],
      ]) {
        const from = Math.max(0, boundary - before);
        const to = Math.min(plain.length, boundary + after);
        const range = rangeOf(restarter, indexer.points, file, from, to);
        expect(range.complete).toBe(true);
        expect(Buffer.from(range.bytes).equals(Buffer.from(plain.subarray(from, to)))).toBe(true);
      }
    }
    // from the first point to the last byte: through every member, the empty one included
    const everything = rangeOf(restarter, indexer.points, file, 0, plain.length);
    expect(Buffer.from(everything.bytes).equals(Buffer.from(plain))).toBe(true);
    restarter.dispose();
    indexer.dispose();
  });
});

describe("damaged streams", () => {
  const plain = dumpText(1_000_000, 6);
  const file = new Uint8Array(gzipSync(plain, { level: 6 }));

  it("a truncated stream gives the complete prefix, then an error", () => {
    const cut = Math.floor(file.length * 0.6);
    const indexer = new GzipIndexer(gz, SPACING);
    const received: Uint8Array[] = [];
    indexer.push(file.subarray(0, cut), (view) => received.push(view.slice()));
    expect(() => indexer.finish()).toThrowError(GzipError);
    try {
      indexer.finish();
    } catch (error) {
      expect((error as GzipError).failure).toBe("truncated");
    }
    const prefix = concat(received);
    expect(prefix.length).toBeGreaterThan(100_000);
    expect(prefix.length).toBeLessThan(plain.length);
    expect(Buffer.from(prefix).equals(Buffer.from(plain.subarray(0, prefix.length)))).toBe(true);
    expect(indexer.plainLength).toBe(prefix.length);
    // the points it found are good: a restart from the last one reads what the truncated file still holds
    const restarter = new GzipRestarter(gz);
    const last = indexer.points.at(-1) as AccessPoint;
    const range = restarter.inflateRange(last, file.subarray(last.inOffset, cut), {
      from: last.plainOffset,
      to: plain.length,
    });
    expect(range.complete).toBe(false);
    expect(range.bytes.length).toBeGreaterThan(0);
    expect(
      Buffer.from(range.bytes).equals(
        Buffer.from(plain.subarray(last.plainOffset, last.plainOffset + range.bytes.length)),
      ),
    ).toBe(true);
    restarter.dispose();
    indexer.dispose();
  });

  it("a file cut after a member's end is whole; cut inside the next member's header is truncated", () => {
    const two = concat([file, new Uint8Array(gzipSync(dumpText(1000, 8)))]);
    const whole = indexOf(file, [50_000]);
    expect(() => whole.indexer.finish()).not.toThrow();
    const cutHeader = indexOf(two.subarray(0, file.length + 4), [50_000]);
    expect(() => cutHeader.indexer.finish()).toThrowError(GzipError);
  });

  it("a flipped byte is corrupt data", () => {
    const damaged = file.slice();
    damaged[Math.floor(file.length / 2)] ^= 0xff;
    const indexer = new GzipIndexer(gz, SPACING);
    let failure: unknown;
    try {
      indexer.push(damaged, () => {});
      indexer.finish();
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(GzipError);
    expect((failure as GzipError).failure).toBe("corrupt");
    indexer.dispose();
  });
});
