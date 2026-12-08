// Run in a fresh Node process. Bundle from the repository root as in scripts/bench_motion.sh:
//   web/node_modules/.bin/esbuild web/bench/engine-bench.ts --bundle --platform=browser --format=esm '--external:node:*' --outfile=/tmp/engine-bench.mjs
//   node --expose-gc /tmp/engine-bench.mjs <file.xyz | walk:ATOMS:FRAMES> [stish|default] interval
// Omit "interval" to also measure the whole-run search and machines on resident frames.
// Set GEMMY_SNAPSHOT to a path prefix and GEMMY_SNAPSHOT_AT to first, mid, end (default), or teardown.
// On Node 26.14.0, use --no-heap-profiler-use-embedder-graph for snapshot runs.
import { mkdtempSync, openAsBlob, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeHeapSnapshot } from "node:v8";
import { parseSceneConfig } from "../src/build/config/config";
import { withDetectedLists } from "../src/build/detect/detected-lists";
import { fastatomsSearch } from "../src/build/motion/pair-search";
import { TextFrameSource } from "../src/build/trajectory/frame-source";
import { createStop } from "../src/build/trajectory/stop";
import { type Frame } from "../src/core/model/frames";
import { openSource } from "../src/read/gzip/source";
import { type ByteRange, type FrameRef } from "../src/read/scan/types";
import { createDecoder } from "../src/read/structure/decode";
import { initStructureReader } from "../src/read/structure/fastatoms";
import { fastatomsReaders } from "../src/read/structure/fastatoms-readers";
import { handoffOf, readHead } from "../src/read/structure/head";
import { neighborSource } from "../src/read/structure/neighbors";
import { normalizationChoices, normalizeBatch, normalizeHead } from "../src/read/structure/normalize/normalize";
import { openIntervalStream } from "../test/support/interval-diagnostics";
import { candidateCacheOf, referenceCandidatePolicy } from "../test/support/oracle/candidates";
import { machinesFrom } from "../test/support/oracle/run-machines";
import { skinSearchOf } from "../test/support/skin-candidates";
import { requireModule } from "../vendor/fastatoms/module.js";

const FRAMES_PER_BATCH = 64;
const HYSTERESIS = 0.05;
const DEBOUNCE = 3;
const WALK_STEP = 0.02;
const WALK_CELL = 6;
const STISH = {
  bonds: [{ a: "Si", b: "O", min: 0, max: 2.2 }],
  polyhedra: [{ center: "Si", ligands: ["O"], min: 0, max: 2.2 }],
};

function rng(seed: number) {
  let state = seed;
  const next = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  const gauss = (sd: number): number =>
    sd * Math.sqrt(-2 * Math.log(Math.max(next(), 1e-12))) * Math.cos(2 * Math.PI * next());
  return { next, gauss };
}

// The e2e streaming file: atoms random-walking in a small periodic cell.
function extxyzWalk(frames: number, atoms: number, seed: number): string {
  const random = rng(seed);
  const wrap = (x: number): number => ((x % WALK_CELL) + WALK_CELL) % WALK_CELL;
  const position = Array.from({ length: atoms }, () => [0, 1, 2].map(() => random.next() * WALK_CELL));
  const out: string[] = [];
  for (let f = 0; f < frames; f++) {
    for (const a of position) for (let k = 0; k < 3; k++) a[k] = wrap(a[k] + random.gauss(WALK_STEP));
    const rows = position
      .map((a, i) => `${i % 3 === 0 ? "O" : "Si"} ${a.map((v) => v.toFixed(6)).join(" ")}`)
      .join("\n");
    out.push(
      `${atoms}\nLattice="${WALK_CELL}.0 0 0 0 ${WALK_CELL}.0 0 0 0 ${WALK_CELL}.0" Properties=species:S:1:pos:R:3 pbc="T T T"\n${rows}\n`,
    );
  }
  return out.join("");
}

function headerOf(refs: readonly FrameRef[]): ByteRange | null {
  return refs.find((ref) => ref.header !== null && ref.header.start !== ref.start)?.header ?? null;
}

async function openRead(file: Blob) {
  const bytes = await openSource(file);
  const head = await readHead(bytes, "bench.xyz", { format: null }, fastatomsReaders);
  if (head.kind === "format" || head.kind === "types") throw new Error("the read asks a question");
  const source = new TextFrameSource("bench.xyz", file, bytes, handoffOf(head));
  const choices = {
    ...normalizationChoices({ cell: {}, input: { convention: null }, bonds: [] }),
    periodic: head.structure.pbc,
  };
  const opened = normalizeHead(head.first, choices, "bench.xyz", neighborSource);
  if ("failure" in opened) throw new Error(opened.failure.text);
  async function* batches(): AsyncGenerator<{ frames: Frame[]; end: number }> {
    const decoder = await createDecoder(head.setup);
    const refs: FrameRef[] = [];
    let state = opened.state;
    async function decode(slice: FrameRef[]): Promise<Frame[]> {
      const batch = await source.batchOf(slice, headerOf(slice));
      const result = await decoder.decode(batch);
      const frames: Frame[] = [];
      let first = batch.first;
      for (const run of result.runs) {
        const normalized = normalizeBatch(run, first, opened.context, state);
        frames.push(...normalized.frames);
        state = normalized.state;
        first += run.frames.count;
      }
      return { frames, end: slice[slice.length - 1].end };
    }
    try {
      for await (const found of source.index(createStop())) {
        for (const ref of found) {
          refs.push(ref);
          if (refs.length === FRAMES_PER_BATCH) yield await decode(refs.splice(0));
        }
      }
      if (refs.length > 0) yield await decode(refs);
    } finally {
      decoder.close();
    }
  }
  return { structure: head.structure, firstFrame: opened.frame, batches };
}

function configOf(which: string, structure: Awaited<ReturnType<typeof openRead>>["structure"]) {
  const config = parseSceneConfig(which === "stish" ? STISH : {});
  return which === "default"
    ? withDetectedLists(config, structure, neighborSource(structure, structure.pbc), ["bonds", "polyhedra", "clusters"])
    : config;
}

function heap(label: string): number {
  const start = performance.now();
  globalThis.gc?.();
  const { heapUsed, external, arrayBuffers, rss } = process.memoryUsage();
  const mib = (bytes: number) => (bytes / 1048576).toFixed(1);
  console.log(
    `  ${label}: heap ${mib(heapUsed)} MiB, external ${mib(external)} MiB, array buffers ${mib(arrayBuffers)} MiB, wasm ${mib(requireModule().HEAPU8.byteLength)} MiB, RSS ${mib(rss)} MiB`,
  );
  const snapshot = process.env.GEMMY_SNAPSHOT;
  if (snapshot !== undefined && label === (process.env.GEMMY_SNAPSHOT_AT ?? "end"))
    writeHeapSnapshot(`${snapshot}.${label}.heapsnapshot`);
  return performance.now() - start;
}

async function intervalRun(file: Blob, which: string): Promise<void> {
  const t0 = performance.now();
  const { structure, firstFrame, batches } = await openRead(file);
  const source = {
    config: configOf(which, structure),
    structure,
    labels: {},
    vectors: undefined,
    search: fastatomsSearch(),
  };
  const options = { hysteresis: HYSTERESIS, debounce: DEBOUNCE, history: true };
  const beforeOpen = performance.now();
  const stream = openIntervalStream(source, firstFrame, options).stream;
  const opening = performance.now() - beforeOpen;
  const first = stream.timings;
  console.log("  Stage counters at frame 1", JSON.stringify(stream.metrics ?? {}));
  let paused = heap("first");
  let checkpoint = false;
  let producer = opening;
  let read = 1;
  for await (const { frames, end } of batches()) {
    const start = performance.now();
    const { frameCount } = stream.push(frames);
    producer += performance.now() - start;
    read += frames.length;
    if (!checkpoint && frameCount > 1 && end >= file.size / 2) {
      checkpoint = true;
      console.log(`  Stage counters at frame ${frameCount}`, JSON.stringify(stream.metrics ?? {}));
      paused += heap("mid");
    }
  }
  const finish = performance.now();
  const final = stream.finish().frameCount;
  const end = performance.now();
  producer += end - finish;
  const rest = read - 1;
  const e2e = end - t0 - paused;
  console.log(
    `interval producer: frame 1 ${opening.toFixed(1)} ms (read + producer ${(beforeOpen - t0 + opening).toFixed(1)} ms), ${final} of ${read} frames final`,
  );
  console.log(
    `  first frame stages: ${Object.entries(first)
      .map(([name, ms]) => `${name} ${ms.toFixed(1)}`)
      .join(", ")}`,
  );
  console.log(
    `  producer ${(producer / 1000).toFixed(3)} s, read + producer ${(e2e / 1000).toFixed(3)} s, later producer ${((producer - opening) / rest).toFixed(2)} ms/frame`,
  );
  console.log(
    `  per later frame: ${Object.entries(stream.timings)
      .map(([name, ms]) => `${name} ${((ms - first[name]) / rest).toFixed(3)}`)
      .join(", ")}`,
  );
  console.log(
    `  transitions per frame: ${Object.entries(stream.emitted)
      .map(([name, n]) => `${name} ${(n / read).toFixed(1)}`)
      .join(", ")}`,
  );
  console.log("  Stage counters at end", JSON.stringify(stream.metrics ?? {}));
  heap("end");
  const rss = process.resourceUsage().maxRSS / 1024;
  console.log(`  max RSS ${rss.toFixed(1)} MiB`);
}

async function compareSearch(file: Blob, which: string): Promise<void> {
  const { structure, firstFrame, batches } = await openRead(file);
  const frames = [firstFrame];
  for await (const { frames: batch } of batches()) frames.push(...batch);
  const config = configOf(which, structure);
  const sites = structure.atoms.map((atom, index) => ({
    index,
    element: atom.element,
    label: atom.styleKey || atom.element,
    fractional: atom.fractional,
    position: [0, 0, 0] as [number, number, number],
    shift: [0, 0, 0] as [number, number, number],
    copy: false,
  }));
  const inputs = frames.map((frame) => ({
    fractional: Float64Array.from(frame.positions.fractions, (f, i) => f + frame.positions.imageFlags[i]),
    lattice: frame.cell.lattice,
  }));
  const policy = referenceCandidatePolicy(config, sites, structure.pbc, HYSTERESIS);
  const real = fastatomsSearch();
  const spent = { far: 0, pairs: 0 };
  const search = {
    far: (...args: Parameters<typeof real.far>) => {
      const t = performance.now();
      const result = real.far(...args);
      spent.far += performance.now() - t;
      return result;
    },
    skin: skinSearchOf,
    pairs: (...args: Parameters<typeof real.pairs>) => {
      const t = performance.now();
      const result = real.pairs(...args);
      spent.pairs += performance.now() - t;
      return result;
    },
  };
  let searchMs = 0;
  let machineMs = 0;
  const runs = 3;
  for (let run = 0; run < runs; run++) {
    const t0 = performance.now();
    const cache = candidateCacheOf({ generation: 0, policy, frames: inputs, search });
    const t1 = performance.now();
    const machines = machinesFrom(config, sites, cache.candidates, {
      hysteresis: HYSTERESIS,
      debounce: DEBOUNCE,
      window: config.motion.window,
    });
    const t2 = performance.now();
    if (run > 0) {
      searchMs += t1 - t0;
      machineMs += t2 - t1;
    }
    if (run === runs - 1) {
      const pairs = cache.candidates.reduce((sum, c) => sum + c.pairs.i.length, 0) / frames.length;
      console.log(
        `bond runs ${machines.bonds.length} link runs ${machines.links.length} pairs/frame ${pairs.toFixed(0)}`,
      );
    }
  }
  const n = frames.length * (runs - 1);
  console.log(
    `of the search: far ${(spent.far / (frames.length * runs)).toFixed(2)} ms/frame, pairs ${(spent.pairs / (frames.length * runs)).toFixed(2)} ms/frame`,
  );
  console.log(
    `atoms ${structure.atoms.length} frames ${frames.length}: search ${(searchMs / n).toFixed(2)} ms/frame, machines ${(machineMs / n).toFixed(2)} ms/frame, max rss ${(process.resourceUsage().maxRSS / 1024).toFixed(0)} MB`,
  );
}
async function main(): Promise<void> {
  await initStructureReader();
  const [spec, which = "stish", only = ""] = process.argv.slice(2);
  const temp = spec.startsWith("walk:") ? mkdtempSync(join(tmpdir(), "gemmy-engine-bench-")) : null;
  const path = temp === null ? spec : join(temp, "walk.xyz");
  try {
    if (temp !== null) {
      const [, atoms, frames] = spec.split(":");
      writeFileSync(path, extxyzWalk(Number(frames), Number(atoms), 5));
    }
    heap("baseline");
    const file = await openAsBlob(path);
    await intervalRun(file, which);
    await new Promise((resolve) => setImmediate(resolve));
    heap("teardown");
    if (only !== "interval") await compareSearch(file, which);
  } finally {
    if (temp !== null) rmSync(temp, { recursive: true });
  }
}
await main();
