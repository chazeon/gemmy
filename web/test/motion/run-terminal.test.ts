// The end of a run's read (phase-4 contract R38.4): the read job and the run driver together. Every read ends with exactly one
// terminal run message, `run-settled` (the end of the file, or an error after accepted frames, carried on it) or `run-failed` (an
// error before any frame), and the job's `done` is posted after it, in both cases. The page's `run-installed` is what the read's
// later hold point waits for.
import { beforeAll, describe, expect, it, vi } from "vitest";
import { parseSceneConfig } from "@/build/config/config";
import { inlineExecutor } from "@/build/motion/pool";
import { type RunSetup } from "@/build/motion/run-protocol";
import { RunRead } from "@/build/motion/run-read";
import { type FrameSource, TextFrameSource } from "@/build/trajectory/frame-source";
import { TrajectoryRead } from "@/build/trajectory/read-job";
import { openSource } from "@/read/gzip/source";
import { createDecoder } from "@/read/structure/decode";
import { initStructureReader } from "@/read/structure/fastatoms";
import { handoffOf } from "@/read/structure/head";
import { normalizationChoices } from "@/read/structure/normalize/normalize";
import { bruteSearch } from "../support/run-frames";
import { pageHead } from "../support/trajectory-read";
import { DUMP_OPTIONS, DUMP_SHUFFLED } from "../support/trajectory-text";

beforeAll(async () => {
  await initStructureReader();
});

const SETUP: RunSetup = {
  config: parseSceneConfig({}),
  labels: {},
  vectors: undefined,
  tuning: { hysteresis: 0.2, debounce: 2 },
  configRevision: 1,
  styleRevision: 1,
};
const CHOICES = normalizationChoices({ cell: {}, input: { convention: null }, bonds: [] });

// A read of `source` whose frames go to a driver, with what the driver and the job posted in one log, in order. The driver
// publishes at once, as the worker's glue does between batches.
async function runRead(source: FrameSource, batchBytes: number): Promise<string[]> {
  const events: string[] = [];
  const { sink } = new RunRead({
    read: 1,
    setup: SETUP,
    search: bruteSearch(),
    post: (reply) => void events.push(reply.kind),
  });
  await new TrajectoryRead({
    source,
    context: { options: DUMP_OPTIONS, binary: null, choices: CHOICES },
    makeDecoder: createDecoder,
    executor: inlineExecutor(),
    batchBytes,
    post: (message) => void events.push(message.kind),
    native: sink,
  }).run();
  return events;
}

async function dumpSource(text: string): Promise<FrameSource> {
  const file = new Blob([new TextEncoder().encode(text)]);
  const head = await pageHead(file, DUMP_OPTIONS);
  return new TextFrameSource(DUMP_OPTIONS.fileName, file, await openSource(file), handoffOf(head));
}

describe("the end of a run's read", () => {
  it("is run-settled, then done, for a file read to its end", async () => {
    const events = await runRead(await dumpSource(DUMP_SHUFFLED), 90);
    expect(events.filter((kind) => kind === "run-settled" || kind === "run-failed")).toEqual(["run-settled"]);
    expect(events.slice(-2)).toEqual(["run-settled", "done"]);
    expect(events.filter((kind) => kind === "done")).toHaveLength(1);
  });

  it("is run-settled carrying the error, then done, for an error after accepted frames", async () => {
    const cut = "ITEM: TIMESTEP\n400\nITEM: NUMBER OF ATOMS\n3\n";
    const text = `${DUMP_SHUFFLED + cut}ITEM: TIMESTEP\n500\nITEM: NUMBER OF ATOMS\n3\n`;
    const events = await runRead(await dumpSource(text), 90);
    expect(events.filter((kind) => kind === "run-settled" || kind === "run-failed")).toEqual(["run-settled"]);
    expect(events.slice(-2)).toEqual(["run-settled", "done"]);
  });

  it("is run-failed, then done, for an error before any frame", async () => {
    const source = await dumpSource(DUMP_SHUFFLED);
    vi.spyOn(source, "open").mockRejectedValue(new Error("the file has no head"));
    const events = await runRead(source, 90);
    expect(events).toEqual(["run-failed", "done"]);
  });
});
