import { expect, it, vi } from "vitest";
import { PageRun } from "@/app/tab/trajectory-run";
import { parseSceneConfig } from "@/build/config/config";
import { rangeCandidates } from "@/build/engine/compile-range";
import { runReach } from "@/build/engine/restart-reach";
import { type PreparedFrame } from "@/build/engine/run";
import { compileInline, inlineCompilation } from "@/build/motion/compile-pool";
import { FragmentRows } from "@/build/motion/fragment-rows";
import { RangeDelivery } from "@/build/motion/range-delivery";
import { RunBatches } from "@/build/motion/run-batches";
import { RunDriver } from "@/build/motion/run-driver";
import { type RunEdit, type RunRange, type RunReply } from "@/build/motion/run-protocol";
import { initStructureReader } from "@/read/structure/fastatoms";
import { ExactStore } from "@/view/draw-data/exact-store";
import { type RunPublication } from "@/view/draw-data/run-publication";
import { updateVisibility } from "@/view/draw-data/slot-visibility";
import { exactSourceOf } from "@/view/playback/exact-blocks";
import { compiledDrawing } from "../support/drawing-oracle";
import { DrawingStore } from "../support/drawing-store";
import { exactView } from "../support/exact-inspect";
import { memoryReplay } from "../support/memory-replay";
import { compileRun } from "../support/oracle/compile-run";
import { pageRunParts } from "../support/page-run-parts";
import { driftConfig } from "../support/run-drift";
import { diffRuns } from "../support/run-oracle-diff";
import { NONE_PERIODIC, sourceOf } from "../support/run-oracle-fixtures";

const tuning = { hysteresis: 0.05, debounce: 0 };
const raw = {
  cells: { periodic: [false, false, false], whole_molecules: false },
  motion: { keep_centered: false },
  polyhedra: [],
  bonds: [{ a: "H", b: "H", min: 0, max: 0.9, complete: "none" }],
};
const setup = {
  config: parseSceneConfig(raw),
  labels: {},
  vectors: undefined,
  tuning,
  configRevision: 1,
  styleRevision: 1,
};

it("settles after ten seeks within one extra pre-roll", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  try {
    const run = async (seeks: number[], superseded?: number) => {
      const config = { ...raw, motion: { ...raw.motion, window: 8 } };
      const source = sourceOf({
        config,
        elements: ["H", "H"],
        periodic: NONE_PERIODIC,
        frames: Array.from({ length: 384 }, (_, k) => [
          [4, 5, 5],
          [4.7 + 0.25 * Math.sin(k), 5, 5],
        ]),
      });
      const inline = inlineCompilation(source.search);
      const fragments: number[] = [];
      const ranges: RunRange[] = [];
      let canceled = false;
      let coldReplayCanceled = false;
      let coldReplayStarted = false;
      const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
      const driver = new RunDriver({
        read: 1,
        search: source.search,
        post: (reply) => {
          if (reply.kind === "run-range") ranges.push(reply);
        },
        pool: {
          ...inline,
          lanes: 2,
          async run(compile, input, dispatch) {
            fragments.push(input.from);
            if (input.publisher !== undefined && input.publisher < 0)
              dispatch.signal.addEventListener("abort", () => {
                canceled = true;
              });
            const rows = input.rows as AsyncIterable<PreparedFrame[]>;
            async function* paced() {
              for await (const batch of rows) {
                await wait(batch.length);
                yield batch;
              }
            }
            return inline.run(compile, { ...input, rows: paced() }, dispatch);
          },
        },
      });
      const replay = { ...memoryReplay(source.frames, source.structure), gzip: superseded !== undefined };
      if (superseded !== undefined) {
        const frames = replay.withFrames.bind(replay);
        replay.withFrames = async (range, signal, consume) => {
          if (range.from >= 136 && range.to === 146 && !coldReplayStarted) {
            coldReplayStarted = true;
            const aborted = () => {
              coldReplayCanceled = true;
            };
            signal?.addEventListener("abort", aborted, { once: true });
            await wait(4);
            signal?.removeEventListener("abort", aborted);
          }
          return frames(range, signal, consume);
        };
      }
      const start = performance.now();
      driver.open({
        kind: "run-open",
        setup: { ...setup, config: source.config },
        first: source.frames[0],
        structure: source.structure,
        replay,
      });
      driver.frames(source.frames.slice(1, 165), { progress: 165 / 384, consumed: 165 });
      await vi.advanceTimersByTimeAsync(2);
      for (const frame of seeks) driver.prioritize(frame, true);
      await vi.advanceTimersByTimeAsync(1);
      if (superseded !== undefined) driver.prioritize(superseded, true);
      await vi.advanceTimersByTimeAsync(39);
      driver.frames(source.frames.slice(165), { progress: 1, consumed: 384 });
      const settled = driver.end(null).then(() => performance.now() - start);
      await vi.runAllTimersAsync();
      return {
        elapsed: await settled,
        fragments,
        ranges,
        canceled,
        coldReplayStarted,
        coldReplayCanceled,
        preRoll: runReach(source, { ...tuning, history: true }).lead,
      };
    };
    const baseline = await run([]);
    const seeks = [95, 125, 100, 130, 105, 135, 110, 140, 115, 145];
    const sought = await run(seeks);
    expect(sought.fragments).toEqual(expect.arrayContaining([...baseline.fragments, seeks.at(-1)]));
    expect(sought.fragments).toHaveLength(baseline.fragments.length + 1);
    expect(sought.elapsed).toBeLessThanOrEqual(baseline.elapsed + baseline.preRoll);
    expect(sought.ranges.find(({ from, to }) => from <= 145 && 145 < to)).toMatchObject({ from: 145, to: 146 });
    const superseded = await run([145], 130);
    expect(superseded.fragments).toEqual([baseline.fragments[0], 145, 130, ...baseline.fragments.slice(1)]);
    expect(superseded.canceled).toBe(true);
    expect(superseded.coldReplayStarted).toBe(true);
    expect(superseded.coldReplayCanceled).toBe(true);
    expect(superseded.ranges.filter(({ publisher }) => publisher < 0)).toMatchObject([{ from: 130, to: 131 }]);
    expect(superseded.elapsed).toBeLessThanOrEqual(baseline.elapsed + baseline.preRoll);
    const nearby = await run([5]);
    expect(nearby.fragments).toEqual(baseline.fragments);
  } finally {
    vi.useRealTimers();
  }
});

it("keeps a cold search alive while another exact fragment still reads it", async () => {
  const { source } = harness();
  const [head, row] = rangeCandidates({ source, options: { ...tuning, history: true } })(source.frames.slice(0, 2));
  const rows = new FragmentRows(head, 0);
  const abort = new AbortController();
  let resolve!: (rows: PreparedFrame[]) => void;
  const searched = new Promise<PreparedFrame[]>((done) => {
    resolve = done;
  });
  const find = vi.fn((_first: number, _last: number, _signal: AbortSignal) => searched);
  const superseded = rows.take({ first: 1, last: 2 }, find, abort.signal);
  const current = rows.take({ first: 1, last: 2 }, find, new AbortController().signal);
  abort.abort();
  await expect(superseded).rejects.toHaveProperty("name", "AbortError");
  expect(find).toHaveBeenCalledOnce();
  expect(find.mock.calls[0][2].aborted).toBe(false);
  resolve([row]);
  expect(await current).toEqual([row]);
});

it("starts a later seek fragment after the first singleton completes", async () => {
  const { source } = harness();
  const options = { history: true, ...tuning };
  let finishBodies!: () => void;
  const bodies = new Promise<null>((resolve) => {
    finishBodies = () => resolve(null);
  });
  const singletons: number[] = [];
  const wave = new RunBatches(
    { source, head: source.frames[0], options },
    {
      ...inlineCompilation(source.search),
      lanes: 3,
      async run(_setup, input) {
        if (input.publisher === undefined) return bodies;
        singletons.push(input.from);
        return null;
      },
    },
    {
      cancel: new AbortController(),
      delivery: new RangeDelivery(),
      reach: runReach(source, options),
      input: () => ({ rows: [] }),
      publish: () => {},
      release: () => {},
      tags: { read: 1, configRevision: 1, styleRevision: 1, frames: 350 },
    },
  );
  try {
    wave.advance(350, 600);
    wave.prioritize(150, true);
    await vi.waitFor(() => expect(singletons).toEqual([150]));
    wave.prioritize(330, true);
    await vi.waitFor(() => expect(singletons).toEqual([150, 330]));
  } finally {
    finishBodies();
    await wave.finish(350);
  }
});

it.each([false, true])("limits background assembly until EOF and makes room for explicit seeks (%s)", async (seek) => {
  const { source } = harness();
  const options = { history: true, ...tuning };
  let release!: () => void;
  const gate = new Promise<null>((resolve) => {
    release = () => resolve(null);
  });
  const started: number[] = [];
  const wave = new RunBatches(
    { source, head: source.frames[0], options },
    {
      ...inlineCompilation(source.search),
      lanes: 3,
      async run(_setup, input) {
        started.push(input.from);
        return gate;
      },
    },
    {
      cancel: new AbortController(),
      delivery: new RangeDelivery(),
      reach: runReach(source, options),
      input: () => ({ rows: [] }),
      publish: () => {},
      release: () => {},
      tags: { read: 1, configRevision: 1, styleRevision: 1, frames: 500 },
      liveLanes: 1,
    },
  );
  try {
    wave.advance(500, 600);
    expect(started).toEqual([0]);
    if (seek) {
      wave.prioritize(450, true);
      await vi.waitFor(() => expect(started).toEqual([0, 400]));
    } else {
      const drained = wave.finish(500);
      expect(started).toEqual([0, 200, 400]);
      release();
      await drained;
    }
  } finally {
    release();
    if (seek) await wave.finish(500);
  }
});

function harness() {
  const source = sourceOf({
    config: raw,
    elements: ["H", "H"],
    periodic: NONE_PERIODIC,
    frames: Array.from({ length: 8 }, (_, k) => [
      [4, 5, 5],
      [4.7 + 0.08 * k, 5, 5],
    ]),
  });
  const replies: RunReply[] = [];
  const driver = new RunDriver({ read: 1, search: source.search, post: (reply) => replies.push(reply) });
  const open = () =>
    driver.open({
      kind: "run-open",
      setup,
      first: source.frames[0],
      structure: source.structure,
      replay: memoryReplay(source.frames, source.structure),
    });
  const feed = (first: number, to: number) =>
    driver.frames(source.frames.slice(first, to), { progress: to / source.frames.length, consumed: to });
  const edit = (config: RunEdit["config"], configRevision: number) =>
    driver.edit({ ...setup, kind: "run-edit", config, configRevision, shownFrame: 3, base: 1 });
  const run = (revision: number) => {
    const ranges = replies.filter(
      (reply): reply is RunRange => reply.kind === "run-range" && reply.tags.configRevision === revision,
    );
    const store = new ExactStore(ranges[0].header, new DrawingStore());
    for (const range of ranges) store.adopt(range);
    return compiledDrawing(exactView(store));
  };
  const oracle = (config = setup.config) => compileRun({ ...source, config }, { ...tuning, history: true });
  return { driver, source, open, feed, edit, replies, run, oracle };
}

it("sends decoded frames in file order and compiles the whole one-lane read as one range", async () => {
  const { driver, replies, open, feed, run, oracle } = harness();
  open();
  feed(1, 4);
  feed(4, 8);
  expect(replies.map(({ kind }) => kind)).toEqual([
    "run-opened",
    "run-frames-decoded",
    "run-frames-decoded",
    "run-frames-decoded",
  ]);
  expect(replies[3]).toMatchObject({ from: 4, to: 8, frames: { first: 4, last: 8 }, progress: 1, consumed: 8 });
  const clone = vi.spyOn(globalThis, "structuredClone");
  try {
    await driver.end(null);
    expect(
      clone.mock.calls.filter(([value]) => value && typeof value === "object" && "candidates" in value),
    ).toHaveLength(0);
  } finally {
    clone.mockRestore();
  }
  expect(replies.at(-2)).toMatchObject({ kind: "run-range", from: 0, to: 8, tags: { configRevision: 1 } });
  expect(replies.findIndex(({ kind }) => kind === "run-read-ended")).toBeLessThan(
    replies.findIndex(({ kind }) => kind === "run-settled"),
  );
  expect(replies.find(({ kind }) => kind === "run-read-ended")).toMatchObject({ tags: { frames: 8 } });
  expect(replies.at(-1)).toMatchObject({ kind: "run-settled", tags: { frames: 8 }, error: null });
  expect(diffRuns(run(1), oracle())).toBeNull();
});

it.each([false, true])("compiles a candidate edit against the oracle with read settled = %s", async (settled) => {
  const { driver, replies, open, feed, edit, run, oracle } = harness();
  const config = { ...setup.config, bonds: setup.config.bonds.map((bond) => ({ ...bond, max_distance: 1.5 })) };
  open();
  feed(1, settled ? 8 : 5);
  if (settled) await driver.end(null);
  const mark = replies.length;
  await edit(config, 2);
  if (!settled) {
    feed(5, 8);
    await driver.end(null);
  }
  expect(replies.slice(mark).find(({ kind }) => kind === "run-range")).toMatchObject({
    from: 3,
    to: 4,
    tags: { configRevision: 2 },
  });
  expect(diffRuns(run(2), oracle(config))).toBeNull();
});

it("settles the accepted prefix with the error that stopped the read", async () => {
  const { driver, replies, open, feed } = harness();
  open();
  feed(1, 4);
  await driver.end("could not read frame 5");
  expect(replies.at(-2)).toMatchObject({ kind: "run-range", from: 0, to: 4 });
  expect(replies.at(-1)).toMatchObject({ kind: "run-settled", tags: { frames: 4 }, error: "could not read frame 5" });
});

it("fails before frame 1 without a publication", async () => {
  const { driver, replies } = harness();
  await driver.end("could not read frame 1");
  expect(replies).toEqual([{ kind: "run-failed", message: "could not read frame 1" }]);
});

it("rejects an invalid geometry edit and continues compiling the read", async () => {
  const { driver, replies, open, feed, edit, run, oracle } = harness();
  open();
  feed(1, 4);
  await edit(driftConfig({ select: { shell_of: "5000" } }), 2);
  expect(replies.at(-1)).toMatchObject({
    kind: "run-edit-rejected",
    revision: 2,
    error: expect.stringContaining("does not exist"),
  });
  feed(4, 8);
  await driver.end(null);
  expect(diffRuns(run(1), oracle())).toBeNull();
});

it("drops late ranges from an edit superseded while a lane is compiling", async () => {
  const { source } = harness();
  const replies: RunReply[] = [];
  let release!: () => void;
  let started!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const compiling = new Promise<void>((resolve) => {
    started = resolve;
  });
  const driver = new RunDriver({
    read: 1,
    search: source.search,
    post: (reply) => replies.push(reply),
    pool: {
      ...inlineCompilation(source.search),
      lanes: 2,
      async run(compile, input) {
        if (compile.source.config.bonds[0].max_distance === 1.5) {
          started();
          await gate;
        }
        return compileInline({ setup: compile, input }, source.search);
      },
    },
  });
  driver.open({
    kind: "run-open",
    setup,
    first: source.frames[0],
    structure: source.structure,
    replay: memoryReplay(source.frames, source.structure),
  });
  driver.frames(source.frames.slice(1), { progress: 1, consumed: 8 });
  await driver.end(null);
  const revise = (configRevision: number, max_distance: number) =>
    driver.edit({
      ...setup,
      configRevision,
      shownFrame: 3,
      kind: "run-edit",

      base: configRevision - 1,
      config: { ...setup.config, bonds: setup.config.bonds.map((bond) => ({ ...bond, max_distance })) },
    });
  const before = replies.length;
  const obsolete = revise(2, 1.5);
  await compiling;
  const latest = revise(3, 1.6);
  release();
  await Promise.all([obsolete, latest]);
  expect(replies.slice(before).every((reply) => "tags" in reply && reply.tags.configRevision === 3)).toBe(true);
  expect(replies.at(-1)).toMatchObject({ kind: "run-edited", tags: { configRevision: 3, frames: 8 } });
});

it("replays only the freed frames of the accepted config, with the shown frame first", async () => {
  const { driver, replies, open, feed } = harness();
  open();
  feed(1, 8);
  await driver.end(null);
  const mark = replies.length;
  await driver.edit({
    ...setup,
    kind: "run-edit",

    configRevision: 3,
    base: 1,
    shownFrame: 3,
    restore: [
      { from: 2, to: 4 },
      { from: 6, to: 8 },
    ],
  });
  const ranges = replies.slice(mark).filter((reply): reply is RunRange => reply.kind === "run-range");
  expect(ranges.map(({ from, to }) => [from, to])).toEqual([
    [3, 4],
    [2, 3],
    [6, 8],
  ]);
  expect(replies.at(-1)).toMatchObject({ kind: "run-edited", tags: { configRevision: 3 } });
});

it.each(["exact", "seek"] as const)(
  "draws one provisional frame until %s without adding coverage",
  async (replacement) => {
    await initStructureReader();
    const { driver, replies, open, feed, edit, source } = harness();
    open();
    feed(1, 8);
    await driver.end(null);

    let target = 3;
    const ids = { bonds: [], polyhedra: [], clusters: [] };
    const first = { ...setup, ids };
    const shown: RunPublication[] = [];
    const page = new PageRun({
      ...pageRunParts(source.structure, first),
      read: 1,
      revision: 1,
      show: (publication) => shown.push(publication),
      shownFrame: () => target,
      targetFrame: () => target,
    });
    const installed: number[] = [];
    for (const reply of replies) page.receive(reply);
    const opening = shown[0];
    await vi.waitFor(() => expect(shown.at(-1)?.exactSample?.(target)).toEqual({ k: target, interpolate: true }));
    const before = page.publication;
    const layout = shown.at(-1)!.layout;
    const draw = ({ store, layout, topologyRevision, styleRevision, prepareDraw }: RunPublication, k: number) => {
      prepareDraw?.();
      updateVisibility({ layout, frames: store.frames, sample: { k, topologyRevision, styleRevision, alphaEff: 0 } });
    };
    draw(shown.at(-1)!, target);
    const sourceCoverage = exactSourceOf(before!.store.frames)!;
    const beforeCoverage = sourceCoverage.blocks();
    const config = { ...setup.config, bonds: setup.config.bonds.map((bond) => ({ ...bond, max_distance: 0.92 })) };
    expect(page.edit({ ...first, config })).toMatchObject({ shownFrame: 3 });
    const mark = replies.length;
    await edit(config, 2);

    const messages = replies.slice(mark);
    const preview = messages[0];
    if (preview.kind !== "run-provisional") throw new Error("The provisional frame must arrive first");
    expect(preview).toMatchObject({ from: 3, to: 4, tags: { configRevision: 2 } });
    const { points } = preview.delta;
    expect(points.records.hashes).toEqual([]);
    expect(points.definitions.hashes).toEqual([]);
    expect(points.definitions.values).toHaveLength(2);
    const exact = messages.find((reply) => reply.kind === "run-range" && reply.from === 3);
    expect(preview.delta.bonds.owners).toHaveLength(0);
    expect(exact?.kind === "run-range" && exact.delta.bonds.owners).toHaveLength(1);
    expect(preview.delta.lattice).toEqual(source.frames[3].cell.lattice);
    page.receive(preview, () => installed.push(3));
    const picture = shown.at(-1)!;
    expect(picture.configRevision).toBe(2);
    expect(picture.exactSample?.(target)).toEqual({ k: target, interpolate: false });
    expect(picture.store.sampled(target).points).toHaveLength(2);
    expect(picture.layout).not.toBe(opening.layout);
    expect(layout.source).toBe(before!.store);
    draw(picture, target);
    expect(picture.layout.source).toBe(picture.store);
    expect(picture.layout.slots.some((slot, index) => slot.collection === "bonds" && picture.layout.shown[index])).toBe(
      false,
    );
    expect(page.publication).toBe(before);
    expect(sourceCoverage.blocks()).toBe(beforeCoverage);
    expect(installed).toEqual([]);

    if (replacement === "seek") {
      let finishDraw!: () => void;
      const drawn = new Promise<void>((resolve) => {
        finishDraw = resolve;
      });
      target = 4;
      page.holdSeek({ frame: target, recordsK: picture.exactSample!(3).k }, drawn);
      page.presentAt(target);
      const duringSeek = shown.at(-1)!;
      expect(duringSeek).toBe(before);
      expect(duringSeek.exactSample!(target)).toMatchObject({ k: target, recordsK: 3 });
      page.receive(preview);
      expect(shown.at(-1)).toBe(duringSeek);
      finishDraw();
      await vi.waitFor(() => expect(shown.at(-1)?.exactSample?.(target)).toEqual({ k: target, interpolate: true }));
      expect(shown.at(-1)?.configRevision).toBe(1);
      expect(shown.at(-1)!.layout.source).toBe(before!.store);
    } else {
      for (const reply of messages.slice(1)) page.receive(reply);
      await vi.waitFor(() => expect(page.publication?.configRevision).toBe(2));
      await vi.waitFor(() => {
        expect(shown.at(-1)).not.toBe(picture);
        expect(shown.at(-1)?.configRevision).toBe(2);
      });
      expect(shown.at(-1)!.layout).not.toBe(layout);
      expect(shown.at(-1)!.layout.source).toBe(page.publication!.store);
    }
    page.stop();
  },
);
