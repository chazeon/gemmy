// A replay owns one disposable parse worker. Closing it releases the Wasm heap as well as the decoder's buffers.
import { createDecoder } from "@/read/structure/decode";
import { type Decoder, type DecodeSetup, type NormalizeContext } from "@/read/structure/read-types";
import { spawnParseWorker } from "./parse-lane";
import { workerPool } from "./pool";
import { type ReadSetup } from "./pool-protocol";

export async function openReplayDecoder(
  decode: DecodeSetup,
  context: NormalizeContext,
): Promise<Pick<Decoder, "decode" | "close">> {
  const setup: ReadSetup = { decode, context };
  if (typeof Worker === "undefined") return createDecoder(decode);
  const worker = workerPool(1, spawnParseWorker);
  let fallback: Promise<Decoder> | undefined;
  // Open a local decoder only if the parse worker cannot start or stops.
  worker.start(setup, {
    async decode(job, lean) {
      fallback ??= createDecoder(decode);
      return (await fallback).decode(job, lean);
    },
  });
  return {
    async decode(job, lean) {
      const reply = await worker.run({ kind: "parse", batch: job.first, job, plain: true, lean });
      if (reply.kind === "refused") throw new Error(reply.message);
      if (reply.kind !== "parsed") throw new Error("A replay batch must contain decoded frames.");
      return reply.decoded;
    },
    close: () => {
      worker.close();
      void fallback?.then((decoder) => decoder.close());
    },
  };
}
