import assert from "node:assert/strict";
import { isMainThread, parentPort, Worker } from "node:worker_threads";
import { PageRun, setupOf } from "@/app/tab/trajectory-run";
import { parseSceneConfig } from "@/build/config/config";
import { fastatomsSearch } from "@/build/motion/pair-search";
import { RunDriver } from "@/build/motion/run-driver";
import { type RunEdit, type RunReply } from "@/build/motion/run-protocol";
import { type Frame } from "@/core/model/frames";
import { initStructureReader } from "@/read/structure/fastatoms";
import { type Structure } from "@/read/structure/structure";

const GROUPS = 96;
const FRAMES = 288;
const SHOWN = 5;
const SIDE = 86;
const DX = [0, 1, 0, 0, -1];
const DY = [0, 0, 1, 0, -1];
const DZ = [0, 0, 0, 1, -1];

function frameOf(k: number): Frame {
  const fractions = new Float32Array(15 * GROUPS);
  for (let group = 0; group < GROUPS; group++) {
    const x = 5 + 8 * (group % 10);
    const y = 5 + 8 * Math.floor(group / 10);
    const z = 30;
    for (let member = 0; member < 5; member++) {
      const distance = member === 4 && Math.floor((k + (group % 8)) / 4) % 2 === 1 ? 2.65 : 1.88 + 0.1 * (group % 2);
      const radius = member === 4 ? distance / Math.sqrt(3) : distance;
      const offset = 3 * (5 * group + member);
      fractions[offset] = (x + radius * DX[member]) / SIDE;
      fractions[offset + 1] = (y + radius * DY[member]) / SIDE;
      fractions[offset + 2] = (z + radius * DZ[member]) / SIDE;
    }
  }
  return {
    index: k,
    cell: { lattice: Float64Array.of(SIDE, 0, 0, 0, SIDE, 0, 0, 0, SIDE), origin: new Float64Array(3) },
    rawPbc: [true, true, true],
    timestep: null,
    positions: { fractions, imageFlags: new Int32Array(fractions.length) },
  };
}

const first = frameOf(0);
const structure: Structure = {
  comment: "stage cache memory fixture",
  lattice: [
    [SIDE, 0, 0],
    [0, SIDE, 0],
    [0, 0, SIDE],
  ],
  pbc: [true, true, true],
  madeUpCorner: null,
  origin: [0, 0, 0],
  atoms: Array.from({ length: GROUPS * 5 }, (_, i) => {
    const element = i % 5 === 0 ? "Al" : "O";
    const f = first.positions.fractions;
    return { element, styleKey: element, fractional: [f[3 * i], f[3 * i + 1], f[3 * i + 2]] };
  }),
  partial: [],
};
const config = parseSceneConfig({
  cell: { whole_molecules: false },
  motion: { window: 7, hysteresis: 0.05, debounce: 0, keep_centered: false },
  bonds: [{ a: "Al", b: "O", min: 1.6, max: 2.25 }],
  polyhedra: [{ center: "Al", ligands: ["O"], min: 1.6, max: 2.25, min_coordination: 4 }],
});
const initial = {
  config,
  labels: {},
  vectors: undefined,
  ids: { bonds: ["bond"], polyhedra: ["hull"], clusters: [] },
};

function memory() {
  const { heapUsed, external } = process.memoryUsage();
  return heapUsed + external;
}

function monitor() {
  let peak = memory();
  const sample = () => {
    peak = Math.max(peak, memory());
  };
  const timer = setInterval(sample, 5);
  return {
    sample,
    stop() {
      clearInterval(timer);
      sample();
      return peak;
    },
  };
}

interface WorkerMemory {
  kind: "memory";
  peak: number;
  cacheCharge: number;
  cacheDenied: number;
}

async function runWorker() {
  const parent = parentPort!;
  const measured = monitor();
  let cacheCharge = 0;
  let cacheDenied = 0;
  Object.assign(globalThis, {
    stageMemorySample: measured.sample,
    stageCacheSample(held: number, additional: number, budget: number) {
      if (held + additional > budget) cacheDenied++;
      else cacheCharge = Math.max(cacheCharge, held + additional);
    },
  });
  await initStructureReader();
  const driver = new RunDriver({
    read: 1,
    search: fastatomsSearch(),
    post(reply, transfer) {
      measured.sample();
      parent.postMessage(reply, transfer as ArrayBuffer[]);
    },
  });
  parent.on("message", (message: RunEdit | { kind: "memory" }) => {
    if (message.kind === "run-edit") void driver.edit(message);
    else parent.postMessage({ kind: "memory", peak: measured.stop(), cacheCharge, cacheDenied } satisfies WorkerMemory);
  });
  driver.open({ kind: "run-open", setup: setupOf(initial, 1), first, structure });
  for (let from = 1; from < FRAMES; from += 24) {
    const to = Math.min(FRAMES, from + 24);
    driver.frames(
      Array.from({ length: to - from }, (_, i) => frameOf(from + i)),
      {
        progress: to / FRAMES,
        consumed: null,
      },
    );
    await new Promise<void>((resume) => setTimeout(resume, 0));
  }
  await driver.end(null);
}

async function runPage() {
  globalThis.requestAnimationFrame = (cb) => +setTimeout(() => cb(performance.now()), 0);
  const measured = monitor();
  const worker = new Worker(new URL(import.meta.url));
  let target = SHOWN;
  let settled = false;
  let edited = 0;
  let failure: Error | undefined;
  const workerMemory = Promise.withResolvers<WorkerMemory>();
  const parts = {
    read: 1,
    revision: 1,
    structure,
    first: initial,
    targetFrame: () => target,
    shownFrame: () => target,
    show: measured.sample,
    onEvent(event: import("@/app/tab/trajectory-run").RunEvent) {
      if (event.kind === "settled") {
        settled = true;
        if (event.error !== null) failure = new Error(event.error);
      }
      if (event.kind === "failed") failure = new Error(event.message);
      if (event.kind === "rejected") failure = new Error(event.error);
    },
  };
  const page = new PageRun(parts);
  worker.on("message", (reply: RunReply | WorkerMemory) => {
    measured.sample();
    if (reply.kind === "memory") workerMemory.resolve(reply);
    else {
      if (reply.kind === "run-edited") edited = reply.tags.configRevision;
      page.receive(reply);
    }
  });
  worker.on("error", (error) => {
    failure = error;
  });
  async function until(ready: () => boolean) {
    const deadline = performance.now() + 25_000;
    while (!ready()) {
      if (failure !== undefined) throw failure;
      assert(performance.now() < deadline, "fixture timed out");
      await new Promise<void>((resolve) => setTimeout(resolve, 2));
    }
  }
  async function apply(next: typeof config) {
    target = SHOWN;
    page.presentAt(target);
    const previous = page.revision;
    const patch = page.edit({ ...initial, config: next });
    if (patch === null) {
      if (page.revision !== previous) await until(() => page.publication?.styleRevision === page.revision);
      return;
    }
    worker.postMessage({ kind: "run-edit", ...patch });
    await until(() => {
      target = FRAMES - 1;
      page.presentAt(target);
      const publication = page.publication;
      return (
        edited === patch.configRevision &&
        publication?.configRevision === edited &&
        publication.exactSample?.(target).k === target
      );
    });
  }
  try {
    await until(() => settled);
    if (failure !== undefined) throw failure;
    const window = structuredClone(config);
    window.polyhedra[0].min_distance = 1.95;
    await apply(window);
    const cutoff = structuredClone(window);
    cutoff.bonds[0].max_distance = 2.79;
    await apply(cutoff);
    const hidden = structuredClone(cutoff);
    hidden.polyhedron_styles = [{ ...hidden.polyhedra[0], min_distance: null, max_distance: null, visible: false }];
    await apply(hidden);
    const paint = structuredClone(hidden);
    paint.bonds[0].color = [0.1, 0.8, 0.1, 1];
    await apply(paint);
    worker.postMessage({ kind: "memory" });
    const { peak, cacheCharge, cacheDenied } = await workerMemory.promise;
    console.log(
      JSON.stringify({
        atoms: GROUPS * 5,
        frames: FRAMES,
        pagePeak: measured.stop(),
        workerPeak: peak,
        cacheCharge,
        cacheDenied,
      }),
    );
  } finally {
    measured.stop();
    await worker.terminate();
  }
}

await (isMainThread ? runPage() : runWorker());
