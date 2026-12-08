// Times the seekable gzip (web/src/read/gzip) on one .gz file: the index pass in MB/s of plain output against node's
// DecompressionStream (the page's native inflate), and the latency of a restart for 1 MB and 4 MB of plain bytes from a
// random position. The file is in memory in both, so disk time is out of it. Each restart is checked against the plain
// bytes the index pass produced at that offset (a hash of the range, since the plain text is not kept).
// Bundled and run by hand under node (esbuild --bundle --platform=node --format=esm --outfile=gzip-bench.mjs); not a
// test, nothing here asserts a time. Run from web/ (it loads vendor/gzindex/gzindex.mjs from there).
//   node gzip-bench.mjs <file.gz> [spacing-MB, default 4]
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { GzipIndexer } from "@/read/gzip/indexer";
import { gzipModule } from "@/read/gzip/module";
import { type AccessPoint, indexBytes, pointFor } from "@/read/gzip/points";
import { GzipRestarter } from "@/read/gzip/restarter";

const RUNS = 3;
const CHUNK_BYTES = 1024 * 1024;
const RESTARTS = 100;

const path = process.argv[2];
const spacing = Number(process.argv[3] ?? 4) * 1024 * 1024;
const file = new Uint8Array(readFileSync(path));
const compressedMegabytes = file.length / 1e6;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

// A small deterministic generator, so two runs ask for the same positions.
function randomSource(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function nativeInflate(): Promise<{ plain: number; ms: number }> {
  const started = performance.now();
  const stream = new Blob([file as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"));
  const reader = stream.getReader();
  let plain = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    plain += value.length;
  }
  return { plain, ms: performance.now() - started };
}

// The index pass over the file in 1 MB chunks. The plain bytes are hashed in 1 MB slices at the offsets `watch` names,
// so a restart can be checked without keeping the plain text.
function indexPass(gz: Awaited<ReturnType<typeof gzipModule>>, watch: Map<number, string>) {
  const indexer = new GzipIndexer(gz, spacing);
  let offset = 0;
  const hash = (view: Uint8Array) => {
    for (const [from, to] of watchRanges) {
      const start = Math.max(from, offset);
      const end = Math.min(to, offset + view.length);
      if (start < end) hashers.get(from)?.update(view.subarray(start - offset, end - offset));
    }
    offset += view.length;
  };
  const watchRanges = [...watch.keys()].map((from) => [from, from + RANGE_BYTES] as const);
  const hashers = new Map([...watch.keys()].map((from) => [from, createHash("sha1")]));
  const started = performance.now();
  for (let at = 0; at < file.length; at += CHUNK_BYTES) {
    indexer.push(file.subarray(at, Math.min(file.length, at + CHUNK_BYTES)), hash);
  }
  indexer.finish();
  const ms = performance.now() - started;
  for (const [from, hasher] of hashers) watch.set(from, hasher.digest("hex"));
  return { indexer, ms };
}

const RANGE_BYTES = 1024 * 1024;

async function main(): Promise<void> {
  const gz = await gzipModule(pathToFileURL(resolve("vendor/gzindex/gzindex.mjs")).href);
  console.log(
    `${basename(path)}: ${compressedMegabytes.toFixed(1)} MB compressed, a point every ${spacing / 1048576} MB`,
  );

  const native: number[] = [];
  let plainBytes = 0;
  for (let run = 0; run < RUNS; run++) {
    const one = await nativeInflate();
    plainBytes = one.plain;
    native.push(one.ms);
  }
  const plainMegabytes = plainBytes / 1e6;
  const rate = (ms: number) => (plainMegabytes / (ms / 1000)).toFixed(0);
  console.log(
    `DecompressionStream: ${plainMegabytes.toFixed(1)} MB plain, ${median(native).toFixed(0)} ms, ${rate(median(native))} MB/s (median of ${RUNS})`,
  );

  // The positions the restarts read, hashed during the index pass (the first run only; the other runs time).
  const random = randomSource(11);
  const positions = Array.from({ length: RESTARTS }, () => Math.floor(random() * (plainBytes - 4 * RANGE_BYTES)));
  const watch = new Map<number, string>(positions.map((from) => [from, ""]));
  const times: number[] = [];
  let indexer: GzipIndexer | undefined;
  for (let run = 0; run < RUNS; run++) {
    const done = indexPass(gz, run === 0 ? watch : new Map());
    times.push(done.ms);
    indexer = done.indexer;
  }
  const { points } = indexer as GzipIndexer;
  console.log(
    `index pass: ${median(times).toFixed(0)} ms, ${rate(median(times))} MB/s (median of ${RUNS}); ${points.length} points, index ${(indexBytes(points) / 1e6).toFixed(1)} MB`,
  );

  // A restart: the compressed bytes from the point to just past the point after the range, as a caller who knows the points reads.
  const compressedFor = (point: AccessPoint, to: number): Uint8Array => {
    const after = points.find((candidate) => candidate.plainOffset >= to);
    return file.subarray(point.inOffset, after === undefined ? file.length : after.inOffset + 1);
  };
  const restarter = new GzipRestarter(gz);
  for (const rangeBytes of [RANGE_BYTES, 4 * RANGE_BYTES]) {
    const latencies: number[] = [];
    let wrong = 0;
    for (const from of positions) {
      const point = pointFor(points, from);
      const compressed = compressedFor(point, from + rangeBytes);
      const started = performance.now();
      const range = restarter.inflateRange(point, compressed, { from, to: from + rangeBytes });
      latencies.push(performance.now() - started);
      if (rangeBytes === RANGE_BYTES && createHash("sha1").update(range.bytes).digest("hex") !== watch.get(from))
        wrong++;
    }
    const note = rangeBytes === RANGE_BYTES ? `, ${wrong} of ${RESTARTS} differ from the index pass` : "";
    console.log(
      `restart, ${rangeBytes / 1048576} MB: median ${median(latencies).toFixed(1)} ms, max ${Math.max(...latencies).toFixed(1)} ms${note}`,
    );
  }
}

await main();
