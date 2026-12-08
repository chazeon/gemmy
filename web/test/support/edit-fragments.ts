import { gzipSync } from "node:zlib";
import { expect, vi } from "vitest";
import { PageRun, setupOf } from "@/app/tab/trajectory-run";
import { type SceneConfig } from "@/build/config/config";
import { type RunScene } from "@/build/engine/run-types";
import { sampleRun } from "@/build/engine/sample";
import { compileInline, inlineCompilation } from "@/build/motion/compile-pool";
import { inlineExecutor } from "@/build/motion/pool";
import { type RunRange, type RunReply } from "@/build/motion/run-protocol";
import { RunRead } from "@/build/motion/run-read";
import { TextFrameSource } from "@/build/trajectory/frame-source";
import { type NativeSink, TrajectoryRead } from "@/build/trajectory/read-job";
import { type RunReplay } from "@/build/trajectory/read-replay";
import { type Frame } from "@/core/model/frames";
import { openSource } from "@/read/gzip/source";
import { createDecoder } from "@/read/structure/decode";
import { handoffOf } from "@/read/structure/head";
import { normalizationChoices } from "@/read/structure/normalize/normalize";
import { type Structure } from "@/read/structure/structure";
import { commitSample } from "@/view/draw-data/committed-sample";
import { type RunPublication } from "@/view/draw-data/run-publication";
import { BASE, dumpText, FRAMES } from "./edit-replay";
import { compileRun } from "./oracle/compile-run";
import { pageRunParts } from "./page-run-parts";
import { bruteSearch } from "./run-frames";
import { diffScenes } from "./run-oracle-diff";
import { pageHead } from "./trajectory-read";

const OPTIONS = { fileName: "traj.dump", configTypes: { "1": "Al", "2": "O", "3": "H" } };
const NO_IDS = { bonds: [], polyhedra: [], clusters: [] };

export async function fragmentWorld({
  config = BASE,
  shownFrame = 5,
  frameCount = FRAMES,
  gzip = false,
  hydrogenOffset,
  holdRead,
  holdCompile,
}: {
  config?: SceneConfig;
  shownFrame?: number;
  frameCount?: number;
  gzip?: boolean;
  hydrogenOffset?: (frame: number) => number;
  holdRead?: { after: number; gate: Promise<void> };
  holdCompile?: (revision: number, from: number) => Promise<void> | undefined;
} = {}) {
  const text = dumpText(frameCount, hydrogenOffset);
  const file = new Blob([gzip ? gzipSync(text) : text]);
  const head = await pageHead(file, OPTIONS);
  const source = new TextFrameSource(OPTIONS.fileName, file, await openSource(file), handoffOf(head));
  const native: Frame[] = [];
  const replies: RunReply[] = [];
  const ranges: RunRange[] = [];
  const windows: number[] = [];
  const cacheHits: number[] = [];
  let structure!: Structure;
  let replay: RunReplay | undefined;
  let shown!: RunPublication;
  let target = shownFrame;
  let settled = false;
  const search = bruteSearch();
  const inputs = (config: SceneConfig) => ({ config, labels: {}, vectors: undefined, ids: NO_IDS });
  const page = new PageRun({
    ...pageRunParts(head.structure, inputs(config)),
    read: 1,
    revision: 1,
    shownFrame: () => target,
    targetFrame: () => target,
    prioritize: (frame, seek) => reader.receive({ kind: "run-priority", frame, seek }),
    show: (publication) => {
      shown = publication;
    },
    onEvent: (event) => {
      if (event.kind === "settled") settled = true;
    },
  });
  const compilation = inlineCompilation(search);
  const reader = new RunRead({
    read: 1,
    setup: setupOf(inputs(config), 1),
    search,
    requestFrames({ id, first, last }) {
      const frames = page.cachedFrames(first, last);
      cacheHits.push(...frames.map(({ index }) => index));
      for (const frame of frames) expect(frame.positions).toEqual(native[frame.index].positions);
      reader.receive({ kind: "run-cached-frames", id, frames });
    },
    pool: {
      ...compilation,
      lanes: 3,
      async run(setup, input, dispatch) {
        if (holdCompile === undefined) return compilation.run(setup, input, dispatch);
        await holdCompile(dispatch.tags!.configRevision, input.from);
        dispatch.signal.throwIfAborted();
        return compileInline({ setup, input }, search);
      },
    },
    post(message, transfer) {
      if (message.kind === "window-reply") {
        windows.push(structuredClone(message, { transfer }).center);
        return;
      }
      if (message.kind === "window-error") throw new Error(message.message);
      const reply = structuredClone(message, { transfer });
      replies.push(reply);
      if (reply.kind === "run-range") ranges.push(reply);
      page.receive(reply);
    },
  });
  const sink: NativeSink = {
    opened(frame, opened, indexed) {
      native.push(frame);
      structure = opened;
      replay = indexed;
      reader.sink.opened(frame, opened, replay);
    },
    async frames(batch) {
      native.push(...batch.frames);
      await reader.sink.frames(batch);
      if (holdRead !== undefined && native.length >= holdRead.after) await holdRead.gate;
    },
    ended: (error) => reader.sink.ended(error),
    installed: (frames) => reader.sink.installed(frames),
  };
  const reading = new TrajectoryRead({
    source,
    context: {
      options: OPTIONS,
      binary: null,
      choices: {
        ...normalizationChoices({ cell: {}, input: { convention: null }, bonds: [] }),
        periodic: head.structure.pbc,
      },
    },
    makeDecoder: createDecoder,
    executor: inlineExecutor(),
    native: sink,
    batchBytes: 6 * (text.length / frameCount),
    post: () => {},
  }).run();
  const edit = (config: SceneConfig, masked = () => {}) => {
    page.requestVisibility(inputs(config));
    masked();
    const message = page.edit(inputs(config));
    if (message !== null) reader.receive({ kind: "run-edit", ...message });
    return message;
  };
  const settle = async () => {
    await reading;
    await vi.waitFor(() => expect(settled).toBe(true));
  };
  const sample = (frame: number) => {
    target = frame;
    page.presentAt(frame);
    return { k: frame, alphaEff: 0, topologyRevision: shown.topologyRevision, styleRevision: shown.styleRevision };
  };
  const oracle = (config: SceneConfig): RunScene =>
    compileRun(
      { structure, config, frames: native, search, labels: {}, vectors: undefined },
      { ...config.motion, history: true },
    );
  const compare = async (config: SceneConfig, first = 0, last = frameCount) => {
    const expected = oracle(config);
    for (let k = first; k < last; k++) {
      await vi.waitFor(
        () => {
          const pose = sample(k);
          const selected = shown.exactSample!(k);
          expect(selected.k).toBe(k);
          expect(selected.recordsK ?? k).toBe(k);
          const actual = commitSample(shown, pose).document;
          expect(diffScenes(actual, sampleRun(expected, shown.store.frames, pose), k)).toBeNull();
        },
        { interval: 1 },
      );
    }
    sample(shownFrame);
  };
  return {
    page,
    reader,
    ranges,
    replies,
    native,
    replay: () => replay,
    windows,
    cacheHits,
    edit,
    settle,
    compare,
    oracle,
    sample,
    shown: () => shown,
  };
}
