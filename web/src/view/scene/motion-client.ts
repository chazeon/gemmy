// Each read owns a motion worker. The same worker handles edits until the tab cancels it.

import {
  type ChemFileMessage,
  type ChemFileRequest,
  type FirstFrameMessage,
  type FirstRequest,
  type MotionMessage,
  type OpenRequest,
  WARM_PARSER,
} from "@/build/motion/protocol";
import {
  type RangeAcknowledgement,
  type RunCachedFrames,
  type RunEdit,
  type RunPriority,
  type RunRange,
  type RunReply,
  type RunSetup,
} from "@/build/motion/run-protocol";
import { frameViews, transferList } from "@/build/motion/transfer";
import { type WindowError, type WindowReply, type WindowRequest } from "@/build/motion/window-protocol";
import { workerBudget } from "@/build/motion/worker-budget";
import { type ReadContext } from "@/build/trajectory/read-context";
import { errorText } from "@/core/errors";
import { type Frame } from "@/core/model/frames";
import { type HeadHandoff } from "@/read/structure/head";
import { motionMeta, motionUrl } from "./compiler";

export interface MotionHandle {
  edit(edit: Omit<RunEdit, "kind" | "preview">): void;
  // Tells the run the page has installed its publication of this read at `frames` frames: the read's later hold point waits for it.
  installed?(read: number, frames: number): void;
  prioritize(frame: number, seek: boolean): void;
  window(run: number, center: number): void;
  cancel(): void;
}

function startWorker(name?: string): Worker {
  const content = motionMeta();
  if (content === null) throw new Error("This page has no motion worker, so it cannot open a trajectory.");
  const address = motionUrl(content, location.href);
  try {
    return new Worker(address, { type: "module", name });
  } catch (error) {
    throw new Error(`The trajectory reader could not start: ${errorText(error)}`);
  }
}

export interface TrajectoryHandlers {
  onRun: (reply: RunReply, installed?: RangeAcknowledgement) => void;
  onDone: (note: string | null) => void;
  onIndex: (frames: number) => void;
  onError: (message: string) => void;
  cachedFrames: (first: number, last: number) => Frame[];
  onWindow: (reply: WindowReply | WindowError) => void;
}

export interface TrajectoryOpening {
  file: File;
  context: ReadContext;
  head: HeadHandoff | null;
  setup: RunSetup;
  read: number;
}

let ready: { coordinator: Worker; parser?: Worker } | undefined;

// The page starts both scripts before a file is chosen. The first read takes ownership.
export function warmTrajectory(): void {
  if (motionMeta() === null) return;
  try {
    const coordinator = startWorker();
    const prepared: NonNullable<typeof ready> = { coordinator };
    ready = prepared;
    coordinator.onerror = () => {
      coordinator.terminate();
      prepared.parser?.terminate();
      ready = undefined;
    };
    if (workerBudget(navigator.hardwareConcurrency, 1).parse === 0) {
      coordinator.postMessage({ kind: "prepare" } satisfies MotionMessage);
      return;
    }
    const parser = startWorker(WARM_PARSER);
    prepared.parser = parser;
    const { port1, port2 } = new MessageChannel();
    parser.postMessage({ kind: "bind-warm-parser" }, [port1]);
    coordinator.postMessage({ kind: "prepare", parser: port2 } satisfies MotionMessage, [port2]);
    parser.onerror = ({ message }) => {
      parser.terminate();
      coordinator.postMessage({ kind: "warm-parser-error", message } satisfies MotionMessage);
    };
  } catch {
    // A read retries startup on demand and reports a failure through its own handler.
  }
}

export function openTrajectory(opening: TrajectoryOpening, handlers: TrajectoryHandlers): MotionHandle {
  const prepared = ready;
  ready = undefined;
  const { onRun, onDone, onIndex, onError, onWindow, cachedFrames } = handlers;
  let worker: Worker | null = null;
  let preview: MessagePort | undefined;
  const ports = new Map<number, MessagePort>();
  const handle: MotionHandle = {
    edit(edit) {
      const { port1, port2 } = new MessageChannel();
      preview?.close();
      preview = port1;
      port1.onmessage = ({ data }) => onRun(data);
      worker?.postMessage({ kind: "run-edit", ...edit, preview: port2 } satisfies RunEdit, [port2]);
    },
    prioritize(frame, seek) {
      worker?.postMessage({ kind: "run-priority", frame, seek } satisfies RunPriority);
    },
    window(run, center) {
      worker?.postMessage({ kind: "window-request", run, center } satisfies WindowRequest);
    },
    cancel() {
      preview?.close();
      for (const port of ports.values()) port.close();
      ports.clear();
      worker?.terminate();
      prepared?.parser?.terminate();
      worker = null;
    },
  };
  try {
    worker = prepared?.coordinator ?? startWorker();
  } catch (error) {
    onError(errorText(error));
    return handle;
  }
  const started = worker;
  started.onmessage = (event: MessageEvent<MotionMessage>) => {
    if (worker !== started) return;
    const message = event.data;
    if (message.kind === "run-port") {
      const { id, port } = message;
      ports.set(id, port);
      port.onmessage = ({ data }: MessageEvent<RunRange>) => {
        onRun(data, (error) =>
          port.postMessage({ id: data.delivery!, error: error === undefined ? undefined : errorText(error) }),
        );
      };
    } else if (message.kind === "run-port-closed") {
      ports.get(message.id)!.close();
      ports.delete(message.id);
    } else if (message.kind === "run-frame-request") {
      const { id, first, last } = message;
      const frames = cachedFrames(first, last);
      started.postMessage(
        { kind: "run-cached-frames", id, frames } satisfies RunCachedFrames,
        transferList(frameViews(frames)),
      );
    } else if (message.kind === "done") {
      onDone(message.note);
    } else if (message.kind === "index") {
      onIndex(message.frames);
    } else if (message.kind === "error") {
      handle.cancel();
      onError(message.message);
    } else if (message.kind === "window-reply" || message.kind === "window-error") {
      onWindow(message);
    } else if (isRunReply(message)) {
      onRun(message);
    }
  };
  started.onerror = (event: ErrorEvent) => {
    if (worker !== started) return;
    handle.cancel();
    onError(`The trajectory reader could not run: ${event.message || "the worker failed"}`);
  };
  const { file, context, head, setup, read } = opening;
  const request: OpenRequest = {
    kind: "open",
    file,
    context,
    head,
    setup,
    read,
    cores: navigator.hardwareConcurrency,
    hold: "none",
  };
  started.postMessage(request);
  return handle;
}

const RUN_REPLIES: ReadonlySet<string> = new Set<RunReply["kind"]>([
  "run-opened",
  "run-range",
  "run-provisional",
  "run-frames-decoded",
  "run-read-ended",
  "run-edited",
  "run-settled",
  "run-failed",
  "run-edit-rejected",
]);

function isRunReply(message: MotionMessage): message is RunReply {
  return RUN_REPLIES.has(message.kind);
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
