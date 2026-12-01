// The page's side of the motion worker (motion.js): starts it on a dropped trajectory file and hands each batch of frames
// to the page as it comes (ui/trajectory-load.ts is the caller).
import { errorText } from "../errors";
import type { BakeRules } from "../compile/baked";
import type {
  BakeMessage,
  ChemFileMessage,
  ChemFileRequest,
  BinaryOpen,
  FirstFrameMessage,
  FirstRequest,
  FramesBatch,
  MotionMessage,
  OpenRequest,
  ReleaseRequest,
  ReadMode,
  ReadHold,
  RetuneRequest,
} from "../motion/protocol";
import type { ReadStructureOptions } from "../structure/fastatoms";
import { motionMeta, motionUrl } from "./compiler";

let worker: Worker | null = null;
// How the next read is held (ReadHold). Only the browser test hook sets it (ui/test-hooks.ts).
let holdRead: ReadHold = "none";

export function setReadHold(hold: ReadHold): void {
  holdRead = hold;
}

// Lets the held read of the current worker go on.
export function releaseRead(): void {
  worker?.postMessage({ kind: "release" } satisfies ReleaseRequest);
}

// A new worker, from the page's gemmy-motion meta (checked by the same rules as the compiler's, scene/compiler.ts). A page
// without the meta has no worker, and says so; a worker the browser cannot start says that.
function startWorker(): Worker {
  const content = motionMeta();
  if (content === null) throw new Error("This page has no motion worker, so it cannot open a trajectory.");
  const address = motionUrl(content, location.href);
  try {
    return new Worker(address, { type: "module" });
  } catch (error) {
    throw new Error(`The trajectory reader could not start: ${errorText(error)}`);
  }
}

// What the page does with the worker's messages (protocol.ts). onFrames gets each batch as it is ready; onDone gets the
// note once the file is read to its end; onBake gets the bake, after onDone, when the read was given rules; onError
// gets the message of a failed read; onIndex gets a plain file's exact frame count. The page discards a failed read's
// frames and its bake. onBake also gets each retune's bake (retuneBake).
export interface TrajectoryHandlers {
  onFrames: (batch: FramesBatch) => void;
  onDone: (note: string | null) => void;
  onBake: (bake: BakeMessage) => void;
  onBakeFailed: (message: string) => void;
  onIndex: (frames: number) => void;
  onError: (message: string) => void;
}

// Reads `file` in the motion worker, baking with `bake` (null: no bake), in `mode` (protocol.ts ReadMode). A call cancels
// the read before it. After onBake the worker stays, idle, to answer
// retuneBake; cancel() or the next open ends it. After onDone without rules, or after onError, the worker is gone.
export function openTrajectory(
  file: File,
  options: ReadStructureOptions,
  bake: BakeRules | null,
  mode: ReadMode,
  handlers: TrajectoryHandlers,
  binary: BinaryOpen | null,
  periodic: [boolean, boolean, boolean],
  kept: number[] | null,
): void {
  const { onFrames, onDone, onBake, onBakeFailed, onIndex, onError } = handlers;
  cancel();
  try {
    worker = startWorker();
  } catch (error) {
    onError(errorText(error));
    return;
  }
  const started = worker;
  // A handler from a worker that is no longer the current one (canceled, or replaced) does nothing.
  started.onmessage = (event: MessageEvent<MotionMessage>) => {
    if (worker !== started) return;
    const message = event.data;
    if (message.kind === "frames") {
      onFrames(message);
    } else if (message.kind === "done") {
      // With rules the bake is still to come, so the worker stays until it has sent it.
      if (bake === null) cancel();
      onDone(message.note);
    } else if (message.kind === "bake") {
      onBake(message);
    } else if (message.kind === "bake-failed") {
      onBakeFailed(message.message);
    } else if (message.kind === "index") {
      onIndex(message.frames);
    } else if (message.kind === "error") {
      cancel();
      onError(message.message);
    }
  };
  started.onerror = (event: ErrorEvent) => {
    if (worker !== started) return;
    cancel();
    onError(`The trajectory reader could not run: ${event.message || "the worker failed"}`);
  };
  const request: OpenRequest = {
    kind: "open",
    file,
    options,
    bake,
    mode,
    cores: navigator.hardwareConcurrency,
    hold: holdRead,
    binary,
    periodic,
    kept,
  };
  started.postMessage(request);
}

// The first frame of a binary trajectory: its fractional coordinates and cell, read by a worker of its own before the page
// compiles frame 1. The worker is stopped after its reply.
export function firstFrameOf(request: Omit<FirstRequest, "kind">): Promise<FirstFrameMessage> {
  return new Promise((resolve, reject) => {
    const started = startWorker();
    started.onmessage = (event: MessageEvent<MotionMessage>) => {
      started.terminate();
      const message = event.data;
      if (message.kind === "first-frame") resolve(message);
      else if (message.kind === "error") reject(new Error(message.message));
    };
    started.onerror = (event: ErrorEvent) => {
      started.terminate();
      reject(new Error(`The trajectory reader could not run: ${event.message || "the worker failed"}`));
    };
    started.postMessage({ kind: "first", ...request } satisfies FirstRequest);
  });
}

// A PDB or GRO's atoms, positions and cell, read by chemfiles in a worker of its own (the module is 6 MB and loads only here).
export function readChemFileIn(request: Omit<ChemFileRequest, "kind">): Promise<ChemFileMessage> {
  return new Promise((resolve, reject) => {
    const started = startWorker();
    started.onmessage = (event: MessageEvent<MotionMessage>) => {
      started.terminate();
      const message = event.data;
      if (message.kind === "chem-file-read") resolve(message);
      else if (message.kind === "error") reject(new Error(message.message));
    };
    started.onerror = (event: ErrorEvent) => {
      started.terminate();
      reject(new Error(`The structure reader could not run: ${event.message || "the worker failed"}`));
    };
    started.postMessage({ kind: "chem-file", ...request } satisfies ChemFileRequest);
  });
}

// Asks the current worker to bake its candidates again with this hysteresis and debounce. Its bake comes to the onBake the
// open was given. Only after that bake: the worker keeps the candidates of the open's read.
export function retuneBake(hysteresis: number, debounce: number): void {
  const request: RetuneRequest = { kind: "retune", hysteresis, debounce };
  worker?.postMessage(request);
}

// Stops the read in progress, if any: the worker is terminated, so no more batches come from it.
export function cancel(): void {
  worker?.terminate();
  worker = null;
}
