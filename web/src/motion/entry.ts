// The motion worker (motion.js): reads a trajectory file (trajectory/read-job.ts) and posts its frames to the page. A module
// worker built with its own copy of the structure reader, so the page never parses a trajectory and the file is never read
// whole. The page starts it through scene/motion-client.ts. The same bundle is the bake worker when it is started under
// BAKE_WORKER_NAME (bake-sink.ts), and the parse worker under PARSE_WORKER_NAME (pool.ts).
import { openSource } from "../bytes/source";
import { chemfilesModule, openBlobSteps, readChemFile, readFirstFrame } from "../binary/chemfiles";
import { type BinarySetup, StepsRuntime, unitLattice } from "../binary/steps";
import { errorText } from "../errors";
import { initStructureReader } from "../structure/fastatoms";
import { BinaryFrameSource } from "../trajectory/binary-source";
import { TextFrameSource } from "../trajectory/frame-source";
import { TrajectoryRead } from "../trajectory/read-job";
import { batchSpecOf } from "./bake";
import { BAKE_WORKER_NAME, type BakeSink, startBake } from "./bake-sink";
import { type BakeWorkerScope, runBakeWorker } from "./bake-worker";
import { PARSE_WORKER_NAME, readExecutor } from "./pool";
import { type ParseWorkerScope, runParseWorker } from "./parse-worker";
import type { ChemFileRequest, FirstRequest, MotionMessage, OpenRequest, Post, RetuneRequest } from "./protocol";

// A dedicated worker's global scope, which the page's DOM types do not name.
interface WorkerScope {
  name: string;
  onmessage: ((event: MessageEvent<MotionMessage>) => void) | null;
  postMessage(message: MotionMessage, transfer: Transferable[]): void;
}

const scope = globalThis as unknown as WorkerScope;
const post: Post = (message, transfer) => scope.postMessage(message, transfer);

// The read's bake, kept after the read so that a retune can run pass 2 again. Null until the open has rules.
let bake: BakeSink | null = null;

// The test hook's hold on the read (OpenRequest.hold): released by the page's "release" message. Null when the read is not held.
let held: { released: Promise<void>; release: () => void } | null = null;

function releasable(): { released: Promise<void>; release: () => void } {
  let release = () => {};
  const released = new Promise<void>((ok) => {
    release = ok;
  });
  return { released, release };
}

if (scope.name === BAKE_WORKER_NAME) {
  runBakeWorker(scope as unknown as BakeWorkerScope);
} else if (scope.name === PARSE_WORKER_NAME) {
  runParseWorker(scope as unknown as ParseWorkerScope);
} else {
  // "open" starts the read, "retune" re-bakes it and "release" lets a held read go on; the other kinds are the worker's own replies, so they are ignored here.
  scope.onmessage = (event) => {
    if (event.data.kind === "open") void open(event.data);
    else if (event.data.kind === "retune") retune(event.data);
    else if (event.data.kind === "release") held?.release();
    else if (event.data.kind === "first") void firstFrame(event.data);
    else if (event.data.kind === "chem-file") void chemFile(event.data);
  };
}

// Setting up the read can fail before the read starts (the reader, the file's first bytes); a failure after that is posted by
// the read itself.
async function open(request: OpenRequest): Promise<void> {
  try {
    await initStructureReader();
    bake = request.bake === null ? null : startBake(request.bake, post);
    const spec = request.bake === null ? null : batchSpecOf(request.bake, request.kept);
    // A binary file's frames are read from its reader in the parse (binary/steps.ts); a text file is read in its own bytes.
    const binary =
      request.binary === null
        ? null
        : { steps: new StepsRuntime(request.binary.setup, openBlobSteps), first: request.binary.first };
    const steps = binary?.steps ?? null;
    const source =
      binary === null
        ? new TextFrameSource(request.options.fileName, request.options, request.file, await openSource(request.file))
        : new BinaryFrameSource(binary.steps, binary.first);
    held = request.hold === "none" ? null : releasable();
    const read = new TrajectoryRead({
      source,
      options: request.options,
      executor: readExecutor(request.cores, request.file.size, spec, steps),
      bake,
      mode: request.mode,
      post,
      hold: held === null ? undefined : { at: request.hold, released: held.released },
      periodic: request.periodic,
      kept: request.kept,
    });
    await read.run();
  } catch (error) {
    post({ kind: "error", message: errorText(error) }, []);
  }
}

// The first frame of a binary trajectory: its fractional coordinates and its cell, for the page to compile frame 1 from. The
// reader is closed once it has the frame.
async function firstFrame(request: FirstRequest): Promise<void> {
  // Frame 1 alone needs no identity and no box (its positions go to the page as the file has them), so the setup names none.
  const setup: BinarySetup = {
    file: request.file,
    name: request.name,
    chemfiles: request.chemfiles,
    pbc: [true, true, true],
    box: { lattice: unitLattice(), corner: [0, 0, 0] },
    identity: { numbers: null, types: null, labels: null },
  };
  const steps = new StepsRuntime(setup, openBlobSteps);
  try {
    const topology =
      request.topology === null
        ? null
        : {
            bytes: new Uint8Array(await request.topology.file.arrayBuffer()),
            name: request.topology.name,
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
    const file = await readChemFile(await chemfilesModule(), request.name, request.bytes, request.chemfiles);
    post({ kind: "chem-file-read", ...file }, [file.positions.buffer as ArrayBuffer]);
  } catch (error) {
    post({ kind: "error", message: errorText(error) }, []);
  }
}

// A retune is pass 2 again over the candidates the bake kept, with the new options.
function retune(request: RetuneRequest): void {
  bake?.retune({ hysteresis: request.hysteresis, debounce: request.debounce });
}
