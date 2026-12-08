// Test-only (the read's contract): a read of `text` through a byte source that yields `chunkBytes` chunks and counts the ones
// it pulls, with an executor that counts the frames each parse decodes (the head's decode of frame 1 is not a parse). Returns the
// messages in the order the read gave them (read-sink.ts ReadMessage), the frame numbers decoded (in order, one per decode), the
// chunks pulled, and the error message with the pulls made when the run ended on it. `seekable` false uses a real gzip file.

import { gzipSync } from "node:zlib";
import { openSource } from "@/read/gzip/source";
import { inlineExecutor } from "../../src/build/motion/pool";
import { type ParseExecutor, type ParseRequest } from "../../src/build/motion/pool-protocol";
import { TextFrameSource as RefTextSource } from "../../src/build/trajectory/frame-source";
import { TrajectoryRead as RefRead } from "../../src/build/trajectory/read-job";
import { createDecoder } from "../../src/read/structure/decode";
import { handoffOf } from "../../src/read/structure/head";
import { normalizationChoices } from "../../src/read/structure/normalize/normalize";
import { type ReadStructureOptions } from "../../src/read/structure/read-prep";
import { type ReadMessage, recordingSink } from "./read-sink";
import { pageHead } from "./trajectory-read";

export async function readSpy(
  text: string,
  options: ReadStructureOptions,
  chunkBytes: number,
  batchBytes: number,
  seekable = true,
) {
  const bytes = new TextEncoder().encode(text);
  const file = new Blob([seekable ? bytes : gzipSync(bytes)]);
  const counts = { pulled: 0 };
  // The chunks from `from` on (a plain file's stream starts at the head's cursor).
  async function* chunks(from = 0): AsyncGenerator<Uint8Array> {
    for (let at = from; at < bytes.length; at += chunkBytes) {
      counts.pulled += 1;
      yield bytes.slice(at, at + chunkBytes);
    }
  }
  const source = seekable
    ? {
        seekable: true as const,
        size: bytes.length,
        slice: async (from: number, to: number) => bytes.slice(from, to),
        stream: (from?: number) => chunks(from),
      }
    : await openSource(file);
  const decoded: number[] = [];
  const inline = inlineExecutor();
  const executor: ParseExecutor = {
    lanes: 0,
    start: inline.start,
    run: async (request: ParseRequest) => {
      const reply = await inline.run(request);
      let at = request.job.first;
      if (reply.kind === "native") {
        for (let k = 0; k < reply.normalized.frames.length; k++) decoded.push(at + k + 1);
      } else if (reply.kind === "parsed") {
        for (const { frames } of reply.decoded.runs) {
          for (let k = 0; k < frames.count; k++) decoded.push(at + k + 1);
          at += frames.count;
        }
      }
      return reply;
    },
    close: () => undefined,
  };
  const messages: ReadMessage[] = [];
  const spy = { error: null as string | null, pulledAtError: null as number | null };
  const head = await pageHead(file, options);
  const read = new RefRead({
    source: new RefTextSource(options.fileName, file, source as never, handoffOf(head)),
    context: {
      options,
      binary: null,
      choices: normalizationChoices({ cell: {}, input: { convention: null }, bonds: [] }),
    },
    makeDecoder: createDecoder,
    executor,
    batchBytes,
    native: recordingSink(
      (message) => messages.push(message),
      (failure) => {
        if (failure === null) return;
        spy.error = failure;
        spy.pulledAtError = counts.pulled;
      },
    ),
    post: (message) => messages.push(message as ReadMessage),
  });
  await read.run();
  return {
    kinds: messages.map((message) => message.kind),
    messages,
    decoded,
    pulled: counts.pulled,
    error: spy.error,
    pulledAtError: spy.pulledAtError,
  };
}
