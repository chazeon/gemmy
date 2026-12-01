// Times the frame scanner (web/src/scan) on refs only, against the current frame index (motion/frame-index.ts), on
// one file: MB/s for one push of the whole file, and for 4 MB pushes. Both count the frames they find, which must agree.
// With the mode `fastatoms` (or `all`, the default) it also times fastatoms' wasm Scanner (web/vendor/fastatoms) on the
// same pushes, counting refs only, with no parsing. Each push is timed as the page does it: the chunk is copied into
// the wasm input buffer by push, so the copy is in the time. The format is LAMMPS dump when the file name says dump,
// else extended XYZ.
// Bundled and run by hand under node (esbuild --bundle --platform=node); not a test, nothing here asserts a time.
//   node scan-bench.mjs <file> [all|ts|fastatoms]
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { createScanner } from "../src/scan/driver";
import { init, Scanner as FastatomsScanner } from "../vendor/fastatoms/index.js";
import createFastAtoms from "../vendor/fastatoms/wasm/fastatoms.mjs";

const RUNS = 3;
const PUSH_BYTES = 4 * 1024 * 1024;

const path = process.argv[2];
const mode = process.argv[3] ?? "all";
const name = basename(path);
const bytes = new Uint8Array(readFileSync(path));
const megabytes = bytes.length / 1e6;

// One scan of the whole file in pushes of `pushBytes`: the number of refs, and the milliseconds it took.
function scanInPushes(pushBytes: number): { refs: number; ms: number } {
  const scanner = createScanner(name);
  let refs = 0;
  const started = performance.now();
  for (let at = 0; at < bytes.length; at += pushBytes) {
    const to = Math.min(bytes.length, at + pushBytes);
    refs += scanner.push(bytes.subarray(at, to), to === bytes.length).length;
  }
  return { refs, ms: performance.now() - started };
}

// The same pushes through fastatoms' wasm Scanner. The timed part is the pushes only (the copy into wasm is inside push).
function scanFastatomsInPushes(pushBytes: number): { refs: number; ms: number } {
  const format = name.includes("dump") ? "lammps-dump" : "extxyz";
  const scanner = new FastatomsScanner(format, { name });
  let refs = 0;
  const started = performance.now();
  for (let at = 0; at < bytes.length; at += pushBytes) {
    const to = Math.min(bytes.length, at + pushBytes);
    refs += scanner.push(bytes.subarray(at, to), to === bytes.length).length;
  }
  const ms = performance.now() - started;
  scanner.dispose();
  return { refs, ms };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function report(label: string, frames: number, times: number[]): void {
  const ms = median(times);
  console.log(`${label}: ${frames} frames, ${ms.toFixed(0)} ms, ${(megabytes / (ms / 1000)).toFixed(0)} MB/s (median of ${RUNS})`);
}

async function main(): Promise<void> {
  console.log(`${name}: ${megabytes.toFixed(1)} MB, mode ${mode}`);
  if (mode === "all" || mode === "ts") {
    await runTs();
  }
  if (mode === "all" || mode === "fastatoms") {
    await init(createFastAtoms);
    runFastatoms();
  }
}

async function runTs(): Promise<void> {
  const whole: number[] = [];
  const batched: number[] = [];
  let wholeRefs = 0;
  let batchedRefs = 0;
  for (let run = 0; run < RUNS; run++) {
    const one = scanInPushes(bytes.length);
    wholeRefs = one.refs;
    whole.push(one.ms);
    const four = scanInPushes(PUSH_BYTES);
    batchedRefs = four.refs;
    batched.push(four.ms);
  }
  report("scanner, one push", wholeRefs, whole);
  report("scanner, 4 MB pushes", batchedRefs, batched);
  if (wholeRefs !== batchedRefs) {
    console.log(`MISMATCH: one push ${wholeRefs}, 4 MB pushes ${batchedRefs}`);
  }
}

function runFastatoms(): void {
  const whole: number[] = [];
  const batched: number[] = [];
  let wholeRefs = 0;
  let batchedRefs = 0;
  for (let run = 0; run < RUNS; run++) {
    const one = scanFastatomsInPushes(bytes.length);
    wholeRefs = one.refs;
    whole.push(one.ms);
    const four = scanFastatomsInPushes(PUSH_BYTES);
    batchedRefs = four.refs;
    batched.push(four.ms);
  }
  report("fastatoms wasm Scanner, one push", wholeRefs, whole);
  report("fastatoms wasm Scanner, 4 MB pushes", batchedRefs, batched);
  if (wholeRefs !== batchedRefs) {
    console.log(`MISMATCH: fastatoms one push ${wholeRefs}, 4 MB pushes ${batchedRefs}`);
  }
}

await main();
