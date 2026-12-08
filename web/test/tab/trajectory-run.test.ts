import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { PageRun, type RunEvent, setupOf } from "@/app/tab/trajectory-run";
import { type SceneConfig } from "@/build/config/config";
import { type RunInputs } from "@/build/derived/nodes";
import { sampleRun } from "@/build/engine/sample";
import { readExecutor } from "@/build/motion/pool";
import { type RunRange, type RunReply } from "@/build/motion/run-protocol";
import { RunRead } from "@/build/motion/run-read";
import { errorText } from "@/core/errors";
import { initStructureReader } from "@/read/structure/fastatoms";
import { commitSample } from "@/view/draw-data/committed-sample";
import { type RunPublication } from "@/view/draw-data/run-publication";
import { exactSourceOf } from "@/view/playback/exact-blocks";
import { memoryReplay } from "../support/memory-replay";
import { nodeWorkers } from "../support/node-motion-workers";
import { compileRun } from "../support/oracle/compile-run";
import { pageRunParts } from "../support/page-run-parts";
import { countingSearch, driftConfig, driftSource } from "../support/run-drift";
import { diffScenes } from "../support/run-oracle-diff";

const frames = [0, 1, 2, 3, 4, 5, 6, 7];
const ids = { bonds: ["bond-1"], polyhedra: ["polyhedron-1"], clusters: [] };

function inputsOf(config: SceneConfig): RunInputs {
  return { config, labels: {}, vectors: undefined, ids };
}

const output = join(import.meta.dirname, "..", "..", "test-results");
let bundle: string;
let work: string;
let workers: ReturnType<typeof nodeWorkers>;
const ports: MessagePort[] = [];

beforeAll(async () => {
  mkdirSync(output, { recursive: true });
  work = mkdtempSync(join(output, "motion-lanes-"));
  bundle = join(work, "entry.mjs");
  await build({
    entryPoints: [join(import.meta.dirname, "..", "..", "src", "build", "motion", "entry.ts")],
    outfile: bundle,
    bundle: true,
    platform: "browser",
    format: "esm",
    external: ["node:*"],
  });
});
afterAll(() => rmSync(work, { recursive: true, force: true }));

beforeEach(async () => {
  await initStructureReader();
  workers = nodeWorkers(pathToFileURL(bundle).href);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
    setTimeout(() => callback(performance.now()), 0),
  );
});
afterEach(async () => {
  for (const port of ports.splice(0)) port.close();
  await Promise.all([...workers].map((worker) => worker.terminate()));
  Reflect.deleteProperty(globalThis, "Worker");
  vi.unstubAllGlobals();
});

function harness(beforeShow?: (publication: RunPublication) => void) {
  const config = driftConfig({
    motion: { keep_centered: false },
    bonds: [{ a: "H", b: "H", min: 0, max: 0.9, complete: "none" }],
  });
  const search = countingSearch();
  const source = driftSource(frames, config, search);
  const first = inputsOf(config);
  const events: RunEvent[] = [];
  const replies: RunReply[] = [];
  let shown!: RunPublication;
  let k = 0;
  const page = new PageRun({
    ...pageRunParts(source.structure, first),
    read: 3,
    revision: 1,
    shownFrame: () => k,
    targetFrame: () => k,
    show: (publication) => {
      beforeShow?.(publication);
      shown = publication;
    },
    onEvent: (event) => events.push(event),
  });
  const receive = (reply: RunReply, installed?: (error?: unknown) => void) => {
    replies.push(reply);
    const event = page.receive(reply, installed);
    if (event !== null) events.push(event);
  };
  const executor = readExecutor(3, 1000, {
    connect(port) {
      ports.push(port);
      port.onmessage = ({ data }: MessageEvent<RunRange>) => {
        receive(data, (error) =>
          port.postMessage({ id: data.delivery!, error: error === undefined ? undefined : errorText(error) }),
        );
      };
      return () => {
        port.close();
        ports.splice(ports.indexOf(port), 1);
      };
    },
  });
  const worker = new RunRead({
    read: 3,
    search,
    setup: setupOf(first, 1),
    pool: executor.compilation,
    post(message, transfer) {
      if (message.kind === "window-reply" || message.kind === "window-error") return;
      receive(structuredClone(message, { transfer }));
    },
  });
  const edit = (config: SceneConfig) => {
    const message = page.edit(inputsOf(config));
    if (message !== null) worker.receive({ kind: "run-edit", ...message });
    return message;
  };
  const read = async () => {
    const { sink } = worker;
    sink.opened(source.frames[0], source.structure, memoryReplay(source.frames, source.structure));
    await sink.frames({ frames: source.frames.slice(1), progress: 1, consumed: null });
    await sink.ended(null);
    await vi.waitFor(() => expect(events.at(-1)?.kind).toBe("settled"));
  };
  const compare = (config: SceneConfig) => {
    const oracle = compileRun({ ...source, config }, { ...config.motion, history: true });
    for (k = 0; k < frames.length; k++) {
      page.presentAt(k);
      const { styleRevision, topologyRevision, store } = shown;
      const sample = { k, alphaEff: 0, styleRevision, topologyRevision };
      const actual = commitSample(shown, sample).document;
      const expected = sampleRun(oracle, store.frames, sample);
      expect(diffScenes(actual, expected, k)).toBeNull();
    }
    k = 3;
    page.presentAt(k);
  };
  return { config, page, edit, read, compare, replies, events, shown: () => shown };
}

it("installs a real worker compile on the page and compares the read, eye, paint and geometry edit with the oracle", async () => {
  const { config, page, edit, read, compare, replies, shown } = harness();
  await read();
  expect(ports).toHaveLength(0);
  const before = shown();
  expect(exactSourceOf(before.store.frames)!.blocks()).toEqual([[0, 8]]);
  compare(config);
  const count = replies.length;
  const hidden = { ...config, bonds: config.bonds.map((rule) => ({ ...rule, visible: false })) };
  expect(edit(hidden)).toBeNull();
  compare(hidden);
  expect(shown().layout).toBe(before.layout);
  const painted = {
    ...config,
    bonds: config.bonds.map((rule) => ({ ...rule, color: [0.1, 0.8, 0.1, 1] as [number, number, number, number] })),
  };
  const topology = before.topologyRevision;
  expect(edit(painted)).toBeNull();
  await vi.waitFor(() => expect(shown().styleRevision).toBe(2));
  expect(replies).toHaveLength(count);
  expect(shown().store).not.toBe(before.store);
  expect(shown().store.frames).toBe(before.store.frames);
  expect(shown().topologyRevision).toBe(topology);
  compare(painted);
  const geometry = { ...painted, bonds: painted.bonds.map((rule) => ({ ...rule, max_distance: 1.5 })) };
  expect(edit(geometry)).toMatchObject({ base: 1, configRevision: 3, styleRevision: 2 });
  expect(shown().configRevision).toBe(1);
  await vi.waitFor(() => expect(page.publication?.store.metadata.frameCount).toBe(8));
  await vi.waitFor(() => expect(shown().configRevision).toBe(3));
  await vi.waitFor(() => compare(geometry));
});

it("keeps the installed geometry and edit base after a worker rejection", async () => {
  const { config, edit, read, events, shown } = harness();
  await read();
  const before = shown();
  expect(edit({ ...config, detection: { ...config.detection, tolerance: 0.3 } })).toBeNull();
  expect(edit({ ...config, select: { ...config.select, shell_of: "99" } })).toMatchObject({ configRevision: 2 });
  expect(events.at(-1)).toMatchObject({ kind: "rejected" });
  expect(shown()).toBe(before);
  expect(edit({ ...config, motion: { ...config.motion, hysteresis: 0.2 } })).toMatchObject({
    base: 1,
    configRevision: 3,
  });
});

it("rejects a focused edit when showing its layout throws and installs the next edit", async () => {
  const { config, page, edit, read, events, replies, shown } = harness((publication) => {
    if (publication.configRevision === 2) throw new Error("Could not show the focused layout");
  });
  await read();
  const change = (distance: number) => ({
    ...config,
    bonds: config.bonds.map((rule) => ({ ...rule, max_distance: distance })),
  });
  expect(edit(change(1.5))?.configRevision).toBe(2);
  await vi.waitFor(() =>
    expect(events.at(-1)).toEqual({ kind: "rejected", error: "Could not show the focused layout" }),
  );
  expect(replies).toContainEqual(expect.objectContaining({ kind: "run-edit-rejected", revision: 2 }));
  expect(page.generation).toBe(1);
  await vi.waitFor(() => expect(shown().configRevision).toBe(1));
  expect(edit(change(1.7))?.configRevision).toBe(3);
  await vi.waitFor(() =>
    expect(replies).toContainEqual(
      expect.objectContaining({
        kind: "run-edited",
        tags: expect.objectContaining({ configRevision: 3, frames: frames.length }),
      }),
    ),
  );
  expect(shown().configRevision).toBe(3);
  expect(ports).toHaveLength(0);
});
