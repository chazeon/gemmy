// Times the per-frame costs that motion playback will have (docs/plans/motion.md §5.4), on extxyz trajectories
// written by scripts/make_trajectory.py. scripts/bench_motion.sh bundles this file with esbuild and runs it under node;
// it prints one markdown table, one row per trajectory file. Not a test: nothing here asserts a time.
// What each column includes and leaves out:
//   read: io.read of every frame, then dispose() of the frames (both timed); the text is already in memory, so no disk.
//   neighbors: one neighborPairsOf call on one frame, at NEIGHBOR_CUTOFF.
//   Si hulls: per frame, the gather (Map, Vec3 allocations, periodic shifts) and convexHullFaces; the neighbor
//     pairs are precomputed outside the timer.
//   Si hulls cached: the points gathered per polyhedron, through one HullCache per run (motion.md §5.3), swept after
//     each frame; a run walks the frames in order from an empty cache. The polyhedron ids are assigned before timing.
//     The built, invalidated and reused columns are the shares of the cache's calls in the last run.
//   main-thread update: the lerp and the matrix writes only. No GPU upload and no draw: those come on top, so this is
//     not the whole 4 ms budget of motion.md §5.1.
//   skin pass: candidatePairs over every frame (cutoff NEIGHBOR_CUTOFF, skin DEFAULT_SKIN), the unwrapped trajectory from
//     readTrajectory and neighborPairsOf as the full search (each search also builds its Atoms). The time is the whole
//     pass per frame, its full searches included; "full searches" counts how many ran.
// The prepared pairs and float copies are kept for every frame in memory, which is fine at these sizes.
// Not type-checked: web/tsconfig.json covers src and test only, and web/node_modules has no @types/node for the node
// imports (a linked worktree must not npm install to add it).
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { initStructureReader, neighborPairsOf } from "../src/structure/fastatoms";
import { convexHullFaces } from "../src/compile/hull";
import { HullCache } from "../src/compile/hull-cache";
import { DEFAULT_SKIN, type NeighborSearch, candidatePairs, cartesian, flatLattice } from "../src/compile/candidates";
import type { NeighborPairs } from "../src/structure/structure";
import { type Trajectory, readTrajectory } from "../src/structure/trajectory";
import type { Vec3 } from "../src/types";
import { Atoms, io } from "../vendor/fastatoms/index.js";

const NEIGHBOR_CUTOFF = 2.2; // Angstrom: Si-O bonds are about 1.8, the next shells are farther than this
const CENTER_SPECIES = "Si";
const LIGAND_SPECIES = "O";
const TIMED_RUNS = 5; // the median of these is reported
const WARMUP_RUNS = 1; // run first and not timed, so the wasm and the JIT are warm
const LERP_T = 0.5; // the playback position between two frames in the update stand-in
const UNIFORM_SCALE = 0.5; // the atom scale the update stand-in writes into each matrix
const MATRIX_SIZE = 16; // floats per 4x4 matrix, column-major
const TRANSLATION_OFFSET = 12; // column-major: the translation is column 3, entries 12..14
const DIAGONAL = [0, 5, 10]; // column-major: the scale's diagonal entries
const COORDINATES = 3;
const CELL_ROWS = 3;
const IDENTITY = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);

// The per-frame data the hull and update timers need, all computed before anything is timed.
interface PreparedFrame {
  symbols: string[];
  cell: Float64Array;
  positions: Float64Array;
  pairs: NeighborPairs;
  floats: Float32Array;
}

interface Row {
  file: string;
  atoms: number;
  frames: number;
  readMs: number;
  neighborMs: number;
  hullMs: number;
  cached: CachedTiming;
  updateMs: number;
  skinMs: number;
  fullSearches: number;
}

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

function readAll(text: string): Atoms[] {
  return io.read(text, { format: "extxyz", index: ":" }) as Atoms[];
}

// The position of ligand atom `atom` in pair `pair`, moved by the pair's periodic shift (fastatoms' S, three per pair).
function shiftedPosition(frame: PreparedFrame, atom: number, pair: number): Vec3 {
  const { S } = frame.pairs;
  const { cell, positions } = frame;
  const position: Vec3 = [0, 0, 0];
  for (let axis = 0; axis < COORDINATES; axis++) {
    let value = positions[COORDINATES * atom + axis];
    for (let row = 0; row < CELL_ROWS; row++) value += S[COORDINATES * pair + row] * cell[COORDINATES * row + axis];
    position[axis] = value;
  }
  return position;
}

// The convex hulls of every center's ligands within the cutoff. Returns the face count, so the work cannot be skipped.
function hullFaceCount(frame: PreparedFrame): number {
  const ligandsOf = new Map<number, Vec3[]>();
  for (let pair = 0; pair < frame.pairs.i.length; pair++) {
    const center = frame.pairs.i[pair];
    const ligand = frame.pairs.j[pair];
    if (frame.symbols[center] !== CENTER_SPECIES || frame.symbols[ligand] !== LIGAND_SPECIES) continue;
    const points = ligandsOf.get(center) ?? [];
    points.push(shiftedPosition(frame, ligand, pair));
    ligandsOf.set(center, points);
  }
  let faces = 0;
  for (const points of ligandsOf.values()) faces += convexHullFaces(points).length;
  return faces;
}

// The update stand-in: lerp two frames of positions into `lerped`, then write one uniform-scale translation matrix
// per atom into `matrices`. Allocates nothing.
function updatePlayback(from: Float32Array, to: Float32Array, lerped: Float32Array, matrices: Float32Array): void {
  for (let k = 0; k < lerped.length; k++) lerped[k] = from[k] + (to[k] - from[k]) * LERP_T;
  const atomCount = lerped.length / COORDINATES;
  for (let atom = 0; atom < atomCount; atom++) {
    const base = MATRIX_SIZE * atom;
    matrices.set(IDENTITY, base);
    for (const diagonal of DIAGONAL) matrices[base + diagonal] = UNIFORM_SCALE;
    for (let axis = 0; axis < COORDINATES; axis++) {
      matrices[base + TRANSLATION_OFFSET + axis] = lerped[COORDINATES * atom + axis];
    }
  }
}

function prepare(frames: Atoms[]): PreparedFrame[] {
  return frames.map((frame) => {
    const positions = frame.getPositions();
    return {
      symbols: frame.getChemicalSymbols(),
      cell: frame.cell,
      positions,
      pairs: neighborPairsOf(frame, NEIGHBOR_CUTOFF),
      floats: Float32Array.from(positions),
    };
  });
}

// Read column: milliseconds per frame to read every frame of the text and dispose them.
function timeRead(text: string, frameCount: number): number {
  const total = medianMs(() => {
    const frames = readAll(text);
    for (const frame of frames) frame.dispose();
  });
  return total / frameCount;
}

// Neighbors column: milliseconds for one neighbor list on one frame (already per frame).
function timeNeighbors(frame: Atoms): number {
  return medianMs(() => {
    neighborPairsOf(frame, NEIGHBOR_CUTOFF);
  });
}

// Si hulls cached column. The polyhedron ids and the ligand order are assigned before any timing: one id per center and
// sorted ligand set (each ligand's index and periodic shift, so two images of one atom stay apart), the same id in every
// frame while the set is the same, as the cache's keys need. The timed part then gathers the points and asks the cache.
interface PreparedPolyhedron {
  id: number;
  pairs: number[]; // the ligand pairs, in the id's sorted order
}

interface TaggedPair {
  pair: number;
  tag: string;
}

// The ligand's identity within its center: its index and its periodic shift (fastatoms' S, three per pair), as text.
function ligandTag(frame: PreparedFrame, pair: number): string {
  const { S } = frame.pairs;
  const shift: number[] = [];
  for (let axis = 0; axis < COORDINATES; axis++) shift.push(S[COORDINATES * pair + axis]);
  return `${frame.pairs.j[pair]}@${shift.join(",")}`;
}

// Orders ligands by their tags, so the same set always lists its points in the same order.
function byTag(a: TaggedPair, b: TaggedPair): number {
  if (a.tag === b.tag) return 0;
  return a.tag < b.tag ? -1 : 1;
}

// The polyhedra of every frame, with their ids, for the whole run. The same center and ligand set gives the same id
// wherever it occurs.
function preparePolyhedra(prepared: PreparedFrame[]): PreparedPolyhedron[][] {
  const idOf = new Map<string, number>();
  return prepared.map((frame) => {
    const ligandsOf = new Map<number, TaggedPair[]>();
    for (let pair = 0; pair < frame.pairs.i.length; pair++) {
      const center = frame.pairs.i[pair];
      if (frame.symbols[center] !== CENTER_SPECIES || frame.symbols[frame.pairs.j[pair]] !== LIGAND_SPECIES) continue;
      const ligands = ligandsOf.get(center) ?? [];
      ligands.push({ pair, tag: ligandTag(frame, pair) });
      ligandsOf.set(center, ligands);
    }
    return [...ligandsOf].map(([center, ligands]) => {
      ligands.sort(byTag);
      const key = `${center}|${ligands.map((ligand) => ligand.tag).join(";")}`;
      let id = idOf.get(key);
      if (id === undefined) {
        id = idOf.size;
        idOf.set(key, id);
      }
      return { id, pairs: ligands.map((ligand) => ligand.pair) };
    });
  });
}

// The face count of every Si hull of the frame, through the cache. The sweep is the caller's.
function cachedFaceCount(frame: PreparedFrame, polyhedra: PreparedPolyhedron[], cache: HullCache): number {
  let faces = 0;
  for (const { id, pairs } of polyhedra) {
    const points = pairs.map((pair) => shiftedPosition(frame, frame.pairs.j[pair], pair));
    faces += cache.faces(id, points).length;
  }
  return faces;
}

// Milliseconds per frame, and the shares of the built, invalidated and reused calls of the last run. Checks once, untimed,
// that the cached face counts equal the uncached ones on every frame, so the timed runs never time a wrong answer.
interface CachedTiming {
  ms: number;
  built: number;
  invalidated: number;
  reused: number;
}

function timeCachedHulls(prepared: PreparedFrame[], polyhedra: PreparedPolyhedron[][], file: string): CachedTiming {
  const checker = new HullCache();
  prepared.forEach((frame, index) => {
    if (cachedFaceCount(frame, polyhedra[index], checker) !== hullFaceCount(frame)) {
      throw new Error(`${file}: cached hulls differ`);
    }
    checker.sweep();
  });
  let lastStats = { built: 0, invalidated: 0, reused: 0 };
  const total = medianMs(() => {
    const cache = new HullCache();
    prepared.forEach((frame, index) => {
      cachedFaceCount(frame, polyhedra[index], cache);
      cache.sweep();
    });
    lastStats = { ...cache.stats };
  });
  const calls = lastStats.built + lastStats.invalidated + lastStats.reused;
  const share = (count: number): number => (calls === 0 ? 0 : count / calls);
  return {
    ms: total / prepared.length,
    built: share(lastStats.built),
    invalidated: share(lastStats.invalidated),
    reused: share(lastStats.reused),
  };
}

// Si hulls column: milliseconds per frame. Checks once, untimed, that the hulls exist, so the timed runs never throw.
function timeHulls(prepared: PreparedFrame[], file: string): number {
  let faces = 0;
  for (const frame of prepared) faces += hullFaceCount(frame);
  if (faces === 0) throw new Error(`${file}: no Si hull found`);
  const total = medianMs(() => {
    for (const frame of prepared) hullFaceCount(frame);
  });
  return total / prepared.length;
}

// Main-thread update column: milliseconds per frame, one update per frame to the next (the last wraps to the first).
function timeUpdate(prepared: PreparedFrame[], atomCount: number): number {
  const lerped = new Float32Array(COORDINATES * atomCount);
  const matrices = new Float32Array(MATRIX_SIZE * atomCount);
  const total = medianMs(() => {
    for (let frame = 0; frame < prepared.length; frame++) {
      const next = (frame + 1) % prepared.length;
      updatePlayback(prepared[frame].floats, prepared[next].floats, lerped, matrices);
    }
  });
  return total / prepared.length;
}

// Skin column: milliseconds per frame of one candidatePairs pass over the trajectory, and how many full searches it ran.
// The search is neighborPairsOf on the frame it is given (wrapped by candidates.ts), on an Atoms built for that frame.
function timeSkinPass(trajectory: Trajectory): { ms: number; fullSearches: number } {
  const symbols = trajectory.structure.atoms.map((atom) => atom.element);
  const search: NeighborSearch = (frame, _frameIndex, cutoff) => {
    const atoms = Atoms.fromArrays({
      symbols,
      positions: cartesian(frame.fractional, flatLattice(frame.lattice)),
      cell: frame.lattice,
      pbc: [true, true, true],
    });
    try {
      return neighborPairsOf(atoms, cutoff);
    } finally {
      atoms.dispose();
    }
  };
  const options = { cutoff: NEIGHBOR_CUTOFF, skin: DEFAULT_SKIN };
  let fullSearches = 0;
  const total = medianMs(() => {
    fullSearches = candidatePairs(trajectory, search, options).fullSearches;
  });
  return { ms: total / trajectory.frames.length, fullSearches };
}

function measure(file: string): Row {
  const text = readFileSync(file, "utf8");
  const sample = readAll(text);
  const frameCount = sample.length;
  const atomCount = sample[0].length;
  const prepared = prepare(sample);
  const cached = timeCachedHulls(prepared, preparePolyhedra(prepared), file);
  const trajectory = readTrajectory(text, { fileName: basename(file) });
  const skin = timeSkinPass(trajectory);
  const row: Row = {
    file,
    atoms: atomCount,
    frames: frameCount,
    readMs: timeRead(text, frameCount),
    neighborMs: timeNeighbors(sample[0]),
    hullMs: timeHulls(prepared, file),
    cached,
    updateMs: timeUpdate(prepared, atomCount),
    skinMs: skin.ms,
    fullSearches: skin.fullSearches,
  };
  for (const frame of sample) frame.dispose();
  return row;
}

function printTable(rows: Row[]): void {
  const header = [
    "file",
    "atoms",
    "frames",
    "read (ms/frame)",
    `neighbors ${NEIGHBOR_CUTOFF} A (ms/frame)`,
    "Si hulls (ms/frame)",
    "Si hulls cached (ms/frame)",
    "cache built",
    "cache invalidated",
    "cache reused",
    "main-thread update (ms/frame)",
    `skin pass ${DEFAULT_SKIN} A (ms/frame)`,
    "full searches",
  ];
  console.log(`| ${header.join(" | ")} |`);
  console.log(`| ${header.map((_, column) => (column === 0 ? "---" : "---:")).join(" | ")} |`);
  for (const row of rows) {
    const timings = [row.readMs, row.neighborMs, row.hullMs, row.cached.ms].map((ms) => ms.toFixed(2));
    const shares = [row.cached.built, row.cached.invalidated, row.cached.reused].map(
      (share) => `${(share * 100).toFixed(1)} %`,
    );
    const later = [row.updateMs, row.skinMs].map((ms) => ms.toFixed(2));
    console.log(
      `| ${basename(row.file)} | ${row.atoms} | ${row.frames} | ${timings.join(" | ")} | ${shares.join(" | ")} | ${later.join(" | ")} | ${row.fullSearches} |`,
    );
  }
}

async function main(): Promise<void> {
  await initStructureReader();
  const rows = process.argv.slice(2).map(measure);
  printTable(rows);
}

await main();
