// Bundle this file and src/build/motion/entry.ts with esbuild as ESM, with node:* external.
// Run: node pooled-run-bench.mjs <motion entry bundle> <dump> <config> <frame count>
// BENCH_INSTALL=1 installs through PageRun. Define the viewer constants as in vitest.config.ts
// in that build. BENCH_FRAME selects a zero-based target for the edit.

import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { pathToFileURL } from "node:url";
import { FrameWindow } from "@/build/engine/frame-window";
import { runReach } from "@/build/engine/restart-reach";
import { fastatomsSearch } from "@/build/motion/pair-search";
import { readExecutor } from "@/build/motion/pool";
import { type RunRange } from "@/build/motion/run-protocol";
import { RunRead } from "@/build/motion/run-read";
import { errorText } from "@/core/errors";
import { type Frame } from "@/core/model/frames";
import { DecodedCoordinates } from "@/view/draw-data/decoded-coordinates";
import { nodeWorkers } from "../test/support/node-motion-workers";
import { pageRunParts, unusedWindowPort } from "../test/support/page-run-parts";
import { logWorkerOwners, trackOwnership } from "./run-node-memory";
import { openWindowRead } from "./window-bench-read";

async function measure(entryPath: string, file: string, configPath: string, total: number): Promise<void> {
  const workers = nodeWorkers(pathToFileURL(entryPath).href);
  const PageRun = process.env.BENCH_INSTALL === "1" ? (await import("@/app/tab/trajectory-run")).PageRun : undefined;
  if (PageRun !== undefined)
    globalThis.requestAnimationFrame = (callback) =>
      setTimeout(() => callback(performance.now()), 16) as unknown as number;
  const started = performance.now();
  const memory = sampleMemory(workers);
  const owners = process.env.BENCH_OWNERS === "1" ? trackOwnership() : undefined;
  // Node cannot clone file-backed Blobs between isolates. Include creation of the
  // shareable Blob in the read clock.
  const blob = new Blob([readFileSync(file)]);
  const ports = new Set<MessagePort>();
  const clone = process.env.BENCH_CLONE !== "0";
  const executor = readExecutor(Number(process.env.BENCH_CORES ?? availableParallelism()), blob.size, (port) => {
    ports.add(port);
    port.onmessage = ({ data }: MessageEvent<RunRange>) => {
      arrived(data, (error) =>
        port.postMessage({ id: data.delivery!, error: error === undefined ? undefined : errorText(error) }),
      );
    };
    return () => {
      port.close();
      ports.delete(port);
    };
  });
  const read = await openWindowRead(file, configPath, { executor, file: blob });
  const { config, labels, vectors } = read;
  const { hysteresis, debounce } = config.motion;
  const setup = { config, labels, vectors, tuning: { hysteresis, debounce }, configRevision: 1, styleRevision: 1 };
  const clock = (name: string, since: number, frame: number) =>
    console.log(JSON.stringify({ name, ms: performance.now() - since, frame, lanes: executor.compilation.lanes }));
  const shownFrame = Number(process.env.BENCH_FRAME ?? Math.min(3985, total - 1));
  const settled = Promise.withResolvers<void>();
  let editStarted = 0;
  let transferMilliseconds = 0;
  let coordinates: DecodedCoordinates;
  const ids = {
    bonds: config.bonds.map((_, i) => `bond-${i}`),
    polyhedra: config.polyhedra.map((_, i) => `hull-${i}`),
    clusters: [],
  };
  const page =
    PageRun !== undefined
      ? new PageRun({
          ...pageRunParts(read.structure, { config, labels, vectors, ids }),
          read: 1,
          revision: 1,
          shownFrame: () => shownFrame,
          targetFrame: () => (editStarted > 0 ? shownFrame : 0),
          show: () => {},
          onEvent: (event) => {
            if (event.kind !== "settled") return;
            clock("exact installed", started, event.publication.frames);
            settled.resolve();
          },
        })
      : undefined;
  page?.count(total);
  const arrived = (reply: RunRange, acknowledge?: (error?: unknown) => void) => {
    owners?.receive(reply);
    const shown = reply.tags.configRevision === 2 && reply.from <= shownFrame && shownFrame < reply.to;
    const received = performance.now();
    if (shown) {
      clock("edit shown exact", editStarted, shownFrame + 1);
      const { before } = reply as RunRange & { before?: number };
      if (before !== undefined)
        console.log(JSON.stringify({ name: "shown piece transport", ms: performance.timeOrigin + received - before }));
    }
    if (page === undefined) acknowledge?.();
    else
      page.receive(reply, (error) => {
        owners?.install(reply);
        if (shown) {
          clock("edit shown installed", editStarted, shownFrame + 1);
          clock("shown piece installation", received, shownFrame + 1);
        }
        acknowledge?.(error);
      });
  };
  const worker = new RunRead({
    read: 1,
    setup,
    pool: {
      ...executor.compilation,
      async run(setup, input, dispatch) {
        const result = await executor.compilation.run(setup, input, dispatch);
        const { lead, ahead } = runReach(setup.source, setup.options);
        console.log(
          JSON.stringify({
            name: "fragment installed",
            from: input.from,
            to: input.to,
            revision: dispatch.tags?.configRevision,
            preRoll: Math.min(input.from, lead),
            lookahead: ahead,
            ms: performance.now() - (editStarted || started),
          }),
        );
        return result;
      },
    },
    search: fastatomsSearch(),
    requestFrames({ id, first, last }) {
      const native = page === undefined ? coordinates.cachedFrames(first, last) : page.cachedFrames(first, last);
      const frames = clone ? structuredClone(native, { transfer: native.flatMap(frameBuffers) }) : native;
      worker.receive({ kind: "run-cached-frames", id, frames });
    },
    post(message, transfer) {
      const before = performance.now();
      const reply = clone ? structuredClone(message, { transfer }) : message;
      transferMilliseconds += performance.now() - before;
      if (reply.kind !== "run-range" && page !== undefined && "tags" in reply) page.receive(reply);
      if (page === undefined && reply.kind === "run-opened") {
        coordinates = new DecodedCoordinates(reply.head, new FrameWindow(unusedWindowPort));
        coordinates.count(total);
      }
      if (reply.kind === "run-range") arrived(reply);
      if (reply.kind === "run-frames-decoded") {
        if (page === undefined) {
          coordinates.add(reply.frames);
          if (reply.native !== undefined) coordinates.keepNative(reply.native);
        }
        if (reply.from === 0) clock("first decoded", started, reply.to);
        if (reply.to === total) {
          clock("last decoded", started, reply.to);
          if (page !== undefined) owners?.page(page, "last decoded");
        }
      }
      if (reply.kind === "run-settled") {
        clock("exact", started, reply.tags.frames);
        if (reply.error !== null) throw new Error(reply.error);
      }
      if (reply.kind === "run-failed" || reply.kind === "run-edit-rejected") throw new Error(JSON.stringify(reply));
      if (reply.kind === "run-edited") clock("edit complete", editStarted, reply.tags.frames);
    },
  });
  try {
    await read.run(worker.sink);
    if (page !== undefined) await settled.promise;
    if (page !== undefined && owners !== undefined) {
      owners.page(page, "settled");
      await logWorkerOwners(workers);
    }
    console.log(JSON.stringify({ name: "read publication clone", ms: transferMilliseconds }));
    editStarted = performance.now();
    console.log(
      JSON.stringify({ name: "edit started", frame: shownFrame + 1, at: performance.timeOrigin + editStarted }),
    );
    const edited = {
      ...config,
      polyhedra: config.polyhedra.map((rule) => ({ ...rule, max_distance: rule.max_distance - 0.05 })),
    };
    page?.edit({ config: edited, labels, vectors, ids });
    await worker.driver.edit({
      ...setup,
      kind: "run-edit",

      base: 1,
      configRevision: 2,
      shownFrame,
      config: edited,
    });
  } finally {
    console.log(JSON.stringify({ name: "memory", ...memory.finish() }));
    for (const port of ports) port.close();
    await Promise.all([...workers].map((worker) => worker.terminate()));
  }
}

// Node workers are threads in the same RSS. Sample their V8 heaps separately.
function sampleMemory(workers: ReturnType<typeof nodeWorkers>) {
  let peakRSS = process.memoryUsage.rss();
  let peakMainHeap = 0;
  let peakPoolHeap = 0;
  let sampling = false;
  const memory = setInterval(async () => {
    peakRSS = Math.max(peakRSS, process.memoryUsage.rss());
    peakMainHeap = Math.max(peakMainHeap, process.memoryUsage().heapUsed);
    if (sampling) return;
    sampling = true;
    const samples = await Promise.allSettled([...workers].map((worker) => worker.getHeapStatistics()));
    const heap = samples.reduce(
      (sum, sample) => sum + (sample.status === "fulfilled" ? sample.value.used_heap_size : 0),
      0,
    );
    peakPoolHeap = Math.max(peakPoolHeap, heap);
    sampling = false;
  }, 50);
  return {
    finish() {
      clearInterval(memory);
      return { peakRSS, peakMainHeap, peakPoolHeap };
    },
  };
}

function frameBuffers({ cell, positions }: Frame): ArrayBuffer[] {
  return [
    cell.lattice.buffer,
    cell.origin.buffer,
    positions.fractions.buffer,
    positions.imageFlags.buffer,
  ] as ArrayBuffer[];
}

const [entry, file, config, count] = process.argv.slice(2);
if (!entry || !file || !config || !count)
  throw new Error("Expected the motion bundle, trajectory, config and frame count");
await measure(entry, file, config, Number(count));
