// The parse worker's loop (motion.md §11.9; pool.ts starts it under PARSE_WORKER_NAME, from this same bundle). The worker is
// first given its rules (when the read has a bake: pass 1's spec), then each request is parsed by parse-batch.ts once the
// reader's wasm has loaded (a failed load gives every request a refusal, from the parse). Its replies go back with their
// typed arrays' buffers transferred, never copied.
import type { BatchSpec } from "../compile/candidates";
import { openBlobFrames } from "../binary/chemfiles";
import { StepsRuntime } from "../binary/steps";
import { initStructureReader } from "../structure/fastatoms";
import { parseBatch } from "./parse-batch";
import { transferList } from "./transfer";
import type { ParseReply, ParseRequest, ParseRules, ParseSetup } from "./pool-protocol";

// The worker's global scope, which the page's DOM types do not name.
export interface ParseWorkerScope {
  onmessage: ((event: MessageEvent<ParseRequest | ParseRules | ParseSetup>) => void) | null;
  postMessage(message: ParseReply, transfer: Transferable[]): void;
}

export function runParseWorker(scope: ParseWorkerScope): void {
  // The requests wait for the load, whatever it gives: a failed load is the parse's own refusal (readFrameBatch then fails).
  const loaded = initStructureReader().catch(() => undefined);
  let rules: BatchSpec | null = null;
  // A binary read's reader, opened by the first binary request (binary/chemfiles.ts).
  let steps: StepsRuntime | null = null;
  scope.onmessage = (event) => {
    const message = event.data;
    if (message.kind === "rules") {
      rules = message.spec;
      return;
    }
    if (message.kind === "setup") {
      steps = new StepsRuntime(message.binary, openBlobFrames);
      return;
    }
    // The rules and the setup come before the first request (messages keep their order), so this request has them.
    const spec = rules;
    const runtime = steps;
    void loaded
      .then(() => parseBatch(message, spec, runtime))
      .then((reply) => scope.postMessage(reply, transfersOf(reply)));
  };
}

// The buffers of a reply's arrays, which move with the message.
function transfersOf(reply: ParseReply): Transferable[] {
  if (reply.kind === "refused") return [];
  const views: ArrayBufferView[] = reply.frames.flatMap((frame) =>
    [frame.scaled, frame.ids, frame.identity.numbers, frame.identity.types].filter((view) => view !== null),
  );
  for (const pairs of reply.candidates?.frames ?? []) views.push(pairs.i, pairs.j, pairs.shift, pairs.distance);
  return transferList(views);
}
