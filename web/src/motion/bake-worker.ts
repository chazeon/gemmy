// The bake worker's loop (bake-sink.ts starts it): it owns the Baker of a read. The requests come in file order: start
// (the rules; the reader's wasm is loaded for the neighbor search), frames (copies of a batch's frames, pushed in order),
// finish (the bake, posted back to the motion worker) and retune (the bake again over the same candidates). A failure is
// posted as an error, after which the motion worker reports it to the page.
import { errorText } from "../errors";
import { initStructureReader } from "../structure/fastatoms";
import { neighborPairsBatch } from "../structure/neighbors";
import { Baker } from "./bake";
import { type BakeReply, type BakeRequest, postBake } from "./bake-sink";
import type { ErrorMessage } from "./protocol";

// The bake worker's global scope, which the page's DOM types do not name.
export interface BakeWorkerScope {
  onmessage: ((event: MessageEvent<BakeRequest>) => void) | null;
  postMessage(message: unknown, transfer: Transferable[]): void;
  close(): void;
}

export function runBakeWorker(scope: BakeWorkerScope): void {
  const post = (message: unknown, transfer: Transferable[]) => scope.postMessage(message, transfer);
  let baker: Baker | null = null;
  // Each request waits for the one before it, so the start has finished before the first frames are pushed.
  let queue: Promise<void> = Promise.resolve();
  scope.onmessage = (event) => {
    queue = queue.then(() => handle(event.data)).catch((error: unknown) => fail(error));
  };

  async function handle(request: BakeRequest): Promise<void> {
    if (request.kind === "start") {
      await initStructureReader();
      baker = new Baker(request.rules, neighborPairsBatch);
      const ready: BakeReply = { kind: "ready" };
      post(ready, []);
    } else if (request.kind === "frames") {
      bakerOf(baker).push(request.frames);
    } else if (request.kind === "candidates") {
      bakerOf(baker).pushCandidates(request.batch);
    } else if (request.kind === "finish") {
      postBake(bakerOf(baker).finish(), post);
    } else {
      postBake(bakerOf(baker).retune(request.options), post);
    }
  }

  // A failed bake's baker is partly fed, so the worker stops here: no later bake would be right.
  function fail(error: unknown): void {
    const message: ErrorMessage = { kind: "error", message: errorText(error) };
    post(message, []);
    scope.close();
  }
}

// The read's baker, which the start request makes; a request before it is a bug in the motion worker.
function bakerOf(baker: Baker | null): Baker {
  if (baker === null) throw new Error("the bake worker has no rules yet");
  return baker;
}
