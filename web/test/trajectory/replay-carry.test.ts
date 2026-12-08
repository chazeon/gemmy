import { gzipSync } from "node:zlib";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { parseSceneConfig } from "@/build/config/config";
import { inlineCompilation } from "@/build/motion/compile-pool";
import { inlineExecutor } from "@/build/motion/pool";
import { RunRead } from "@/build/motion/run-read";
import { decodeIndexedBatches } from "@/build/trajectory/frame-replay";
import { TextFrameSource } from "@/build/trajectory/frame-source";
import { ImageEvents } from "@/build/trajectory/image-events";
import { type ReadInput, TrajectoryRead } from "@/build/trajectory/read-job";
import { ReadReplay, type RunReplay } from "@/build/trajectory/read-replay";
import { REPLAY_BYTES, ReplayBudget } from "@/build/trajectory/replay-budget";
import { type Frame } from "@/core/model/frames";
import { GzipRestarter } from "@/read/gzip/restarter";
import { openSource } from "@/read/gzip/source";
import { createDecoder } from "@/read/structure/decode";
import { initStructureReader } from "@/read/structure/fastatoms";
import { handoffOf } from "@/read/structure/head";
import { normalizationChoices } from "@/read/structure/normalize/normalize";
import { type Structure } from "@/read/structure/structure";
import { bruteSearch } from "../support/run-frames";
import { pageHead } from "../support/trajectory-read";
import { DUMP_OPTIONS } from "../support/trajectory-text";

vi.mock("@/read/gzip/module", async (importOriginal) => {
  const module = await importOriginal<typeof import("@/read/gzip/module")>();
  const address = new URL("../../vendor/gzindex/gzindex.mjs", import.meta.url).href;
  return { ...module, gzipModule: () => module.gzipModule(address) };
});

beforeAll(initStructureReader);
// These cases exercise the cold index path, including when the small fixture would fit in the cache.
beforeEach(() => {
  vi.spyOn(ReplayBudget.prototype, "keep").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const STEPS = [0.25, 0.625, 0, 0.375, 0.75, 0.125, 0.25, 0.25, 0.7499999999999999];
const DUMP = STEPS.map(
  (x, k) =>
    `ITEM: TIMESTEP\n${k}\nITEM: NUMBER OF ATOMS\n1\nITEM: BOX BOUNDS pp pp pp\n0 1\n0 1\n0 1\nITEM: ATOMS id type xs ys zs\n1 1 ${x} 0 0\n`,
).join("");

async function readCarry(
  kind: string,
  {
    makeReplayDecoder,
    checkpoint,
    ended,
    text = DUMP,
    closed,
    file,
  }: {
    makeReplayDecoder?: ReadInput["makeReplayDecoder"];
    checkpoint?: ReadInput["checkpoint"];
    ended?: (error: string | null) => void;
    text?: string;
    closed?: () => void;
    file?: Blob;
  } = {},
) {
  const bytes = new TextEncoder().encode(text);
  file ??= new Blob([kind === "gzip" ? gzipSync(bytes) : bytes]);
  const head = await pageHead(file, DUMP_OPTIONS);
  const input = await openSource(file);
  if (!input.seekable && closed !== undefined) {
    const stream = input.stream;
    vi.spyOn(input, "stream").mockImplementation(async function* () {
      try {
        yield* stream();
      } finally {
        closed();
      }
    });
  }
  const source = new TextFrameSource(DUMP_OPTIONS.fileName, file, input, handoffOf(head));
  const live: Frame[] = [];
  let replay!: RunReplay;
  let structure!: Structure;
  const executor = inlineExecutor();
  const read = new TrajectoryRead({
    source,
    context: {
      options: DUMP_OPTIONS,
      binary: null,
      choices: normalizationChoices({ cell: {}, input: { convention: null }, bonds: [] }),
    },
    makeDecoder: createDecoder,
    makeReplayDecoder,
    checkpoint,
    executor,
    native: {
      opened(frame, opened, index) {
        structure = opened;
        live.push(frame);
        replay = index;
      },
      frames({ frames }) {
        live.push(...frames);
      },
      async installed() {},
      async ended(error) {
        if (ended === undefined) expect(error).toBeNull();
        else ended(error);
      },
    },
    post() {},
    // The ramp cuts the first six steps alone and the half-cell pair together.
    batchBytes: 285,
  });
  await read.run();
  return { live, replay, structure, source };
}

it.each(["gzip", "plain text"])("cold %s replay preserves the live carry at a half-cell crossing", async (kind) => {
  const { live, replay } = await readCarry(kind);
  const first = STEPS.length - 2;
  const last = STEPS.length;
  expect(live.slice(first - 1).map(({ positions }) => positions.imageFlags[0])).toEqual([2, 2, 2]);
  const restored: Frame[] = [];
  if (kind === "gzip") {
    for await (const batch of replay.batches(first, last)) restored.push(...batch);
  } else {
    // Use the file-backed path even though the small prefix is also cached.
    const index = await replay.indexed(first, last);
    if (!("batches" in index)) throw new Error("Expected the file-backed replay");
    const { offsets, frames, cells } = index.images;
    const decoder = await createDecoder(replay.reader.decode);
    try {
      const settings = {
        decoder,
        context: replay.reader.context,
        events: new ImageEvents(offsets, frames, cells),
        absoluteFlags: true,
      };
      for await (const batch of decodeIndexedBatches(index.batches, settings)) restored.push(...batch);
    } finally {
      decoder.close();
    }
  }
  expect(restored.map(({ positions }) => positions.imageFlags[0])).toEqual([2, 2]);
  expect(restored).toEqual(live.slice(first, last));
});

it("reads and cold-seeks frames in the second gzip member, including a split frame", async () => {
  const cut = DUMP.indexOf("1 1 0.375") + 6;
  const first = gzipSync(DUMP.slice(0, cut));
  const second = gzipSync(DUMP.slice(cut));
  const { live, replay } = await readCarry("gzip", {
    file: new Blob([first, second]),
  });
  const plain = await readCarry("plain text");
  expect(live).toEqual(plain.live);
  const restored: Frame[] = [];
  for await (const batch of replay.batches(3, STEPS.length)) restored.push(...batch);
  expect(restored).toEqual(plain.live.slice(3));
});

it("cancels an active gzip replay and disposes its decoder before the next replay", async () => {
  const started: number[] = [];
  const closed: number[] = [];
  const waiting: (() => void)[] = [];
  let opened = 0;
  const { replay } = await readCarry("gzip", {
    makeReplayDecoder: async (setup) => {
      const decoder = await createDecoder(setup);
      const id = opened++;
      return {
        async decode(batch, lean) {
          started.push(id);
          if (id === 0) await new Promise<void>((resolve) => waiting.push(resolve));
          return decoder.decode(batch, lean);
        },
        close() {
          closed.push(id);
          decoder.close();
          waiting[id]?.();
        },
      };
    },
  });
  const abort = new AbortController();
  const task = replay.withFrames({ from: 7, to: 9 }, abort.signal, (frames) => frames);
  void task.catch(() => {});
  try {
    await vi.waitFor(() => expect(started).toEqual([0]));
    abort.abort();
    await vi.waitFor(() => expect(closed).toEqual([0]));
    await expect(task).rejects.toMatchObject({ name: "AbortError" });
    await expect(replay.withFrames({ from: 7, to: 9 }, undefined, (frames) => frames)).resolves.toHaveLength(2);
    expect(closed).toEqual([0, 1]);
  } finally {
    waiting[0]?.();
  }
});

it.each(["normalization", "opening"])("closes the gzip scan when %s fails", async (stage) => {
  const dispose = vi.fn();
  let failure: string | null = null;
  let closedAtEnd = 0;
  try {
    const { live, replay } = await readCarry("gzip", {
      closed: dispose,
      text: DUMP.replace("1 1 0.7499999999999999", "2 1 0.7499999999999999") + DUMP,
      async checkpoint(point) {
        if (stage === "opening" && point === "first") throw new Error("opening stopped");
      },
      ended(error) {
        failure = error;
        closedAtEnd = dispose.mock.calls.length;
      },
    });
    expect(failure).toMatch(stage === "opening" ? /opening stopped/ : /frame 9/);
    expect(closedAtEnd).toBe(1);
    if (stage === "normalization") {
      const retained: Frame[] = [];
      for await (const batch of replay.batches(5, 8)) retained.push(...batch);
      expect(retained).toEqual(live.slice(5, 8));
    }
  } finally {
    dispose.mockReset();
  }
});

it.each([false, true])("holds gzip replay through lane consumption and window delivery (split: %s)", async (split) => {
  const { live, replay, structure } = await readCarry("gzip");
  let reserved = 0;
  const reserve = ReplayBudget.prototype.reserve;
  const observe = vi.spyOn(ReplayBudget.prototype, "reserve").mockImplementation(function (
    this: ReplayBudget,
    work,
    signal,
  ) {
    let charged = 0;
    return reserve
      .call(
        this,
        () => {
          const plan = typeof work === "number" ? { bytes: work, cold: true } : work();
          return {
            ...plan,
            start() {
              plan.start?.();
              charged = plan.bytes;
              reserved += charged;
            },
          };
        },
        signal,
      )
      .then((release) => {
        return () => {
          reserved -= charged;
          release();
        };
      });
  });
  const chunks = split
    ? vi.spyOn(replay, "chunks").mockImplementation(function* ({ from, to }) {
        const middle = from + 3;
        if (middle < to) {
          yield { from, to: middle };
          yield { from: middle, to };
        } else yield { from, to };
      })
    : undefined;
  const sent: { first: number; last: number; native: number; reserved: number }[] = [];
  const consumed: number[] = [];
  const compilation = inlineCompilation(bruteSearch());
  const run = new RunRead({
    read: 1,
    setup: {
      config: parseSceneConfig({}),
      labels: {},
      vectors: undefined,
      tuning: { hysteresis: 0, debounce: 0 },
      configRevision: 1,
      styleRevision: 1,
    },
    search: bruteSearch(),
    pool: {
      ...compilation,
      async search(setup, slice, dispatch) {
        consumed.push(reserved);
        return compilation.search(setup, slice, dispatch);
      },
    },
    requestFrames: ({ id }) => run.receive({ kind: "run-cached-frames", id, frames: [] }),
    post(reply, transfer) {
      if (reply.kind !== "window-reply") return;
      const delivered = structuredClone(reply, { transfer });
      sent.push({ first: delivered.first, last: delivered.last, native: delivered.native!.length, reserved });
    },
  });
  try {
    run.sink.opened(live[0], structure, replay);
    run.sink.frames({ frames: live.slice(1), progress: 1, consumed: null });
    await run.sink.ended(null);
    run.receive({ kind: "window-request", center: 5, run: 1 });
    await vi.waitFor(() => expect(sent).toHaveLength(split ? 2 : 1));
    expect(sent.map(({ first, last }) => [first, last])).toEqual(
      split
        ? [
            [0, 3],
            [3, live.length],
          ]
        : [[0, live.length]],
    );
    expect(sent.reduce((total, { native }) => total + native, 0)).toBe(live.length);
    for (const packet of sent) expect(packet.reserved).toBeGreaterThan(0);
    expect(consumed.length).toBeGreaterThan(0);
    for (const bytes of consumed) expect(bytes).toBeGreaterThan(0);
    await vi.waitFor(() => expect(reserved).toBe(0));
  } finally {
    chunks?.mockRestore();
    observe.mockRestore();
  }
});

it("only charges a padded live batch to ranges that replay it", async () => {
  const { live, replay, source } = await readCarry("gzip");
  const { decode, context } = replay.reader;
  const index = new ReadReplay({
    source,
    context: { ...context, atoms: { ...context.atoms, count: 100_000 } },
    decode,
    head: live[0],
    openDecoder: () => createDecoder(decode),
  });
  const range = { from: 0, to: 129 };
  for (let k = 1; k < 194; k++) {
    const frame = { ...live[1], index: k };
    const state = { last: frame, lastExact: live[0] };
    index.add([frame], state, { independent: true, bytes: k === 193 ? 112 * 1024 * 1024 : 256 });
  }
  expect([...index.chunks(range)]).toEqual([range]);
  const crossing = [...index.chunks({ from: 193, to: 194 })];
  expect(crossing).toEqual([{ from: 193, to: 194 }]);
});

it("recovers a batch whose raw text alone exceeds the replay budget", async () => {
  const add = ReadReplay.prototype.add;
  const oversized = vi.spyOn(ReadReplay.prototype, "add").mockImplementation(function (
    this: ReadReplay,
    frames,
    state,
    batch,
  ) {
    add.call(this, frames, state, { ...batch, bytes: frames[0].index === 6 ? REPLAY_BYTES : batch.bytes });
  });
  try {
    const { live, replay } = await readCarry("gzip");
    const picked = { from: 6, to: 9 };
    expect(await replay.withFrames(picked, undefined, (frames) => frames)).toEqual(live.slice(6));
  } finally {
    oversized.mockRestore();
  }
});

it("bounds the retained carry for a long 100,000-atom trajectory", async () => {
  const { live, replay, source } = await readCarry("gzip");
  const { decode, context } = replay.reader;
  const head = {
    ...live[0],
    positions: { fractions: new Float32Array(300_000), imageFlags: new Int32Array(300_000) },
  };
  const index = new ReadReplay({ source, context, decode, head, openDecoder: () => createDecoder(decode) });
  for (let k = 1; k < 100_000; k++) {
    const frame = { ...head, index: k };
    index.add([frame], { last: frame, lastExact: head }, { independent: true, bytes: 256 });
  }
  // biome-ignore lint/complexity/useLiteralKeys: inspect the private carry budget without adding a public accessor to ReadReplay.
  const retained = index["gzipIndex"]!.retainedBytes;
  expect(retained).toBeLessThanOrEqual(64 * 1024 * 1024);
});

it("inflates adjacent recorded batches through a single restart", async () => {
  const { live, replay } = await readCarry("gzip");
  const restart = vi.spyOn(GzipRestarter.prototype, "start");
  try {
    expect(await replay.withFrames({ from: 1, to: live.length }, undefined, (frames) => frames)).toEqual(live.slice(1));
    expect(restart).toHaveBeenCalledTimes(1);
  } finally {
    restart.mockRestore();
  }
});

it("charges the padded parser input alongside a later batch's decoded frames", async () => {
  const padded = 25 * 1024 * 1024;
  const add = ReadReplay.prototype.add;
  const large = vi.spyOn(ReadReplay.prototype, "add").mockImplementation(function (
    this: ReadReplay,
    frames,
    state,
    batch,
  ) {
    add.call(this, frames, state, { ...batch, bytes: frames[0].index === 1 ? padded : batch.bytes });
  });
  const reserve = vi.spyOn(ReplayBudget.prototype, "reserve");
  try {
    const { live, replay } = await readCarry("gzip");
    reserve.mockClear();
    await replay.withFrames({ from: 1, to: live.length }, undefined, () => undefined);
    // The inflating bytes, parser scratch and WASM input are distinct before the decode returns.
    const [work] = reserve.mock.calls[0];
    expect(typeof work === "number" ? work : work().bytes).toBeGreaterThan(3 * padded);
  } finally {
    reserve.mockRestore();
    large.mockRestore();
  }
});

it("replays an evicted stretch losslessly alongside resident frames and keeps it for the next seek", async () => {
  vi.mocked(ReplayBudget.prototype.keep).mockRestore();
  const { live, replay } = await readCarry("gzip");
  // biome-ignore lint/complexity/useLiteralKeys: apply pressure to the actual replay budget without adding a production test hook.
  const budget = (replay as ReadReplay)["gzipBudget"]!;
  replay.prioritize(7);
  const threeFrames = (3 * budget.resident.bytes) / live.length;
  const release = await budget.reserve(REPLAY_BYTES - threeFrames);
  try {
    expect(budget.resident.has(6, 9)).toBe(true);
    expect(budget.resident.has(4, 5)).toBe(false);
  } finally {
    release();
  }
  const restart = vi.spyOn(GzipRestarter.prototype, "start");
  const range = { from: 4, to: 9 };
  expect(await replay.withFrames(range, undefined, (frames) => frames)).toEqual(live.slice(4));
  expect(restart).toHaveBeenCalledOnce();
  restart.mockClear();
  expect(await replay.withFrames(range, undefined, (frames) => frames)).toEqual(live.slice(4));
  expect(restart).not.toHaveBeenCalled();
});

it("dispatches the resident gzip preview before the exact search wave", async () => {
  vi.mocked(ReplayBudget.prototype.keep).mockRestore();
  const { live, replay, structure } = await readCarry("gzip");
  const config = parseSceneConfig({});
  const setup = {
    config,
    labels: {},
    vectors: undefined,
    tuning: { hysteresis: 0, debounce: 0 },
    configRevision: 1,
    styleRevision: 1,
  };
  const search = bruteSearch();
  const compilation = inlineCompilation(search);
  const searchExact = vi.fn(compilation.search);
  let releasePreview!: () => void;
  const previewReady = new Promise<void>((resolve) => {
    releasePreview = resolve;
  });
  const provisional = vi.fn<NonNullable<typeof compilation.provisional>>(async (...args) => {
    await previewReady;
    return compilation.provisional!(...args);
  });
  const run = new RunRead({
    read: 1,
    setup,
    search,
    pool: { ...compilation, search: searchExact, provisional },
    post() {},
  });
  run.sink.opened(live[0], structure, replay);
  await run.sink.frames({ frames: live.slice(1), progress: 1, consumed: null });
  await run.sink.ended(null);
  searchExact.mockClear();
  const edited = run.driver.edit({ ...setup, kind: "run-edit", base: 1, shownFrame: 7, configRevision: 2 });
  try {
    expect(provisional).toHaveBeenCalledOnce();
    expect(provisional.mock.calls[0][1]).toEqual({ frames: [live[7]] });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(searchExact).not.toHaveBeenCalled();
  } finally {
    releasePreview();
    await edited;
  }
});

it("leaves automatic cold gzip searches off the live read path", async () => {
  const { live, replay, structure } = await readCarry("gzip", { text: DUMP.repeat(16) });
  const search = bruteSearch();
  const compilation = inlineCompilation(search);
  const exact = vi.fn(compilation.run);
  const cold = vi.spyOn(replay, "withFrames");
  const run = new RunRead({
    read: 1,
    setup: {
      config: parseSceneConfig({}),
      labels: {},
      vectors: undefined,
      tuning: { hysteresis: 0, debounce: 0 },
      configRevision: 1,
      styleRevision: 1,
    },
    search,
    pool: { ...compilation, run: exact },
    post() {},
  });
  run.sink.opened(live[0], structure, replay);
  await run.sink.frames({ frames: live.slice(1), progress: 1, consumed: null });
  try {
    expect(exact).toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(cold).not.toHaveBeenCalled();
  } finally {
    await run.sink.ended(null);
  }
  expect(cold).toHaveBeenCalled();
});
