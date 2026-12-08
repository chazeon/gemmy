import { beforeAll, expect, it, vi } from "vitest";
import { type CompiledRange } from "@/build/engine/compile-range";
import { runReach } from "@/build/engine/restart-reach";
import { NO_HISTORY } from "@/build/engine/run";
import {
  candidateTransfers,
  compileInline,
  compileProvisional,
  inlineCompilation,
  searchSlice,
} from "@/build/motion/compile-pool";
import { fastatomsSearch } from "@/build/motion/pair-search";
import { type PoolWorker } from "@/build/motion/parse-lane";
import { workerPool } from "@/build/motion/pool";
import { RangeDelivery } from "@/build/motion/range-delivery";
import { receiveRows, sendRows } from "@/build/motion/row-port";
import { RunBatches } from "@/build/motion/run-batches";
import { RunDriver } from "@/build/motion/run-driver";
import { type RunRange, type RunReply } from "@/build/motion/run-protocol";
import { type Vec3 } from "@/core/model/ids";
import { initStructureReader } from "@/read/structure/fastatoms";
import { ExactStore } from "@/view/draw-data/exact-store";
import { compileRange } from "../support/compile-range";
import { DrawingStore } from "../support/drawing-store";
import { unpackDelta } from "../support/exact-inspect";
import { openIntervalStream } from "../support/interval-diagnostics";
import { memoryReplay } from "../support/memory-replay";
import { type RunSource } from "../support/oracle/compile-run";
import { generator } from "../support/random-access";
import { unpackRanges } from "../support/range-delta";
import { closeOpen } from "../support/run-clip";
import { ORACLE_CASES } from "../support/run-oracle-cases";
import { COLLECTIONS, compareKey } from "../support/run-oracle-diff";
import { NONE_PERIODIC, sourceOf } from "../support/run-oracle-fixtures";
import { RunStore } from "../support/run-store";
import { writesOf } from "../support/segment-writes";

const options = { hysteresis: 0.05, debounce: 3, history: true, drawing: false };

beforeAll(initStructureReader);

function workerOf(search: RunSource["search"], provisionalSearch = search): PoolWorker {
  return {
    onmessage: null,
    onerror: null,
    postMessage() {},
    async compile(setup, request) {
      if ("slice" in request) {
        if (request.provisional) return { range: await compileProvisional(setup, request.slice, provisionalSearch) };
        return { rows: await searchSlice(setup, request.slice, search) };
      }
      return { range: await compileInline({ ...request, setup }, search) };
    },
    terminate() {},
  };
}

const random = generator(270);
let drift = 0;
let ligandLength = 1.5;
const walk = sourceOf({
  config: {
    motion: { window: 7 },
    bonds: [{ a: "Fe", b: "O", min: 0, max: 2.3, style: "dotted" }],
    polyhedra: [{ center: "Fe", ligands: ["O"], min: 0.4, max: 2.3 }],
  },
  elements: ["O", "Fe", "O", "O", "O"],
  frames: Array.from({ length: 96 }, (): Vec3[] => {
    drift += (random() - 0.5) * 0.12;
    ligandLength += (random() - 0.5) * 0.08;
    return [
      [1 + drift, 0, 0],
      [drift, 0, 0],
      [drift, 1, 0],
      [drift, 0, 1],
      [drift, 0, -ligandLength],
    ];
  }),
});

it.each([
  { name: "a periodic walk", source: walk, at: 17 },
  ...ORACLE_CASES.filter(({ source }) => source.config.polyhedra.length > 0).map(({ name, source }) => ({
    name,
    source,
    at: source.frames.length - 1,
  })),
])("matches a fresh image and hull stream for $name", async ({ source: input, at }) => {
  const { frames, search, ...source } = input;
  const frame = frames[at];
  const from = frame.index;
  const to = from + 1;
  const options = { ...NO_HISTORY, history: false, drawing: false };
  const preview = await compileProvisional({ source, head: frames[0], options }, { frames: [frame] }, search);
  for (const table of [preview.delta.points, preview.delta.bonds, preview.delta.polyhedra]) {
    expect(table.owners).toBe(table.used);
    expect(table.offsets).toEqual(Int32Array.from({ length: table.owners.length + 1 }, (_, index) => index));
  }
  const normal = openIntervalStream({ ...source, search }, frame, options);
  const sequence = { ...normal.stream.range(from, to), from, to, publisher: from, header: normal.header };
  const sample = (range: CompiledRange) => {
    const store = new ExactStore(range.header, new DrawingStore());
    store.adopt(range);
    return store.sampled(from);
  };
  expect(sample(preview)).toEqual(sample(sequence));
});

it("takes queued decode and search jobs for the new head before earlier queued jobs", async () => {
  const { frames, search, ...source } = walk;
  const started: number[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const worker = workerOf(search);
  const pool = workerPool(1, () => ({
    ...worker,
    async compile(setup, request, dispatch) {
      if ("slice" in request && "frames" in request.slice) {
        const frame = request.slice.frames[0].index;
        started.push(frame);
        if (frame === 0) await gate;
      }
      return worker.compile!(setup, request, dispatch);
    },
  })).compilation;
  const setup = { source, head: frames[0], options };
  const signal = new AbortController().signal;
  let head = 1;
  const pending = frames
    .slice(0, 3)
    .map((frame) => pool.search(setup, { frames: [frame] }, { signal, first: () => head === frame.index }));
  expect(started).toEqual([0]);
  head = 2;
  release();
  await Promise.all(pending);
  expect(started).toEqual([0, 2, 1]);
});

it.each([1, 7, 64])("joins exact ranges of %s frames by content across one to four lanes", async (batchFrames) => {
  for (const source of [...ORACLE_CASES.map(({ source }) => source), { ...walk, search: fastatomsSearch() }]) {
    const { frames, search, ...config } = source;
    const head = frames[0];
    const original = openIntervalStream(source, head, options);
    const store = new RunStore(original.header);
    store.apply(original.delta);
    store.apply(original.stream.push(frames.slice(1)));
    store.apply(original.stream.finish());
    const full = closeOpen(store.view());
    if (frames === walk.frames) {
      expect(full.polyhedra.some(({ segments }) => segments.some(({ run }) => run.end! - run.start > 7))).toBe(true);
    }
    for (let lanes = 1; lanes <= 4; lanes++) {
      const pool = workerPool(lanes, () => workerOf(search)).compilation;
      const published: CompiledRange[] = [];
      const setup = { source: config, head, options: { ...options, frameOne: original.frameOne } };
      const { lead, ahead } = runReach(setup.source, setup.options);
      const controller = new AbortController();
      const rows = await pool.search(setup, { frames: [...frames] }, { signal: controller.signal });
      await Promise.all(
        Array.from({ length: Math.ceil(frames.length / batchFrames) }, async (_, i) => {
          const from = i * batchFrames;
          const to = Math.min(frames.length, from + batchFrames);
          const last = Math.min(frames.length, to + ahead);
          published.push(
            (await pool.run(
              setup,
              {
                from,
                to,
                endOfFile: last === frames.length,
                rows: rows.slice(Math.max(0, from - lead), last),
              },
              { signal: controller.signal },
            ))!,
          );
        }),
      );
      const joined = new RunStore(published[0].header);
      const unpack = unpackRanges();
      for (const range of published.sort((a, b) => a.from - b.from))
        joined.apply(unpack(range.delta, range.publisher), null, true);
      const run = joined.view();
      for (const name of COLLECTIONS)
        expect([...run[name]].sort(compareKey), name).toEqual([...full[name]].sort(compareKey));
      expect(run.translation).toEqual(full.translation);
      expect(run.warnings).toEqual(full.warnings);
    }
  }
});

it("waits for the shown frame's installation before dispatching background replacements", async () => {
  const { frames, search, ...source } = walk;
  const shown = 40;
  const started: number[] = [];
  let installed!: () => void;
  let finishFocused!: () => void;
  const held = new Promise<void>((resolve) => {
    finishFocused = resolve;
  });
  const batches = new RunBatches(
    { source, head: frames[0], options },
    {
      ...inlineCompilation(search),
      lanes: 3,
      async run(_, input, dispatch) {
        started.push(input.from);
        if (input.focused) {
          installed = dispatch.firstInstalled!;
          await held;
        }
        return null;
      },
    },
    {
      shown,
      replacementLanes: 3,
      cancel: new AbortController(),
      delivery: new RangeDelivery(),
      reach: { lead: 0, ahead: 0 },
      tags: { read: 1, configRevision: 2, styleRevision: 1, frames: 0 },
      input({ from }) {
        return { focused: from === shown, rows: [] };
      },
      publish() {},
      release() {},
    },
  );
  const finished = batches.finish(frames.length);
  await vi.waitFor(() => expect(installed).toBeTypeOf("function"));
  expect(started).toEqual([shown]);
  installed();
  await vi.waitFor(() => expect(started.length).toBeGreaterThan(1));
  finishFocused();
  await finished;
});

it("keeps the initial assembly lane limit while draining pending exact ranges", async () => {
  const { frames, search, ...source } = walk;
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started: number[] = [];
  const batches = new RunBatches(
    { source, head: frames[0], options },
    {
      ...inlineCompilation(search),
      lanes: 2,
      async run(_, input) {
        started.push(input.from);
        await held;
        return null;
      },
    },
    {
      cancel: new AbortController(),
      delivery: new RangeDelivery(),
      reach: { lead: 0, ahead: 0 },
      tags: { read: 1, configRevision: 1, styleRevision: 1, frames: 0 },
      input() {
        return { rows: [] };
      },
      publish() {},
      release() {},
    },
  );
  const total = frames.length * 20;
  const finished = batches.finish(total);
  await Promise.resolve();
  expect(started).toEqual([0, 640]);
  release();
  await finished;
  expect(started).toEqual([0, 640, 1280]);
});

it("posts focused rows in order without requests from the assembly lane", async () => {
  const { frames, search, ...source } = walk;
  const head = frames[0];
  const rows = await searchSlice({ source, head, options }, { frames: frames.slice(0, 2) }, search);
  async function* batches() {
    for (const row of rows) yield [row];
  }
  const { port, close } = sendRows(batches(), new AbortController().signal, true);
  const indices: number[] = [];
  try {
    await new Promise<void>((resolve) => {
      port.onmessage = ({ data }) => {
        if (data.end) resolve();
        else indices.push(data.rows[0].index);
      };
    });
    expect(indices).toEqual([0, 1]);
  } finally {
    port.close();
    close();
  }
});

it("retains eagerly posted rows and EOF while assembly yields to another task", async () => {
  const { frames, search, ...source } = walk;
  const head = frames[0];
  const rows = await searchSlice({ source, head, options }, { frames: frames.slice(0, 2) }, search);
  async function* batches() {
    for (const row of rows) yield [row];
  }
  const { port, close } = sendRows(batches(), new AbortController().signal, true);
  const indices: number[] = [];
  try {
    for await (const [row] of receiveRows(port, true)) {
      indices.push(row.index);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    expect(indices).toEqual([0, 1]);
  } finally {
    close();
  }
});

it("transfers searched candidates without detaching the shared file head", async () => {
  const { frames, search, ...source } = walk;
  const head = frames[0];
  const lattice = head.cell.lattice.slice();
  const rows = await searchSlice({ source, head, options }, { frames: [head] }, search);
  const received = structuredClone(rows, { transfer: candidateTransfers(rows) });
  expect(head.cell.lattice).toEqual(lattice);
  expect(received[0].source.lattice).toEqual(lattice);
  expect(received[0].source.fractions.length).toBe(head.positions.fractions.length);
});

it("uses the same resident boundaries as the engine range API", async () => {
  const { frames, search, ...source } = walk;
  const setup = { source, options, head: frames[0] };
  const input = { from: 0, to: frames.length, frames: [...frames], endOfFile: true };
  const rows = await searchSlice(setup, input, search);
  const range = await compileInline({ setup, input: { ...input, rows } }, search);
  expect(unpackRanges()(range.delta, range.publisher)).toEqual(
    compileRange({ ...setup, source: { ...source, search } }, input).delta,
  );
});

it("publishes a cold gzip seek before EOF while the only assembly lane waits for EOF", async () => {
  const source = sourceOf({
    config: { motion: { window: 8 } },
    elements: ["H"],
    periodic: NONE_PERIODIC,
    frames: Array.from({ length: 180 }, () => [[4, 5, 5]]),
  });
  const replay = { ...memoryReplay(source.frames, source.structure), gzip: true };
  const resident = vi.spyOn(replay, "withResident");
  const replayed = vi.spyOn(replay, "withFrames");
  const replies: RunReply[] = [];
  const driver = new RunDriver({
    read: 1,
    search: source.search,
    pool: workerPool(1, () => workerOf(source.search)).compilation,
    post: (reply) => replies.push(reply),
  });
  driver.open({
    kind: "run-open",
    setup: {
      config: source.config,
      labels: {},
      vectors: undefined,
      tuning: options,
      configRevision: 1,
      styleRevision: 1,
    },
    first: source.frames[0],
    structure: source.structure,
    replay,
  });
  driver.frames(source.frames.slice(1, 160), { progress: 160 / 180, consumed: 160 });
  try {
    await vi.waitFor(() => expect(resident).toHaveBeenCalled());
    expect(replayed).not.toHaveBeenCalled();
    driver.prioritize(145, true);
    const sought = () => replies.find((reply) => reply.kind === "run-range" && reply.from === 145);
    await vi.waitFor(() => expect(sought()).toMatchObject({ to: 146 }));
    expect(replayed).toHaveBeenCalled();
    expect(replies.some(({ kind }) => kind === "run-read-ended")).toBe(false);
  } finally {
    driver.frames(source.frames.slice(160), { progress: 1, consumed: 180 });
    await driver.end(null);
  }
});

it("keeps hidden-at-load rules and publishes the completing rules of an out-of-box site", async () => {
  const original = sourceOf({
    config: {
      cell: { periodic: [false, false, false], whole_molecules: false, box: { a: [0, 1] } },
      motion: { keep_centered: false },
      bonds: [
        { a: "O", b: "H", min: 0, max: 1.7, complete: "ends" },
        { a: "O", b: "H", min: 0, max: 1.8, complete: "ends" },
      ],
    },
    elements: ["O", "H"],
    periodic: NONE_PERIODIC,
    frames: [
      [
        [9.6, 5, 5],
        [11, 5, 5],
      ],
      [
        [9.6, 5, 5],
        [9.9, 5, 5],
      ],
      [
        [9.6, 5, 5],
        [11, 5, 5],
      ],
    ],
  });
  const compile = async (visible: boolean) => {
    const config = {
      ...original.config,
      bonds: original.config.bonds.map((rule) => ({ ...rule, visible })),
      elements: {
        H: { visible, representation: visible ? null : "hidden", color: null, radius: null, material: null },
      },
    };
    const ranges: RunRange[] = [];
    const driver = new RunDriver({
      read: 1,
      search: original.search,
      pool: workerPool(1, () => workerOf(original.search)).compilation,
      post(reply) {
        if (reply.kind === "run-failed") throw new Error(reply.message);
        if (reply.kind === "run-range") ranges.push(reply);
      },
    });
    driver.open({
      kind: "run-open",
      setup: {
        config,
        labels: {},
        vectors: undefined,
        tuning: { ...options, debounce: 0 },
        configRevision: 0,
        styleRevision: 0,
      },
      first: original.frames[0],
      structure: original.structure,
      replay: memoryReplay(original.frames, original.structure),
    });
    driver.frames(original.frames.slice(1), { progress: 1, consumed: null });
    await driver.end(null);
    return ranges;
  };
  const visible = await compile(true);
  expect(await compile(false)).toEqual(visible);
  const store = new ExactStore(visible[0].header, new DrawingStore());
  const first = unpackDelta(store, store.adopt(visible[0]));
  expect(first.bonds).toHaveLength(2);
  const partner = first.atoms.find(({ record }) => record.key === "1@0,0,0")!;
  expect([...writesOf(partner.writes)][0].payload.bringers).toEqual({ bonds: [0, 1], polyhedra: [], shell: false });
  const placed = first.atoms.find(({ record }) => record.key === "0@0,0,0")!;
  expect([...writesOf(placed.writes)][0].payload.bringers).toBeUndefined();
  const nextPartner = first.atoms.find(({ record }) => record.key === "1@0,0,0")!;
  const writes = [...writesOf(nextPartner.writes)];
  expect(writes.map(({ start, end, payload }) => ({ start, end, bringers: payload.bringers }))).toEqual([
    { start: 0, end: 1, bringers: { bonds: [0, 1], polyhedra: [], shell: false } },
    { start: 1, end: 2, bringers: undefined },
    { start: 2, end: 3, bringers: { bonds: [0, 1], polyhedra: [], shell: false } },
  ]);
});

it("publishes an available range while an earlier worker is still compiling", async () => {
  const replies: RunReply[] = [];
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  const source = {
    ...walk,
    frames: Array.from({ length: 4 }, (_, i) =>
      walk.frames.map((frame) => ({ ...frame, index: frame.index + i * walk.frames.length })),
    ).flat(),
  };
  const driver = new RunDriver({
    read: 1,
    search: source.search,
    pool: {
      lanes: 2,
      search: (setup, slice) => searchSlice(setup, slice, source.search),
      async run(setup, input) {
        if (input.from === 0) await delayed;
        return compileInline({ setup, input }, source.search);
      },
    },
    post: (reply) => {
      replies.push(reply);
      if (reply.kind === "run-range" && reply.from > 0) release();
    },
  });
  const setup = {
    config: source.config,
    labels: {},
    vectors: undefined,
    tuning: { ...options, debounce: 0 },
    configRevision: 1,
    styleRevision: 1,
  };
  driver.open({
    kind: "run-open",
    setup,
    first: source.frames[0],
    structure: source.structure,
    replay: memoryReplay(source.frames, source.structure),
  });
  driver.frames(source.frames.slice(1), { progress: 1, consumed: null });
  await driver.end(null);
  expect(replies[1]).toMatchObject({ kind: "run-frames-decoded", from: 0, to: 1 });
  const ranges = replies.filter((reply) => reply.kind === "run-range");
  expect(ranges).toHaveLength(2);
  expect(ranges[0].from).toBeGreaterThan(0);
  expect(ranges[0].to).toBe(source.frames.length);
  expect(ranges[1]).toMatchObject({ from: 0, to: ranges[0].from });
  expect(replies.at(-1)).toMatchObject({ kind: "run-settled", tags: { frames: source.frames.length } });

  const mark = replies.length;
  await driver.edit({
    ...setup,
    kind: "run-edit",

    base: 1,
    configRevision: 2,
    shownFrame: 100,
    config: { ...setup.config, bonds: setup.config.bonds.map((rule) => ({ ...rule, max_distance: 2 })) },
  });
  expect(replies[mark]).toMatchObject({ kind: "run-range", from: 100, to: 101, tags: { configRevision: 2 } });
  expect(replies.at(-1)).toMatchObject({ kind: "run-edited", tags: { frames: source.frames.length } });
});

it("searches every frame once per revision, including the shared overlaps", async () => {
  const counts = [0, 0];
  const previews: number[] = [];
  let wave = 0;
  const native = fastatomsSearch();
  const search = {
    ...native,
    batch: vi.fn((input: Parameters<NonNullable<typeof native.batch>>[0]) => {
      counts[wave] += input.cells.length / 9;
      return native.batch!(input);
    }),
  };
  const { frames, structure, config } = walk;
  const pool = workerPool(4, () => workerOf(search, native)).compilation;
  const provisional = vi.spyOn(pool, "provisional");
  const driver = new RunDriver({
    read: 1,
    search,
    pool,
    post(reply) {
      if (reply.kind === "run-provisional") previews.push(reply.from);
      if (reply.kind === "run-failed" || reply.kind === "run-edit-rejected") throw new Error(JSON.stringify(reply));
    },
  });
  const setup = { config, labels: {}, vectors: undefined, tuning: options, configRevision: 1, styleRevision: 1 };
  driver.open({ kind: "run-open", setup, first: frames[0], structure, replay: memoryReplay(frames, structure) });
  for (let k = 1; k < frames.length; k += 9)
    driver.frames(frames.slice(k, k + 9), { progress: (k + 9) / frames.length, consumed: null });
  await driver.end(null);
  wave++;
  const firstEditSearch = search.batch.mock.calls.length;
  await driver.edit({ ...setup, kind: "run-edit", base: 1, configRevision: 2, shownFrame: 55 });
  expect(provisional.mock.invocationCallOrder[0]).toBeLessThan(search.batch.mock.invocationCallOrder[firstEditSearch]);
  expect(provisional.mock.calls[0][0].options.frameOne).toBeUndefined();
  expect(counts).toEqual([frames.length, frames.length]);
  expect(previews).toEqual([55]);
});

it("joins paced pieces to the same exact run as the single publication", async () => {
  const { frames, search, ...source } = walk;
  const setup = { source, options: { ...options, pageMasks: true }, head: frames[0] };
  const rows = await searchSlice(setup, { frames: [...frames] }, search);
  const input = { from: 0, to: frames.length, rows, endOfFile: true };
  const whole = await compileInline({ setup, input }, search);
  const expected = new RunStore(whole.header);
  expected.apply(unpackRanges()(whole.delta, whole.publisher), null, true);
  const paced = new RunStore(whole.header);
  let through = 0;
  const unpack = unpackRanges();
  await compileInline({ setup, input }, search, {
    publish({ from, to, delta, publisher }) {
      expect(from).toBe(through);
      expect(to - from).toBeLessThanOrEqual(source.config.motion.window);
      const { starts, ends, offsets } = delta.atoms.paint!;
      const length = offsets.at(-1)!;
      expect(starts.subarray(0, length).every((start, index) => from <= start && ends[index] <= to)).toBe(true);
      paced.apply(unpack(delta, publisher), null, true);
      through = to;
    },
  });
  expect(through).toBe(frames.length);
  const expectedRun = expected.view();
  const pacedRun = paced.view();
  for (const name of COLLECTIONS)
    expect([...pacedRun[name]].sort(compareKey), name).toEqual([...expectedRun[name]].sort(compareKey));
  expect(pacedRun.lattice).toEqual(expectedRun.lattice);
  expect(pacedRun.origin).toEqual(expectedRun.origin);
  expect(pacedRun.translation).toEqual(expectedRun.translation);
  expect(pacedRun.warnings).toEqual(expectedRun.warnings);
});
