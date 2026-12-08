// The run's read (phase-4 contract R24.2): the trajectory read given a native sink delivers frame 1 at its head and the frames after
// it in file order, each with its origin, wrapped fractions and image flags. Held to the live read: the native frames, projected
// to the consumers' shape, are the frames the reference read gives (trajectory-read.ts); a read that fails keeps the frames
// before the failure.
import { beforeAll, describe, expect, it } from "vitest";
import { inlineExecutor } from "@/build/motion/pool";
import { frameViews } from "@/build/motion/transfer";
import { TextFrameSource } from "@/build/trajectory/frame-source";
import { type NativeBatch, type NativeSink, TrajectoryRead } from "@/build/trajectory/read-job";
import { type Frame, trajectoryFrame } from "@/core/model/frames";
import { openSource } from "@/read/gzip/source";
import { createDecoder } from "@/read/structure/decode";
import { initStructureReader } from "@/read/structure/fastatoms";
import { handoffOf } from "@/read/structure/head";
import { normalizationChoices } from "@/read/structure/normalize/normalize";
import { type ReadStructureOptions } from "@/read/structure/read-prep";
import { readCheckpoint } from "../support/read-hold";
import { pageHead, readTrajectoryPrefix } from "../support/trajectory-read";
import {
  DUMP_BOX,
  DUMP_OPTIONS,
  DUMP_SHUFFLED,
  EXTXYZ_CROSSING,
  EXTXYZ_OPTIONS,
  LATTICE_4A,
} from "../support/trajectory-text";

const SMALL_BATCH = 90; // bytes: a batch of about one frame

// A native frame in the reference read's form (plain arrays, the consumers' fractions).
function plainFrame(frame: Frame) {
  const { lattice, fractional, timestep } = trajectoryFrame(frame);
  return { lattice, fractional: Array.from(fractional), timestep };
}

beforeAll(async () => {
  await initStructureReader();
});

// The reference read's frames and the native read's, for one text and batch size.
async function bothReads(text: string, options: ReadStructureOptions, batchBytes: number) {
  const file = new Blob([new TextEncoder().encode(text)]);
  const head = await pageHead(file, options);
  const input = async () => ({
    source: new TextFrameSource(options.fileName, file, await openSource(file), handoffOf(head)),
    context: {
      options,
      binary: null,
      choices: normalizationChoices({ cell: {}, input: { convention: null }, bonds: [] }),
    },
    makeDecoder: createDecoder,
    executor: inlineExecutor(),
    batchBytes,
  });

  const live = (await readTrajectoryPrefix(text, options)).frames;
  const native: Frame[] = [];
  const sink = {
    opened: 0,
    ended: [] as (string | null)[],
    posted: [] as string[],
    batches: [] as NativeBatch[],
    // What the sink and the post saw, in the order they saw it.
    events: [] as string[],
  };
  const nativeSink: NativeSink = {
    opened: (frame) => {
      sink.opened += 1;
      native.push(frame);
    },
    frames: (batch) => {
      native.push(...batch.frames);
      sink.batches.push(batch);
    },
    installed: () => Promise.resolve(),
    ended: async (failure) => {
      sink.ended.push(failure);
      sink.events.push("ended");
    },
  };
  await new TrajectoryRead({
    ...(await input()),
    post: (message) => {
      sink.posted.push(message.kind);
      sink.events.push(message.kind);
    },
    native: nativeSink,
  }).run();
  return { live, native, sink };
}

describe("the run's read", () => {
  for (const batchBytes of [SMALL_BATCH, 1 << 20]) {
    it(`gives the reference read's frames, native, with a batch of ${batchBytes} bytes`, async () => {
      const { live, native, sink } = await bothReads(DUMP_SHUFFLED, DUMP_OPTIONS, batchBytes);
      expect(native.map((frame) => frame.index)).toEqual([0, 1, 2]);
      expect(native.map(plainFrame)).toEqual(live);
      expect(sink.opened).toBe(1);
      expect(sink.ended).toEqual([null]);
      for (const frame of native) expect(frame.cell.origin).toHaveLength(3);
    });
  }

  it("posts no frame, bake or error message, only the index and done", async () => {
    const { sink } = await bothReads(DUMP_SHUFFLED, DUMP_OPTIONS, SMALL_BATCH);
    expect(sink.posted).toEqual(["index", "done"]);
  });

  it("ends with the run's terminal reply, then the job's done, for a read to its end", async () => {
    const { sink } = await bothReads(DUMP_SHUFFLED, DUMP_OPTIONS, SMALL_BATCH);
    expect(sink.events).toEqual(["index", "ended", "done"]);
  });

  it("carries each batch's progress and consumed bytes as a live batch does", async () => {
    const { sink } = await bothReads(DUMP_SHUFFLED, DUMP_OPTIONS, SMALL_BATCH);
    expect(sink.batches.length).toBeGreaterThan(0);
    for (const batch of sink.batches) {
      expect(batch.progress).toBeGreaterThan(0);
      expect(batch.progress).toBeLessThanOrEqual(1);
      expect(batch.consumed).toBeGreaterThan(0);
    }
    const consumed = sink.batches.map((batch) => batch.consumed as number);
    expect([...consumed].sort((a, b) => a - b)).toEqual(consumed);
  });

  it("keeps the frames before a frame that fails and ends with the failure's text", async () => {
    // Frame 4 is cut short and frame 5 starts: the frames before the failure are kept.
    const cut = "ITEM: TIMESTEP\n400\nITEM: NUMBER OF ATOMS\n3\n";
    const text = `${DUMP_SHUFFLED + cut}ITEM: TIMESTEP\n500\nITEM: NUMBER OF ATOMS\n3\n`;
    const { live, native, sink } = await bothReads(text, DUMP_OPTIONS, SMALL_BATCH);
    expect(native.length).toBeGreaterThan(1);
    // The reference keeps every complete frame before the failure, and so does the run (R25.2, R45).
    expect(native.map(plainFrame)).toEqual(live);
    expect(sink.ended).toHaveLength(1);
    expect(sink.ended[0]).toContain("frame 4 is cut short");
    expect(sink.posted).not.toContain("error");
    expect(sink.events.slice(-2)).toEqual(["ended", "done"]);
  });
});

// R45 (R25.2): a batch whose frame k+1 fails keeps frames 1..k, given before the failure is reported. The failing frame shares
// its batch with them (a batch of 1 MiB holds the whole file), so the frames of the batch that decoded completely are kept.
describe("a failing batch keeps its complete frames (R45)", () => {
  const BAD_DUMP = `ITEM: TIMESTEP\n400\nITEM: NUMBER OF ATOMS\n3\nITEM: BOX BOUNDS pp pp pp\n${DUMP_BOX}\nITEM: ATOMS id type xs ys zs\n1 1 abc 0.5 0.5\n2 2 0.25 0.25 0.25\n3 2 0.75 0.75 0.75\n`;
  const BAD_EXTXYZ = `3\nLattice="${LATTICE_4A}" Properties=species:S:1:pos:R:3 pbc="T T T"\nFe abc 2.0 2.0\nO 2.0 2.0 2.0\nO 2.0 2.0 2.0\n`;
  const CUT_DUMP = "ITEM: TIMESTEP\n400\nITEM: NUMBER OF ATOMS\n3\n";
  const CUT_EXTXYZ = `2\nLattice="${LATTICE_4A}" Properties=species:S:1:pos:R:3 pbc="T T T"\nFe 0.4 2.0 2.0\n`;
  const cases: [string, string, typeof DUMP_OPTIONS | typeof EXTXYZ_OPTIONS, number][] = [
    ["dump", `${DUMP_SHUFFLED}${CUT_DUMP}ITEM: TIMESTEP\n500\nITEM: NUMBER OF ATOMS\n3\n`, DUMP_OPTIONS, 3],
    ["extxyz", `${EXTXYZ_CROSSING}${CUT_EXTXYZ}${EXTXYZ_CROSSING}`, EXTXYZ_OPTIONS, 3],
    ["dump-badvalue", `${DUMP_SHUFFLED}${BAD_DUMP}${DUMP_SHUFFLED}`, DUMP_OPTIONS, 3],
    ["extxyz-badvalue", `${EXTXYZ_CROSSING}${BAD_EXTXYZ}${EXTXYZ_CROSSING}`, EXTXYZ_OPTIONS, 3],
  ];
  for (const [format, text, options, complete] of cases) {
    for (const batchBytes of [SMALL_BATCH, 1 << 20]) {
      it(`${format}: the ${complete} complete frames before the failing frame are given, with a batch of ${batchBytes} bytes`, async () => {
        const { live, native, sink } = await bothReads(text, options, batchBytes);
        expect(live).toHaveLength(complete);
        expect(native.map(plainFrame)).toEqual(live);
        expect(sink.ended).toHaveLength(1);
        expect(sink.ended[0]).not.toBeNull();
      });
    }
  }
});

// The run's read with a hold, and a sink whose install acknowledgments the test gives: what the read did, in order.
async function heldRead(text: string, at: "first" | "after") {
  const file = new Blob([new TextEncoder().encode(text)]);
  const head = await pageHead(file, DUMP_OPTIONS);
  const events: string[] = [];
  let install: (() => void) | null = null;
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const sink: NativeSink = {
    opened: () => void events.push("opened"),
    frames: (batch) => void events.push(`frames ${batch.frames.length}`),
    installed: (frames) => {
      events.push(`waits for ${frames}`);
      return new Promise<void>((resolve) => {
        install = resolve;
      });
    },
    ended: async () => void events.push("ended"),
  };
  const done = new TrajectoryRead({
    source: new TextFrameSource(DUMP_OPTIONS.fileName, file, await openSource(file), handoffOf(head)),
    context: {
      options: DUMP_OPTIONS,
      binary: null,
      choices: normalizationChoices({ cell: {}, input: { convention: null }, bonds: [] }),
    },
    makeDecoder: createDecoder,
    executor: inlineExecutor(),
    batchBytes: 1 << 20,
    checkpoint: readCheckpoint(at, released, sink),
    post: (message) => void events.push(message.kind),
    native: sink,
  }).run();
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 20));
  return { events, done, settle, release, install: () => (install as unknown as () => void)() };
}

describe("the hold points of the run's read", () => {
  it("holds after the first batch until the page has installed the frames given, and not before", async () => {
    const read = await heldRead(DUMP_SHUFFLED, "after");
    await read.settle();
    // Frame 1 and the batch's two frames are given, and the read waits for three installed frames.
    expect(read.events).toContain("waits for 3");
    expect(read.events).not.toContain("ended");
    read.release();
    await read.settle();
    expect(read.events).not.toContain("ended");
    read.install();
    await read.done;
    expect(read.events.slice(-2)).toEqual(["ended", "done"]);
  });

  it("holds a read of frame 1 alone after the head, once the page has installed it", async () => {
    const lone = DUMP_SHUFFLED.split("ITEM: TIMESTEP")[1];
    const read = await heldRead(`ITEM: TIMESTEP${lone}`, "after");
    await read.settle();
    expect(read.events).toContain("waits for 1");
    expect(read.events).not.toContain("ended");
    read.release();
    read.install();
    await read.done;
    expect(read.events.slice(-2)).toEqual(["ended", "done"]);
  });

  it("holds before the first frames are given", async () => {
    const read = await heldRead(DUMP_SHUFFLED, "first");
    await read.settle();
    expect(read.events).toEqual([]);
    read.release();
    await read.done;
    expect(read.events.indexOf("opened")).toBeLessThan(read.events.indexOf("frames 2"));
  });
});

describe("the transfer of native frames", () => {
  it("lists the four arrays of each frame", async () => {
    const { native } = await bothReads(DUMP_SHUFFLED, DUMP_OPTIONS, 1 << 20);
    expect(frameViews(native)).toHaveLength(4 * native.length);
  });
});
