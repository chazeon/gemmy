// The head handoff (phase-1 contract §8.3): one trajectory open reads the file's head once, on the page; the worker resumes the
// scan at the handoff's cursor and starts its first batch at frame 2; frame 1 is decoded once in all; and the frames the worker
// posts are the reference read's, from the handoff on. Each text is
// a dump, an extended XYZ and a gzip dump, read through the page's head and the worker's read.
import { gzipSync } from "node:zlib";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { inlineExecutor } from "@/build/motion/pool";
import { TextFrameSource } from "@/build/trajectory/frame-source";
import { TrajectoryRead } from "@/build/trajectory/read-job";
import { openSource } from "@/read/gzip/source";
import { type ScanCursor } from "@/read/scan/types";
import { createDecoder } from "@/read/structure/decode";
import { initStructureReader } from "@/read/structure/fastatoms";
import { fastatomsReaders } from "@/read/structure/fastatoms-readers";
import { type HeadReaders, handoffOf, readHead } from "@/read/structure/head";
import { normalizationChoices } from "@/read/structure/normalize/normalize";
import { type ReadStructureOptions } from "@/read/structure/read-prep";
import { type Decoder, type DecodeSetup } from "@/read/structure/read-types";
import { type ReadMessage, recordingSink } from "../support/read-sink";
import { readTrajectoryPlain } from "../support/trajectory-read";
import { DUMP_OPTIONS, DUMP_SHUFFLED, EXTXYZ_OPTIONS, extxyzFractional } from "../support/trajectory-text";

vi.mock("@/read/gzip/module", async (importOriginal) => {
  const module = await importOriginal<typeof import("@/read/gzip/module")>();
  const address = new URL("../../vendor/gzindex/gzindex.mjs", import.meta.url).href;
  return { ...module, gzipModule: () => module.gzipModule(address) };
});

// Every scanner made in this file: the offset it starts at (0 for the page's head) and the bytes pushed to it.
const scanners: { from: number; pushed: number }[] = [];
vi.mock("@/read/scan/driver", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/read/scan/driver")>();
  return {
    ...real,
    createScanner: (name: string, from?: ScanCursor) => {
      const record = { from: from?.offset ?? 0, pushed: 0 };
      scanners.push(record);
      const inner = real.createScanner(name, from);
      return {
        push: (bytes: Uint8Array) => {
          record.pushed += bytes.byteLength;
          return inner.push(bytes);
        },
        finish: () => inner.finish(),
        get cursor() {
          return inner.cursor;
        },
        get end() {
          return inner.end;
        },
      };
    },
  };
});

// The decode calls of one side: the batch's first frame index (0-based) and the frames each run decoded.
interface Decoded {
  first: number;
  frames: number;
}

function counting(decoder: Decoder, log: Decoded[]): Decoder {
  return {
    backend: decoder.backend,
    decode: async (batch, lean) => {
      const result = await decoder.decode(batch, lean);
      for (const run of result.runs) log.push({ first: batch.first, frames: run.frames.count });
      return result;
    },
    decodeWhole: async (bytes) => {
      const run = await decoder.decodeWhole(bytes);
      log.push({ first: 0, frames: run.frames.count });
      return run;
    },
    close: () => decoder.close(),
  };
}

// A case: its label, its file, its read options, and the text the file holds (decompressed: a gzip file's scan is of its text).
interface Case {
  label: string;
  file: Blob;
  options: { fileName: string };
  text: Uint8Array;
}

const DUMP = new TextEncoder().encode(DUMP_SHUFFLED);
const EXTXYZ = [0, 1, 2]
  .map((k) =>
    extxyzFractional(
      [
        [4, 0, 0],
        [0, 4, 0],
        [0, 0, 4],
      ],
      [true, true, true],
      [
        ["Fe", [0.1 * k, 0.5, 0.25]],
        ["O", [0.6, 0.2 + 0.1 * k, 0.75]],
        ["O", [0.3, 0.9, 0.1 + 0.2 * k]],
      ],
    ),
  )
  .join("");
const EXTXYZ_BYTES = new TextEncoder().encode(EXTXYZ);
const CASES: Case[] = [
  { label: "dump", file: new Blob([DUMP]), options: DUMP_OPTIONS, text: DUMP },
  { label: "extxyz", file: new Blob([EXTXYZ_BYTES]), options: EXTXYZ_OPTIONS, text: EXTXYZ_BYTES },
  { label: "gzipDump", file: new Blob([gzipSync(DUMP) as BlobPart]), options: DUMP_OPTIONS, text: DUMP },
];

// Typed arrays as plain arrays, so a posted frame compares with the snapshot's JSON.
function plain(value: unknown): unknown {
  if (ArrayBuffer.isView(value)) return Array.from(value as unknown as ArrayLike<number>);
  if (Array.isArray(value)) return value.map(plain);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, plain(entry)]));
  }
  return value;
}

beforeAll(async () => {
  await initStructureReader();
});

describe.each(CASES)("opening a trajectory, as a $label", ({ file, options, text }) => {
  it("reads the head once on the page and resumes the worker's scan at the cursor", async () => {
    const { head, pageDecoded, workerDecoded, messages } = await openOnce(file, options);

    // The page's head scans the file from byte 0, once.
    const pageScans = scanners.filter((scan) => scan.from === 0);
    expect(pageScans.length).toBe(1);
    expect(pageScans[0].pushed).toBeGreaterThanOrEqual(head.cursor.offset);
    expect(pageScans[0].pushed).toBeLessThanOrEqual(text.length);

    // The worker's scanner starts at the handoff's cursor and is fed the rest of the file.
    const workerScans = scanners.filter((scan) => scan.from === head.cursor.offset && scan.from > 0);
    expect(workerScans.length).toBe(1);
    expect(workerScans[0].pushed).toBe(text.length - head.cursor.offset);

    // Frame 1 is decoded once, on the page; the worker's first batch is frame 2 (index 1), and no batch holds frame 1.
    expect(pageDecoded.reduce((sum, call) => sum + call.frames, 0)).toBe(1);
    expect(workerDecoded.length).toBeGreaterThan(0);
    expect(workerDecoded[0].first).toBe(1);
    expect(workerDecoded.every((call) => call.first >= 1)).toBe(true);

    // The frames the run is given are the reference read's, from the handoff on: the batches' grouping is the read's, the frames
    // are the test's.
    const frames = messages.flatMap((message) =>
      message.kind === "frames" ? (plain(message.frames) as unknown[]) : [],
    );
    const reference = await readTrajectoryPlain(
      typeof text === "string" ? text : new TextDecoder().decode(text),
      options,
    );
    expect(frames).toEqual(plain(reference.frames));
    expect(messages[messages.length - 1].kind).toBe("done");
  });
});

// One open: the page's head (readHead, with its decodes counted), then the worker's read of the file from the head's handoff (its
// decodes counted). The scanners log is reset first.
async function openOnce(file: Blob, options: ReadStructureOptions) {
  scanners.length = 0;
  const pageDecoded: Decoded[] = [];
  const workerDecoded: Decoded[] = [];
  const pageReaders: HeadReaders = {
    ...fastatomsReaders,
    makeDecoder: async (setup: DecodeSetup) => counting(await fastatomsReaders.makeDecoder(setup), pageDecoded),
  };
  const answers = { format: null, configTypes: options.configTypes };
  const head = await readHead(await openSource(file), options.fileName, answers, pageReaders);
  if (head.kind === "format" || head.kind === "types") throw new Error("the test file needs no prompt");
  const handoff = handoffOf(head);
  const posted: ReadMessage[] = [];
  const read = new TrajectoryRead({
    source: new TextFrameSource(options.fileName, file, await openSource(file), handoff),
    context: {
      options,
      binary: null,
      choices: normalizationChoices({ cell: {}, input: { convention: null }, bonds: [] }),
    },
    makeDecoder: async (setup: DecodeSetup) => counting(await createDecoder(setup), workerDecoded),
    executor: inlineExecutor(),
    batchBytes: 90,
    native: recordingSink((message) => posted.push(message)),
    post: (message) => posted.push(message as ReadMessage),
  });
  await read.run();
  return { head, pageDecoded, workerDecoded, messages: posted };
}
