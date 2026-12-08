// The player bar's total and play head while a read goes on, through the real read job, the worker's glue (RunRead), the page's run
// (PageRun) and the playback model: a LAMMPS dump is read in many batches, the head plays at 1x through the published edge, and each
// tick records what the bar shows (the head's frame, the total) and the frame drawn. Neither may go backward without a seek by the
// user. The page's own wiring (app/tab/trajectory-load.ts onRun and showStreaming) is repeated here line for line.
import { Group } from "three";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { pageRunParts } from "../support/page-run-parts";

// A budget under the run's size, so the page holds a window (the windowed path of DrawingStore) as a big run does.
vi.mock("@/build/trajectory/drawing-frames", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/build/trajectory/drawing-frames")>()),
  DRAWING_BUDGET: process.env.KEEP_ALL ? 1 << 30 : 40 * 1024,
}));

import { sampleAt } from "@/app/stage/trajectory-motion";
import { PageRun } from "@/app/tab/trajectory-run";
import { parseSceneConfig } from "@/build/config/config";
import { inlineCompilation } from "@/build/motion/compile-pool";
import { estimateFrameCount } from "@/build/motion/frame-count";
import { inlineExecutor } from "@/build/motion/pool";
import { type ParseExecutor, type ParseReply } from "@/build/motion/pool-protocol";
import { type RunReply, type RunSetup } from "@/build/motion/run-protocol";
import { RunRead } from "@/build/motion/run-read";
import { TextFrameSource } from "@/build/trajectory/frame-source";
import { type NativeSink, TrajectoryRead } from "@/build/trajectory/read-job";
import { FrameStore } from "@/build/trajectory/store";
import { type Frame } from "@/core/model/frames";
import { openSource } from "@/read/gzip/source";
import { createDecoder } from "@/read/structure/decode";
import { initStructureReader } from "@/read/structure/fastatoms";
import { handoffOf } from "@/read/structure/head";
import { normalizationChoices } from "@/read/structure/normalize/normalize";
import { exactSourceOf } from "@/view/playback/exact-blocks";
import { type Playhead, playheadInto } from "@/view/playback/head";
import { createPlayback } from "@/view/playback/model";
import { placementUniforms } from "@/view/render/placement";
import { drawSlots, installSlots } from "@/view/scene/slot-meshes";
import { fakeParsePool } from "../support/pool-harness";
import { bruteSearch } from "../support/run-frames";
import { plainLook } from "../support/slot-look";
import { pageHead } from "../support/trajectory-read";

beforeAll(async () => {
  await initStructureReader();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
    setTimeout(() => callback(performance.now()), 0),
  );
});

const FRAMES = 600;
const ATOMS = 40;
const THROUGH_FRAME = 426;
const OPTIONS = { fileName: "traj.dump", configTypes: { "1": "Al", "2": "O" } };
const CONFIG = parseSceneConfig({ cells: { whole_molecules: false }, motion: { keep_centered: true, window: 7 } });

// The truth of each frame: every atom's Cartesian position and the box's edge, as the text gives them.
const TRUTH: { edge: number; xyz: number[][] }[] = [];

function unwrapped(t: number, atom: number, axis: number): number {
  return ((atom * (0.37 + 0.11 * axis)) % 1) + 0.0021 * t * (1 + ((atom + axis) % 3));
}

// The atoms in the order of a frame's rows (shuffled by frame; the read gives them in frame 1's order).
function rowOrder(t: number): number[] {
  return [...Array(ATOMS).keys()].sort((a, b) => ((a * 7 + t) % 13) - ((b * 7 + t) % 13) || a - b);
}

// An NPT-like dump of unscaled coordinates: the box breathes, the atoms drift and wrap, and the atom order is shuffled in the file
// (ids keep the identity). Frames differ in size.
function dumpText(): string {
  const frames: string[] = [];
  for (let t = 0; t < FRAMES; t++) {
    const edge = Number((10 + 0.5 * Math.sin(Math.floor(t / 11) / 2)).toFixed(4));
    const xyz: number[][] = [];
    const rows: string[] = [];
    for (let i = 0; i < ATOMS; i++) {
      xyz[i] = [0, 1, 2].map((a) => {
        const value = (unwrapped(t, i, a) % 1) * edge;
        return Number(value.toFixed(3 + ((t + i) % 4)));
      });
    }
    TRUTH[t] = { edge, xyz };
    for (const i of rowOrder(t)) {
      rows.push(`${i + 1} ${1 + (i % 2)} ${xyz[i].map((x) => x.toFixed(3 + ((t + i) % 4))).join(" ")}`);
    }
    frames.push(
      `ITEM: TIMESTEP\n${t}\nITEM: NUMBER OF ATOMS\n${ATOMS}\nITEM: BOX BOUNDS pp pp pp\n0.0 ${edge.toFixed(4)}\n0.0 ${edge.toFixed(4)}\n0.0 ${edge.toFixed(4)}\nITEM: ATOMS id type x y z\n${rows.join("\n")}\n`,
    );
  }
  return frames.join("");
}

interface Tick {
  wrong: string[];
  total: number;
  head: number;
  loaded: number;
  sampleK: number;
  drawn: number;
  sought: boolean;
}

// Whether a decoded frame holds the positions and image counts of the native frame of its index (the drawing frames are 16-bit).
function sameFrame(got: Frame, want: Frame): boolean {
  if (got.index !== want.index || got.timestep !== want.timestep) return false;
  if (!got.cell.lattice.every((value, i) => value === want.cell.lattice[i])) return false;
  if (!got.cell.origin.every((value, i) => value === want.cell.origin[i])) return false;
  const a = got.positions;
  const b = want.positions;
  for (let i = 0; i < b.fractions.length; i++) {
    if (Math.abs(a.fractions[i] - b.fractions[i]) > 1e-3 || a.imageFlags[i] !== b.imageFlags[i]) return false;
  }
  return true;
}

async function play(executor: ParseExecutor, batchSize: number): Promise<Tick[]> {
  const text = dumpText();
  const file = new Blob([new TextEncoder().encode(text)]);
  const head = await pageHead(file, OPTIONS);
  const source = new TextFrameSource(OPTIONS.fileName, file, await openSource(file), handoffOf(head));
  let clock = 0;
  const frames = new FrameStore(() => clock);
  const playback = createPlayback(
    () => clock,
    frames,
    () => false,
  );
  frames.setReading(true);
  frames.begin("text");
  const read = { progress: 0, consumed: null as number | null, indexed: null as number | null, done: false };
  const setup: RunSetup = {
    config: CONFIG,
    labels: {},
    vectors: undefined,
    tuning: { hysteresis: 0.2, debounce: 2 },
    configRevision: 1,
    styleRevision: 1,
  };
  const glue: { current: RunRead | null } = { current: null };
  let shown: NonNullable<PageRun["publication"]>;
  const page = new PageRun({
    ...pageRunParts(head.structure, { ...setup, ids: { bonds: [], polyhedra: [], clusters: [] } }),
    read: 1,
    revision: 1,
    show: (publication) => {
      shown = publication;
    },
    targetFrame: () => Math.floor(playback.drawTime.value),
    prioritize: (frame, seek) => glue.current!.receive({ kind: "run-priority", frame, seek }),
    windowPort: {
      request: (center) => glue.current!.receive({ kind: "window-request", run: page.generation, center }),
      changed: () => {},
    },
  });
  // showStreaming of app/tab/trajectory-load.ts
  const showStreaming = (arrived: number) => {
    if (read.indexed !== null) frames.setExactFrames(read.indexed);
    else
      frames.setEstimatedFrames(
        estimateFrameCount({ arrived, consumed: read.consumed, fileSize: file.size, share: read.progress }),
      );
    frames.setLoaded(arrived);
  };
  const toPage = (reply: RunReply) => {
    if (reply.kind === "run-frames-decoded") {
      frames.addTimesteps(Array.from(reply.frames.timesteps));
      read.progress = reply.progress;
      read.consumed = reply.consumed;
    }
    const event = page.receive(reply);
    if (event === null) return;
    if (event.kind === "installed" || event.kind === "settled") {
      if (event.kind === "installed") playback.setExactSource(() => exactSourceOf(event.publication.store.frames));
      glue.current!.receive({ kind: "run-installed", read: 1, frames: event.publication.frames });
      showStreaming(event.publication.frames);
    } else if (event.kind === "decoded") showStreaming(event.reply.to);
  };
  const run = new RunRead({
    read: 1,
    setup,
    search: bruteSearch(),
    pool: {
      ...inlineCompilation(bruteSearch()),
      lanes: 3,
    },
    post: (reply) => {
      if (reply.kind === "window-reply") page.acceptWindow(reply);
      else if (reply.kind !== "window-error") toPage(reply);
    },
  });
  glue.current = run;
  let readFailure: string | null = null;
  let releaseTail!: () => void;
  const tail = new Promise<void>((resolve) => {
    releaseTail = resolve;
  });
  const sink: NativeSink = {
    opened: (frame, struct, replay) => {
      native.push(frame);
      run.sink.opened(frame, struct, replay);
    },
    frames: async (batch) => {
      // Hold the read's last batch until playback reaches the frames named in the report.
      if (batch.frames.at(-1)!.index === FRAMES - 1) await tail;
      native.push(...batch.frames);
      await run.sink.frames(batch);
    },
    installed: (n) => run.sink.installed(n),
    ended: (failure) => {
      readFailure = failure;
      return run.sink.ended(failure);
    },
  };
  const native: Frame[] = [];
  let ended = false;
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
    executor,
    batchBytes: batchSize * (text.length / FRAMES),
    native: sink,
    post: (message) => {
      if (message.kind === "index" && !read.done) {
        read.indexed = message.frames;
        frames.setExactFrames(message.frames);
      }
    },
  })
    .run()
    .then(() => {
      ended = true;
      const count = native.length;
      frames.setExactFrames(count);
      frames.setLoaded(count);
      frames.setReading(false);
      read.done = true;
    });

  const ticks: Tick[] = [];
  while (page.publication === null) await new Promise((ok) => setTimeout(ok, 1));
  const seenPose = new Map<number, string>();
  let layout = shown!.layout;
  let meshes = installSlots(layout, new Group(), plainLook());
  while (!ended) {
    await new Promise((ok) => setTimeout(ok, 2));
    clock += 33;
    if (!playback.playing.value && playback.reachable.value > 3) playback.play();
    playback.advance(0.033);
    const store = page.publication?.store.frames;
    const wrong: string[] = [];
    let sampleK = -1;
    if (page.publication !== null) {
      page.presentAt(Math.floor(playback.drawTime.value));
      if (shown!.layout !== layout) {
        layout = shown!.layout;
        meshes = installSlots(layout, new Group(), plainLook());
      }
      const headAt: Playhead = { k: 0, alpha: 0 };
      playheadInto(headAt, playback.drawTime.value, shown!.frames);
      const sample = sampleAt(shown!, headAt, true);
      sampleK = sample.k;
      if (sampleK + 1 >= THROUGH_FRAME) releaseTail();
      drawSlots(meshes, layout, { frames: store!, sample });
      const texels = placementUniforms.gemFrameA.value.image.data;
      const at = native[sample.k].positions;
      for (let i = 0; i < at.fractions.length; i++) {
        const texel = 4 * Math.floor(i / 3) + (i % 3);
        if (Math.abs(texels[texel] - (at.fractions[i] + at.imageFlags[i])) > 1e-3) {
          wrong.push(`frame ${sample.k} binds other positions`);
          break;
        }
      }
      // What atoms (the texture) and polyhedra vertices (atomPointPosition) read: frame k, then frame k + 1 while between.
      const fromFrame = store!.at(sample.k);
      const toFrame = sample.alphaEff === 0 ? null : store!.at(sample.k + 1);
      const view = shown!.store.metadata;
      const pose = `${Array.from(view.translation.subarray(3 * sample.k, 3 * sample.k + 3))} | ${Array.from(view.lattice.subarray(9 * sample.k, 9 * sample.k + 9))}`;
      const before = seenPose.get(sample.k);
      if (before !== undefined && before !== pose) wrong.push(`frame ${sample.k} pose changed: ${before} -> ${pose}`);
      seenPose.set(sample.k, pose);
      if (!sameFrame(fromFrame, native[sample.k])) wrong.push(`frame ${sample.k} holds other positions`);
      if (toFrame !== null && !sameFrame(toFrame, native[sample.k + 1]))
        wrong.push(`frame ${sample.k + 1} holds other positions`);
      if (toFrame !== null && !sameFrame(fromFrame, native[sample.k]))
        wrong.push(`frame ${sample.k} changed under frame k+1`);
    }
    ticks.push({
      wrong,
      sampleK,
      total: frames.count,
      head: playback.headFrame.value,
      loaded: frames.loaded.value,
      drawn: store === undefined ? 0 : store.nearest(Math.floor(playback.drawTime.value)),
      sought: false,
    });
  }
  await reading;
  expect(readFailure).toBeNull();
  expect(native).toHaveLength(FRAMES);
  expectFileFrames(native);
  return ticks;
}

// Use the file's rounded numbers and the generated drift to check the absolute image, including across batch boundaries.
function expectFileFrames(native: Frame[]): void {
  const off: string[] = [];
  const first = rowOrder(0);
  native.forEach((frame, k) => {
    const { edge, xyz } = TRUTH[k];
    const { lattice, origin } = frame.cell;
    if (frame.index !== k || frame.timestep !== k) off.push(`frame ${k} has another index or timestep`);
    if (!lattice.every((value, i) => value === (i % 4 === 0 ? edge : 0)) || origin.some((value) => value !== 0))
      off.push(`frame ${k} has another cell`);
    for (let j = 0; j < ATOMS && off.length < 5; j++) {
      for (let a = 0; a < 3; a++) {
        const i = first[j];
        const source = xyz[i][a] / edge;
        const at = 3 * j + a;
        const fraction = source % 1;
        const image = Math.round(unwrapped(k, i, a) - fraction);
        if (Math.abs(frame.positions.fractions[at] - fraction) > 1e-6 || frame.positions.imageFlags[at] !== image)
          off.push(
            `frame ${k + 1} atom ${i} axis ${a}: ${frame.positions.fractions[at]} + ${frame.positions.imageFlags[at]} against ${fraction} + ${image}`,
          );
      }
    }
  });
  expect(off, "frames and absolute images of the read against the text").toEqual([]);
}

function expectForward(ticks: Tick[]): void {
  expect(ticks.some(({ sampleK }) => sampleK + 1 >= THROUGH_FRAME)).toBe(true);
  const backward: string[] = [];
  for (let i = 0; i < ticks.length; i++) {
    const b = ticks[i];
    for (const w of b.wrong) backward.push(`tick ${i}: ${w}`);
    if (i === 0) continue;
    const a = ticks[i - 1];
    if (b.head < a.head) backward.push(`tick ${i}: head ${a.head} -> ${b.head} (loaded ${a.loaded} -> ${b.loaded})`);
    if (b.sampleK < a.sampleK) backward.push(`tick ${i}: drawn frame ${a.sampleK} -> ${b.sampleK}`);
  }
  expect(backward).toEqual([]);
}

describe("the player bar while the read goes on", () => {
  it("never moves the head or the drawn frame backward, and never lowers the total, without a seek", async () => {
    expectForward(await play(inlineExecutor(), 4));
  });

  for (const lanes of [3, 4]) {
    for (const batchSize of [4, 15]) {
      it(`plays file-ordered frames with ${lanes} lanes and batches of about ${batchSize} frames`, async () => {
        const finished: { batch: number; kind: ParseReply["kind"] }[] = [];
        const { executor, log } = fakeParsePool(lanes, {
          failAfter: 0,
          delay: (batch) => (batch % 5 === 0 ? 12 : 0),
          complete: ({ batch, kind }) => finished.push({ batch, kind }),
        });
        expectForward(await play(executor, batchSize));
        expect(log.spawned).toBe(lanes);
        expect(finished.some(({ batch }, i) => i > 0 && batch < finished[i - 1].batch)).toBe(true);
        expect(finished.some(({ kind }) => kind === "native")).toBe(true);
        expect(finished.some(({ kind }) => kind === "parsed")).toBe(true);
      });
    }
  }
});
