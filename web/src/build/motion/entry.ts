// The motion worker (motion.js): reads a trajectory file (build/trajectory/read-job.ts) and runs its run (run-read.ts: the driver of
// run-driver.ts over the engine's stream), posting the run's publications to the page. A module worker built with its own copy of
// the structure reader and the engine, so the page never parses a trajectory or searches its neighbors, and the file is never read
// whole. The page starts it through view/scene/motion-client.ts. The same bundle is the parse worker under PARSE_WORKER_NAME (pool.ts).

import { BinaryFrameSource } from "@/build/trajectory/binary-source";
import { TextFrameSource } from "@/build/trajectory/frame-source";
import { TrajectoryRead } from "@/build/trajectory/read-job";
import { errorText } from "@/core/errors";
import { chemfilesModule, openBlobSteps, readChemFile, readFirstFrame } from "@/read/binary/chemfiles";
import { type BinarySetup, StepsRuntime } from "@/read/binary/steps";
import { openSource } from "@/read/gzip/source";
import { createDecoder } from "@/read/structure/decode";
import { initStructureReader } from "@/read/structure/fastatoms";
import { type HeadHandoff } from "@/read/structure/head";
import { fastatomsSearch } from "./pair-search";
import { PARSE_WORKER_NAME, spawnParseWorker } from "./parse-lane";
import { type ParseWorkerScope, runParseWorker } from "./parse-worker";
import { readExecutor } from "./pool";
import {
  type ChemFileRequest,
  type FirstRequest,
  type MotionMessage,
  type OpenRequest,
  type Post,
  WARM_PARSER,
} from "./protocol";
import { openReplayDecoder } from "./replay-decoder";
import { type RunRequest } from "./run-protocol";
import { RunRead } from "./run-read";
import { type WindowRequest } from "./window-protocol";

// A dedicated worker's global scope, which the page's DOM types do not name.
interface WorkerScope {
  name: string;
  onmessage: ((event: MessageEvent<MotionMessage>) => void) | null;
  postMessage(message: MotionMessage, transfer: Transferable[]): void;
}

const scope = globalThis as unknown as WorkerScope;
const post: Post = (message, transfer) => scope.postMessage(message, transfer);

// The read's run stays open for edits.
let run: RunRead | null = null;
// The requests that reached the worker before its read started its run (the reader is still starting): they go to it once it is made.
const early: (RunRequest | WindowRequest)[] = [];
let initialized: Promise<void> | null = null;
let warmParser: ReturnType<typeof spawnParseWorker> | undefined;
let warmFailure: ((event: ErrorEvent) => void) | undefined;

if (scope.name === PARSE_WORKER_NAME) {
  runParseWorker(scope as unknown as ParseWorkerScope);
} else if (scope.name === WARM_PARSER) {
  void initStructureReader().catch(() => {});
  scope.onmessage = ({ ports: [port] }) => runParseWorker(port);
} else {
  scope.onmessage = (event) => {
    const message = event.data;
    if (message.kind === "prepare") {
      initialized ??= initStructureReader();
      if (message.parser !== undefined) {
        warmParser = spawnParseWorker(undefined, message.parser);
        warmFailure = warmParser.fail;
      }
      // The open request reports reader initialization errors through its normal error reply.
      void initialized.catch(() => {});
    } else if (message.kind === "warm-parser-error") {
      warmParser?.terminate();
      warmParser = undefined;
      warmFailure!(new ErrorEvent("error", { message: message.message }));
    } else if (message.kind === "open") void open(message);
    else if (message.kind === "run-edit" || message.kind === "run-priority" || message.kind === "run-cached-frames")
      toRun(message);
    else if (message.kind === "window-request") toRun(message);
    else if (message.kind === "first") void firstFrame(message);
    else if (message.kind === "chem-file") void chemFile(message);
  };
}

function toRun(request: RunRequest | WindowRequest): void {
  if (run === null) early.push(request);
  else run.receive(request);
}

// Setting up the read can fail before the read starts (the reader, the file's first bytes); a failure after that is posted by
// the read itself.
async function open(request: OpenRequest): Promise<void> {
  try {
    initialized ??= initStructureReader();
    await initialized;
    let nextPort = 0;
    const executor = readExecutor(request.cores, request.file.size, {
      connect(port) {
        const id = nextPort++;
        post({ kind: "run-port", id, port }, [port]);
        return () => post({ kind: "run-port-closed", id }, []);
      },
      spawn() {
        const parser = warmParser;
        warmParser = undefined;
        return parser ?? spawnParseWorker();
      },
    });
    const started = new RunRead({
      read: request.read,
      setup: request.setup,
      search: fastatomsSearch(),
      pool: executor.compilation,
      post,
      requestFrames: (message) => post(message, []),
    });
    run = started;
    for (const waiting of early.splice(0)) started.receive(waiting);
    const { context } = request;
    // A binary file's frames are counted by its reader (read/binary/steps.ts) and decoded from the file; a text file is read in its
    // own bytes.
    const source =
      context.binary === null
        ? new TextFrameSource(context.options.fileName, request.file, await openSource(request.file), textHead(request))
        : new BinaryFrameSource(new StepsRuntime(context.binary.setup, openBlobSteps), context.binary.first);
    const read = new TrajectoryRead({
      source,
      context,
      makeDecoder: createDecoder,
      makeReplayDecoder: openReplayDecoder,
      executor,
      post,
      native: started.sink,
    });
    await read.run();
  } catch (error) {
    post({ kind: "error", message: errorText(error) }, []);
  }
}

// A text trajectory's head, which the page handed over: a text read cannot start without it.
function textHead(request: OpenRequest): HeadHandoff {
  if (request.head === null) throw new Error(`${request.file.name}: the page gave no head for a text trajectory`);
  return request.head;
}

// The first frame of a binary trajectory: its fractional coordinates and its cell, for the page to compile frame 1 from. The
// reader is closed once it has the frame.
async function firstFrame(request: FirstRequest): Promise<void> {
  const setup: BinarySetup = { file: request.file, name: request.name, chemfiles: request.chemfiles };
  const steps = new StepsRuntime(setup, openBlobSteps);
  try {
    const topology =
      request.topology === null
        ? null
        : {
            bytes: new Uint8Array(await request.topology.file.arrayBuffer()),
            chemfiles: request.topology.chemfiles,
          };
    const first = await readFirstFrame(await chemfilesModule(), steps, topology);
    post({ kind: "first-frame", ...first }, [first.positions.buffer as ArrayBuffer]);
  } catch (error) {
    post({ kind: "error", message: errorText(error) }, []);
  } finally {
    steps.close();
  }
}

// A PDB or GRO opened on its own: its atoms, positions and cell, for the page to compile.
async function chemFile(request: ChemFileRequest): Promise<void> {
  try {
    const file = await readChemFile(await chemfilesModule(), request.bytes, request.chemfiles);
    post({ kind: "chem-file-read", ...file }, [file.positions.buffer as ArrayBuffer]);
  } catch (error) {
    post({ kind: "error", message: errorText(error) }, []);
  }
}
