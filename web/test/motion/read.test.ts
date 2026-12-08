// The trajectory read (web/src/build/trajectory/read-job.ts): the messages a read gives, each frame decoded once, and a framing
// error that stops the slice reads. The frames' values are held to the reference read in
// source.test.ts.
import { beforeAll, describe, expect, it, vi } from "vitest";
import { inlineExecutor } from "@/build/motion/pool";
import { TextFrameSource } from "@/build/trajectory/frame-source";
import { TrajectoryRead } from "@/build/trajectory/read-job";
import { openSource } from "@/read/gzip/source";
import { createDecoder } from "@/read/structure/decode";
import { initStructureReader } from "@/read/structure/fastatoms";
import { handoffOf } from "@/read/structure/head";
import { normalizationChoices } from "@/read/structure/normalize/normalize";
import { type ReadMessage, recordingSink } from "../support/read-sink";
import { readSpy } from "../support/read-spy";
import { pageHead } from "../support/trajectory-read";
import { DUMP_OPTIONS, DUMP_SHUFFLED } from "../support/trajectory-text";

vi.mock("@/read/gzip/module", async (importOriginal) => {
  const module = await importOriginal<typeof import("@/read/gzip/module")>();
  const address = new URL("../../vendor/gzindex/gzindex.mjs", import.meta.url).href;
  return { ...module, gzipModule: () => module.gzipModule(address) };
});

const SMALL_BATCH = 90; // bytes: a batch of about one frame, so the batches, the window and the order are all exercised

beforeAll(async () => {
  await initStructureReader();
});

function spy(text: string, options: { fileName: string }, chunk = 1 << 20, batch = SMALL_BATCH, seekable = true) {
  return readSpy(text, options as never, chunk, batch, seekable);
}

describe("the trajectory read's messages", () => {
  it("gives the index, then its frames, then done", async () => {
    const result = await spy(DUMP_SHUFFLED, DUMP_OPTIONS);
    expect(result.kinds[0]).toBe("frames"); // frame 1 is in the first batch, which is posted before the index is final
    expect(result.kinds.filter((kind) => kind === "index").length).toBe(1);
    expect(result.kinds[result.kinds.length - 1]).toBe("done");
  });

  it("decodes every frame after frame 1 once, in the worker, however the file is cut", async () => {
    const frames = DUMP_SHUFFLED.split("ITEM: TIMESTEP").length - 1;
    for (const [chunk, batch] of [
      [1 << 20, 1 << 20],
      [7, SMALL_BATCH],
      [64, 1],
    ]) {
      const result = await spy(DUMP_SHUFFLED, DUMP_OPTIONS, chunk, batch);
      expect(
        [...result.decoded].sort((a, b) => a - b),
        `${chunk} ${batch}`,
      ).toEqual(Array.from({ length: frames - 1 }, (_, k) => k + 2));
    }
  });

  it("stops the slice reads at once on a framing error", async () => {
    // Frame 4 is cut short and frame 5 starts: the read stops at that line, and pulls no further slice.
    const cut = "ITEM: TIMESTEP\n400\nITEM: NUMBER OF ATOMS\n3\n";
    const text = `${DUMP_SHUFFLED + cut}ITEM: TIMESTEP\n500\nITEM: NUMBER OF ATOMS\n3\n`;
    const result = await spy(text, DUMP_OPTIONS, 16, SMALL_BATCH);
    expect(result.error).not.toBeNull();
    expect(result.error).toContain("frame 4 is cut short");
    expect(result.kinds.slice(-2)).toEqual(["error", "done"]);
    expect(result.pulled).toBe(result.pulledAtError);
    expect(result.pulled).toBeLessThan(Math.ceil(new TextEncoder().encode(text).length / 16));
  });

  it("refuses a file whose frame 1 fails in the page's head, so no read starts", async () => {
    // Frame 1 is the page's (read/structure/head.ts): its error is the head's, not a read's error after frames.
    const broken = DUMP_SHUFFLED.replace("1 1 0.9 0.5 0.5", "1 1 0.9 0.5");
    await expect(spy(broken, DUMP_OPTIONS)).rejects.toThrow("frame 1 has a row with 4 fields");
  });

  it("gives one error for a read whose later frame fails, then the run's done", async () => {
    // Frame 4 has a short row that is not its last: the read posts the frames before it, then the error.
    const broken = `${DUMP_SHUFFLED}ITEM: TIMESTEP\n400\nITEM: NUMBER OF ATOMS\n3\nITEM: BOX BOUNDS pp pp pp\n0.0 4.0\n0.0 4.0\n0.0 4.0\nITEM: ATOMS id type xs ys zs\n1 1 0.1 0.5\n2 2 0.2 0.2 0.2\n3 2 0.3 0.3 0.3\n`;
    const result = await spy(broken, DUMP_OPTIONS);
    expect(result.kinds.filter((kind) => kind === "error").length).toBe(1);
    expect(result.error).toContain("frame 4 has a row with 4 fields");
    expect(result.kinds.slice(-2)).toEqual(["error", "done"]);
  });
});

function xdatcar(frames: number, header = "Fe\n"): string {
  const head = `${header}1.0\n4.0 0.0 0.0\n0.0 4.0 0.0\n0.0 0.0 4.0\nFe\n1\n`;
  let body = "";
  for (let k = 1; k <= frames; k++) body += `Direct configuration=     ${k}\n0.${k} 0.5 0.5\n`;
  return head + body;
}

describe("the trajectory read of an XDATCAR", () => {
  for (const seekable of [true, false]) {
    it(`reads every frame of a fixed-cell file, ${seekable ? "plain" : "gzip"}`, async () => {
      // A gzip file is read once, through a window that the batches release: frame 1's header governs every later frame,
      // so its bytes must outlive the batches that release them.
      const result = await spy(xdatcar(6), { fileName: "XDATCAR" }, 16, SMALL_BATCH, seekable);
      expect(result.error).toBeNull();
      expect([...result.decoded].sort((a, b) => a - b)).toEqual([2, 3, 4, 5, 6]);
    });
  }

  it("reads every frame of a gzip file whose header changes", async () => {
    // Frames 4 and 5 are governed by the second header (the latest header, R-g), frames 2 and 3 by the first.
    const text =
      xdatcar(3) + xdatcar(2, "Fe again\n").replace("=     1\n", "=     4\n").replace("=     2\n", "=     5\n");
    const result = await spy(text, { fileName: "XDATCAR" }, 16, SMALL_BATCH, false);
    expect(result.error).toBeNull();
    expect([...result.decoded].sort((a, b) => a - b)).toEqual([2, 3, 4, 5]);
  });
});
// A text read through the page's pipeline: the file's head as the page reads it, then the worker's read. The messages are returned.
async function readMessages(text: string, options: { fileName: string }): Promise<ReadMessage[]> {
  const file = new Blob([new TextEncoder().encode(text)]);
  const source = new TextFrameSource(
    options.fileName,
    file,
    await openSource(file),
    handoffOf(await pageHead(file, options)),
  );
  const posted: ReadMessage[] = [];
  const context = {
    options,
    binary: null,
    choices: normalizationChoices({ cell: {}, input: { convention: null }, bonds: [] }),
  };
  await new TrajectoryRead({
    source,
    context,
    makeDecoder: createDecoder,
    executor: inlineExecutor(),
    native: recordingSink((message) => posted.push(message)),
    batchBytes: SMALL_BATCH,
    post: (message) => posted.push(message as ReadMessage),
  }).run();
  return posted;
}

describe("a frame that fails keeps the frames before it (R-b)", () => {
  it("gives the frames before the failing one, then the error", async () => {
    const text = DUMP_SHUFFLED.replace(/(ITEM: TIMESTEP\n300[\s\S]*?ITEM: ATOMS id type xs ys zs\n)1 /, "$17 ");
    const posted = await readMessages(text, DUMP_OPTIONS);
    const frames = posted.flatMap((message) => (message.kind === "frames" ? message.frames : []));
    expect(frames).toHaveLength(2);
    const error = posted.find((message) => message.kind === "error");
    expect(error).toMatchObject({ kind: "error", message: expect.stringContaining("frame 3") });
    expect(posted[posted.length - 1]).toMatchObject({ kind: "done" });
  });
});
