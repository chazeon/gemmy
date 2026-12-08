// Times the per-frame costs that motion playback has (docs/plans/motion.md §5.4), on extxyz trajectories written by
// scripts/make_trajectory.py. scripts/bench_motion.sh bundles this file with esbuild and runs it under node; it prints one
// markdown table, one row per trajectory file. Not a test: nothing here asserts a time.
// The stages are today's page code paths (web/src), named by the modules that hold them:
//   read: one whole text read the page's way, per frame: the head read (read/structure/head.ts readHead), the scanner's refs
//     (build/trajectory/frame-source.ts TextFrameSource), the decoder (read/structure/decode createDecoder), normalizeHead and
//     normalizeBatch (read/structure/normalize), and the frames made into page frames (build/trajectory/store.ts pageFrame),
//     then the decoder's close. The text is already in memory, so no disk. This replaces the old
//     io.read + dispose column: the old read had no head, scanner or page frames.
//   neighbors: one batchCandidates call on one frame (build/motion-compile/candidates.ts) with neighborPairsBatch, the search
//     the page runs (build/motion/parse-batch.ts): one full search at NEIGHBOR_CUTOFF, plus the wrap and the pair mapping.
//   Si hulls: per frame, the gather (Map, Vec3 allocations, the pairs' periodic shifts) and convexHullFaces (build/rules/hull.ts);
//     the candidate pairs are precomputed outside the timer, from the skin pass's run over the whole trajectory.
//   positions at a time: pointPositions (build/motion-compile/motion.ts) for every atom, at the time frame k + LERP_T, on the
//     page frames. Replaces the old "main-thread update" column, which lerped positions and wrote the instance matrices
//     by hand (that stand-in is gone). No GPU upload and no draw come on top, as before.
//   run: the run in the motion worker (build/motion/run-driver.ts, R25.4) on the page's own frames: "provisional" is the opening and
//     each batch of FRAMES_PER_BATCH frames published as it arrives (a frame compiled once, then merged: R26), "settled" is the
//     read's end (the full run with history over every frame), "paint" is one paint edit (a restyle, no search). The rules are
//     the Si-O bonds and Si polyhedra of the hulls column.
//   skin pass: batchCandidates over every frame of the file (cutoff NEIGHBOR_CUTOFF, skin DEFAULT_SKIN), the whole pass per
//     frame, its full searches included; "full searches" counts how many ran (the batch's rebuilds).
// Dropped columns: the four "Si hulls cached" columns (the cache, web/test/support/hull-cache.ts, is not wired into the
// page's bake: web/src/build/compile/README.md), so there is no cached hull stage to time.
// The kinds of the skin pass and the neighbor search: Si is kind 0, O is kind 1, every other atom has no kind (never searched).
// The prepared candidate pairs and frames are kept for every frame in memory, which is fine at these sizes.
// Not type-checked: web/tsconfig.json covers src and test only, and web/node_modules has no @types/node for the node
// imports (a linked worktree must not npm install to add it).
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { parseSceneConfig } from "../src/build/config/config";
import { fastatomsSearch } from "../src/build/motion/pair-search";
import { RunDriver } from "../src/build/motion/run-driver";
import { type RunRange } from "../src/build/motion/run-protocol";
import { type BatchSpec, batchCandidates, DEFAULT_SKIN } from "../src/build/motion-compile/candidates";
import { type MotionPoint, pointPositions } from "../src/build/motion-compile/motion";
import { type CandidatePairs } from "../src/build/motion-compile/pairs";
import { convexHullFaces } from "../src/build/rules/hull";
import { TextFrameSource } from "../src/build/trajectory/frame-source";
import { createStop } from "../src/build/trajectory/stop";
import { type PageFrame, pageBase, pageFrame } from "../src/build/trajectory/store";
import { type Frame, type TrajectoryFrame, trajectoryFrame } from "../src/core/model/frames";
import { type Vec3 } from "../src/core/model/ids";
import { openSource } from "../src/read/gzip/source";
import { type ByteRange, type FrameRef } from "../src/read/scan/types";
import { createDecoder } from "../src/read/structure/decode";
import { initStructureReader } from "../src/read/structure/fastatoms";
import { fastatomsReaders } from "../src/read/structure/fastatoms-readers";
import { handoffOf, readHead } from "../src/read/structure/head";
import { neighborPairsBatch, neighborSource } from "../src/read/structure/neighbors";
import { normalizationChoices, normalizeBatch, normalizeHead } from "../src/read/structure/normalize/normalize";
import { type Structure } from "../src/read/structure/structure";
import { ExactStore } from "../src/view/draw-data/exact-store";
import { restyle } from "../src/view/draw-data/range-paint";
import { DrawingStore } from "../test/support/drawing-store";
import { memoryReplay } from "../test/support/memory-replay";

const NEIGHBOR_CUTOFF = 2.2; // Angstrom: Si-O bonds are about 1.8, the next shells are farther than this
const CENTER_SYMBOL = "Si";
const LIGAND_SYMBOL = "O";
const CENTER_KIND = 0;
const LIGAND_KIND = 1;
const NO_KIND = 2; // the kind count: no pair names it, so its atoms are never searched
const TIMED_RUNS = 5; // the median of these is reported
const WARMUP_RUNS = 1; // run first and not timed, so the wasm and the JIT are warm
const LERP_T = 0.5; // the playback time between two frames: the positions are timed halfway to the next frame
const COORDINATES = 3;
const FRAMES_PER_BATCH = 64; // the read cuts its batches to about this many frames (the tests' perBatch)

function timeMs(run: () => void): number {
  const start = performance.now();
  run();
  return performance.now() - start;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// The median time of `run` over the timed runs, after the warm-up runs.
function medianMs(run: () => void): number {
  for (let warm = 0; warm < WARMUP_RUNS; warm++) run();
  const times: number[] = [];
  for (let timed = 0; timed < TIMED_RUNS; timed++) times.push(timeMs(run));
  return median(times);
}

// The async form of medianMs, for the read.
async function medianMsAsync(run: () => Promise<void>): Promise<number> {
  for (let warm = 0; warm < WARMUP_RUNS; warm++) await run();
  const times: number[] = [];
  for (let timed = 0; timed < TIMED_RUNS; timed++) {
    const start = performance.now();
    await run();
    times.push(performance.now() - start);
  }
  return median(times);
}

// The file's head as the page reads it: the format by its content, no answers given. A read that asks for one is an error
// (the bench files are synthetic extxyz files with no type map).
async function headOf(file: Blob, name: string) {
  const read = await readHead(await openSource(file), name, { format: null }, fastatomsReaders);
  if (read.kind === "format" || read.kind === "types") throw new Error(`${name}: the read asks for ${read.kind}`);
  return read;
}

// The scanner's header that governs a batch's frames (an XDATCAR's fixed-cell frames share one), or null.
function headerOf(refs: readonly FrameRef[]): ByteRange | null {
  return refs.find((ref) => ref.header !== null && ref.header.start !== ref.start)?.header ?? null;
}

// One whole read the page's way (the stages in the header): frame 1 through the head, the other frames batch by batch, each
// normalized frame handed to keep in file order. The decoder is closed at the end.
async function readFrames(file: Blob, name: string, keep: (frame: Frame) => void): Promise<void> {
  const head = await headOf(file, name);
  const source = new TextFrameSource(name, file, await openSource(file), handoffOf(head));
  const refs: FrameRef[] = [];
  for await (const found of source.index(createStop())) refs.push(...found);
  const decoder = await createDecoder(head.setup);
  try {
    const choices = {
      ...normalizationChoices({ cell: {}, input: { convention: null }, bonds: [] }),
      periodic: head.structure.pbc,
    };
    const opened = normalizeHead(head.first, choices, name, neighborSource);
    if ("failure" in opened) throw new Error(`${name}: ${opened.failure.text}`);
    keep(opened.frame);
    let state = opened.state;
    for (let at = 0; at < refs.length; at += FRAMES_PER_BATCH) {
      const slice = refs.slice(at, at + FRAMES_PER_BATCH);
      const batch = await source.batchOf(slice, headerOf(slice));
      const result = await decoder.decode(batch);
      let first = batch.first;
      for (const run of result.runs) {
        const normalized = normalizeBatch(run, first, opened.context, state);
        normalized.frames.forEach((frame) => keep(frame));
        if (normalized.failure !== null) throw new Error(`${name}: ${normalized.failure.text}`);
        state = normalized.state;
        first += run.frames.count;
      }
      if (result.failure !== null) throw new Error(`${name}: ${result.failure.text}`);
    }
  } finally {
    decoder.close();
  }
}

// The keep that makes the page's copy of each frame, less frame 1's whole cells (pageBase), as the page's read does.
function keepAsPageFrames(into: PageFrame[]): (frame: Frame) => void {
  let base: Float64Array | null = null;
  return (frame) => {
    const projected = trajectoryFrame(frame);
    base ??= pageBase(projected);
    into.push(pageFrame(projected, base));
  };
}

// Read column: milliseconds per frame of one whole read into page frames, and the decoder's close.
async function timeRead(file: Blob, name: string, frameCount: number): Promise<number> {
  const total = await medianMsAsync(async () => {
    await readFrames(file, name, keepAsPageFrames([]));
  });
  return total / frameCount;
}

// The Si-O search of the bake: kind 0 for Si, kind 1 for O, and one kind pair (Si with O) up to NEIGHBOR_CUTOFF.
function specOf(symbols: readonly string[], pbc: [boolean, boolean, boolean]): BatchSpec {
  const kinds = Int32Array.from(symbols, (symbol) => {
    if (symbol === CENTER_SYMBOL) return CENTER_KIND;
    if (symbol === LIGAND_SYMBOL) return LIGAND_KIND;
    return NO_KIND;
  });
  return { kinds, pbc, pairs: [{ a: CENTER_KIND, b: LIGAND_KIND, cutoff: NEIGHBOR_CUTOFF }], skin: DEFAULT_SKIN };
}

// Neighbors column: milliseconds for one batch search on one frame (already per frame).
function timeNeighbors(frame: TrajectoryFrame, spec: BatchSpec): number {
  return medianMs(() => {
    batchCandidates([frame], spec, neighborPairsBatch);
  });
}

// The Cartesian position of atom `atom` shifted by its pair's periodic shift (the pair's S, three per pair; sign -1 when
// the ligand is the pair's j and the center its i, so the shift is the ligand's image seen from the center).
function imagePosition(frame: TrajectoryFrame, atom: number, shift: Int32Array, pair: number, sign: number): Vec3 {
  const rows = frame.lattice;
  const fraction: Vec3 = [0, 0, 0];
  for (let row = 0; row < COORDINATES; row++) {
    fraction[row] = frame.fractional[COORDINATES * atom + row] + sign * shift[COORDINATES * pair + row];
  }
  const position: Vec3 = [0, 0, 0];
  for (let axis = 0; axis < COORDINATES; axis++) {
    for (let row = 0; row < COORDINATES; row++) position[axis] += fraction[row] * rows[row][axis];
  }
  return position;
}

// The convex hulls of every Si's O ligands within the cutoff, from the frame's candidate pairs. Returns the face count, so
// the work cannot be skipped.
function hullFaceCount(frame: TrajectoryFrame, pairs: CandidatePairs, symbols: readonly string[]): number {
  const ligandsOf = new Map<number, Vec3[]>();
  for (let pair = 0; pair < pairs.i.length; pair++) {
    const a = pairs.i[pair];
    const b = pairs.j[pair];
    let center: number;
    let ligand: number;
    let sign: number;
    if (symbols[a] === CENTER_SYMBOL && symbols[b] === LIGAND_SYMBOL) {
      center = a;
      ligand = b;
      sign = 1;
    } else if (symbols[b] === CENTER_SYMBOL && symbols[a] === LIGAND_SYMBOL) {
      center = b;
      ligand = a;
      sign = -1;
    } else {
      continue;
    }
    const points = ligandsOf.get(center) ?? [];
    points.push(imagePosition(frame, ligand, pairs.shift, pair, sign));
    ligandsOf.set(center, points);
  }
  let faces = 0;
  for (const points of ligandsOf.values()) faces += convexHullFaces(points).length;
  return faces;
}

// Si hulls column: milliseconds per frame. Checks once, untimed, that the hulls exist, so the timed runs never throw.
function timeHulls(
  frames: readonly TrajectoryFrame[],
  candidates: CandidatePairs[],
  symbols: readonly string[],
  file: string,
): number {
  let faces = 0;
  frames.forEach((frame, f) => {
    faces += hullFaceCount(frame, candidates[f], symbols);
  });
  if (faces === 0) throw new Error(`${file}: no Si hull found`);
  const total = medianMs(() => {
    frames.forEach((frame, f) => hullFaceCount(frame, candidates[f], symbols));
  });
  return total / frames.length;
}

// Positions-at-a-time column: milliseconds per frame, pointPositions for every atom at the time halfway from each frame to
// the next (the last frame rests on itself), on the page frames.
function timePositions(frames: readonly PageFrame[], points: MotionPoint[]): number {
  const out = new Float32Array(COORDINATES * points.length);
  const total = medianMs(() => {
    for (let k = 0; k < frames.length; k++) pointPositions(points, frames, k + LERP_T, out);
  });
  return total / frames.length;
}

// Skin column: milliseconds per frame of one batch search over the trajectory, and how many full searches it ran.
function timeSkinPass(frames: readonly TrajectoryFrame[], spec: BatchSpec): { ms: number; fullSearches: number } {
  let rebuilds = 0;
  const total = medianMs(() => {
    rebuilds = batchCandidates(frames, spec, neighborPairsBatch).rebuilds;
  });
  return { ms: total / frames.length, fullSearches: rebuilds };
}

// The run's costs: the provisional path over the whole read, the settle, and one paint edit, each in milliseconds per frame (a
// paint edit's per frame of the run). One driver per timed run, with the page's frames as the read gives them.
async function timeRun(
  structure: Structure,
  frames: readonly Frame[],
): Promise<{ provisionalMs: number; settleMs: number; paintMs: number }> {
  const config = parseSceneConfig({
    bonds: [{ a: CENTER_SYMBOL, b: LIGAND_SYMBOL, min: 0, max: NEIGHBOR_CUTOFF }],
    polyhedra: [{ center: CENTER_SYMBOL, ligands: [LIGAND_SYMBOL], min: 0, max: NEIGHBOR_CUTOFF }],
  });
  const setup = {
    config,
    labels: {},
    vectors: undefined,
    tuning: { hysteresis: 0.05, debounce: 3 },
    configRevision: 0,
    styleRevision: 0,
  };
  const provisional: number[] = [];
  const settle: number[] = [];
  const paint: number[] = [];
  for (let run = 0; run < WARMUP_RUNS + TIMED_RUNS; run++) {
    const ranges: RunRange[] = [];
    const driver = new RunDriver({
      read: 1,
      search: fastatomsSearch(),
      post: (reply) => {
        if (reply.kind === "run-range") ranges.push(reply);
      },
    });
    const start = performance.now();
    driver.open({ kind: "run-open", setup, structure, first: frames[0], replay: memoryReplay(frames, structure) });
    for (let at = 1; at < frames.length; at += FRAMES_PER_BATCH) {
      driver.frames(frames.slice(at, at + FRAMES_PER_BATCH), {
        progress: at / frames.length,
        consumed: null,
      });
    }
    const provisionalEnd = performance.now();
    await driver.end(null);
    const { header } = ranges[0];
    const store = new ExactStore(header, new DrawingStore());
    for (const range of ranges) store.adopt(range);
    const settleEnd = performance.now();
    restyle(store, { ...config, bonds: config.bonds.map((bond) => ({ ...bond, radius: 0.2 })) }, { kind: header.kind });
    const paintEnd = performance.now();
    if (run >= WARMUP_RUNS) {
      provisional.push(provisionalEnd - start);
      settle.push(settleEnd - provisionalEnd);
      paint.push(paintEnd - settleEnd);
    }
  }
  return {
    provisionalMs: median(provisional) / frames.length,
    settleMs: median(settle) / frames.length,
    paintMs: median(paint) / frames.length,
  };
}

interface Row {
  file: string;
  atoms: number;
  frames: number;
  readMs: number;
  neighborMs: number;
  hullMs: number;
  positionMs: number;
  skinMs: number;
  fullSearches: number;
  provisionalMs: number;
  settleMs: number;
  paintMs: number;
}

async function measure(file: string): Promise<Row> {
  const name = basename(file);
  const text = readFileSync(file, "utf8");
  const blob = new Blob([text]);
  // Untimed: the file's frames and atom symbols as the read gives them, and the page frames the positions are timed on.
  const frames: TrajectoryFrame[] = [];
  const native: Frame[] = [];
  await readFrames(blob, name, (frame) => {
    frames.push(trajectoryFrame(frame));
    native.push(frame);
  });
  const pageFrames: PageFrame[] = [];
  await readFrames(blob, name, keepAsPageFrames(pageFrames));
  const head = await headOf(blob, name);
  const symbols = head.structure.atoms.map((atom) => atom.element);
  const spec = specOf(symbols, head.structure.pbc);
  const candidates = batchCandidates(frames, spec, neighborPairsBatch);
  const skin = timeSkinPass(frames, spec);
  if (candidates.frames.length !== frames.length) throw new Error(`${file}: a candidate list is missing`);
  const points: MotionPoint[] = Array.from({ length: symbols.length }, (_, atom) => ({
    atom,
    fractional: [
      frames[0].fractional[COORDINATES * atom],
      frames[0].fractional[COORDINATES * atom + 1],
      frames[0].fractional[COORDINATES * atom + 2],
    ],
  }));
  return {
    file,
    atoms: symbols.length,
    frames: frames.length,
    readMs: await timeRead(blob, name, frames.length),
    neighborMs: timeNeighbors(frames[0], spec),
    hullMs: timeHulls(frames, candidates.frames, symbols, file),
    positionMs: timePositions(pageFrames, points),
    skinMs: skin.ms,
    fullSearches: skin.fullSearches,
    ...(await timeRun(head.structure, native)),
  };
}

function printTable(rows: Row[]): void {
  const header = [
    "file",
    "atoms",
    "frames",
    "read (ms/frame)",
    `neighbors ${NEIGHBOR_CUTOFF} A (ms/frame)`,
    "Si hulls (ms/frame)",
    "positions at a time (ms/frame)",
    `skin pass ${DEFAULT_SKIN} A (ms/frame)`,
    "full searches",
    "run frame publication (ms/frame)",
    "run settled (ms/frame)",
    "run paint edit (ms/frame)",
  ];
  console.log(`| ${header.join(" | ")} |`);
  console.log(`| ${header.map((_, column) => (column === 0 ? "---" : "---:")).join(" | ")} |`);
  for (const row of rows) {
    const timings = [row.readMs, row.neighborMs, row.hullMs, row.positionMs, row.skinMs].map((ms) => ms.toFixed(2));
    const runs = [row.provisionalMs, row.settleMs, row.paintMs].map((ms) => ms.toFixed(2));
    console.log(
      `| ${basename(row.file)} | ${row.atoms} | ${row.frames} | ${timings.join(" | ")} | ${row.fullSearches} | ${runs.join(" | ")} |`,
    );
  }
}

async function main(): Promise<void> {
  await initStructureReader();
  const rows: Row[] = [];
  for (const file of process.argv.slice(2)) rows.push(await measure(file));
  printTable(rows);
}

await main();
