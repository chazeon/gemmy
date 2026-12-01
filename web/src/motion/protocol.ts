// The messages between the page and the motion worker (motion/entry.ts), as one union that both sides import. The page
// sends one "open" message, then a "retune" for each change of the hysteresis or debounce once the bake is in, and a
// "release" to let a held read go on (the test hook's). It also sends "first", to get a binary trajectory's first frame,
// and "chem-file", to read a PDB or GRO on its own; the worker answers them with "first-frame" and "chem-file-read". The
// worker answers the open with "frames" batches, then one "done" and, with rules, one "bake". The file's exact frame
// count comes as one "index", as soon as the source knows it (a binary file's right after it opens, a text file's when its
// scanner ends), so before the "done". Or the worker answers with one "error", after which no more come. A "bake-failed"
// says the bake broke while the read goes on. After a "bake" the worker stays, and each "retune" is answered with one more
// "bake". Types only: each side has its own code for the messages.
import type { BakedPairs, BakeRules } from "../compile/baked";
import type { ChemFile } from "../binary/first";
import type { BinarySetup } from "../binary/steps";
import type { ReadStructureOptions } from "../structure/fastatoms";
import type { Structure } from "../structure/structure";
import type { PageFrame } from "../trajectory/store";
import type { Vec3 } from "../types";

// The test hook's hold on a read (OpenRequest.hold).
export type ReadHold = "none" | "first" | "after";

// What a read is for. "read" reads the frames and indexes the file (the first open does). "rebake" reads the file again for
// its bake only: the page keeps its frames, so no frame batch is sent and no index message comes.
export type ReadMode = "read" | "rebake";

// The page's request: the dropped file (a File is sent by structured clone, so the worker reads it itself) and the read
// options (the same ones readStructure takes for a single frame). `bake` is the rules the bake reads (compile/baked.ts),
// or null for a scene with no bond or polyhedron rule: then no bake message comes.
export interface OpenRequest {
  kind: "open";
  file: File;
  options: ReadStructureOptions;
  bake: BakeRules | null;
  mode: ReadMode;
  // The page's logical cores (navigator.hardwareConcurrency): the parse pool has one worker fewer (motion.md §11.9).
  cores: number;
  // The test hook's hold (ReadInput.hold): the read waits for a "release" message, before its first
  // frames are published ("first") or once its first batch is posted ("after"). "none" in production.
  hold: ReadHold;
  // A binary trajectory (DCD, XTC, TRR): its setup and the first frame's Structure, which the page compiled (null for a text
  // file, which the worker reads itself).
  binary: BinaryOpen | null;
  // The axes the frames are unwrapped along: the config's periodic axes (the same as `bake.pbc`, which an atoms-only scene lacks).
  periodic: [boolean, boolean, boolean];
  // The file indices of the atoms the page keeps, when far atoms were left out (far-atoms.ts); null keeps every atom.
  kept: number[] | null;
}

// A binary read's start: the file's setup (binary/steps.ts) and frame 1's Structure, the page's own.
export interface BinaryOpen {
  setup: BinarySetup;
  first: Structure;
}

// The first frame of a binary trajectory, asked for before the page compiles it: the worker reads frame 1 and replies with
// its fractional coordinates and cell. A PDB or GRO topology is read by the worker too (chemfiles reads it), so the reply
// names its atoms' elements and names (their labels); with no such topology the request names none and the lists are empty.
export interface FirstRequest {
  kind: "first";
  file: Blob;
  name: string;
  // The chemfiles format names of the trajectory and of the topology (a PDB or GRO), when the topology is one.
  chemfiles: string;
  topology: { file: Blob; name: string; chemfiles: string } | null;
}

export interface FirstFrameMessage {
  kind: "first-frame";
  // Frame 1's Cartesian positions (flat) as the file has them, and its cell rows (all zero when the file has no cell).
  positions: Float64Array;
  lattice: [Vec3, Vec3, Vec3];
  elements: string[];
  labels: string[];
  residues: number[];
}

// A PDB or GRO to read on its own (a chemfiles file with no trajectory): the worker replies with its atoms, positions and cell.
export interface ChemFileRequest {
  kind: "chem-file";
  name: string;
  bytes: Uint8Array;
  // The chemfiles format name (PDB or GRO).
  chemfiles: string;
}

export interface ChemFileMessage extends ChemFile {
  kind: "chem-file-read";
}

// Frames in file order, as the page holds them (Float32 fractional coordinates). Each frame's fractional buffer is
// transferred with the message, not copied. `progress` is the share of the file read so far (0 to 1); a batch may hold no
// frames when only the progress moved. `structure` is frame 1's Structure, on the first batch that holds frames and on no
// other (null there). `consumed` is the file's bytes that the frames so far end at (the bytes parsed, which trail the
// read), or null for a gzip file, whose bytes are not the file's own (its frame count is then estimated from the share).
export interface FramesBatch {
  kind: "frames";
  frames: PageFrame[];
  progress: number;
  structure: Structure | null;
  consumed: number | null;
  // Frame 1's whole cells per atom and axis (pageBase): the page's frames are kept less them. Sent with the batch that has
  // frame 1 (the one `structure` comes with), and null on every other batch.
  base: Float64Array | null;
}

// The file is read to its end. `note` is the R15 note for a cut-short last frame, or null. A truncated gzip file ends in
// an error instead (its DecompressionStream fails at the cut), so it gets no done.
export interface DoneMessage {
  kind: "done";
  note: string | null;
}

// The bake (docs/plans/motion.md §4): every bond's and every center–ligand link's alive runs over the whole file. It
// comes once, after "done", when the open request had rules. `fullSearches` is how many full neighbor searches pass 1
// ran (each batch's first frame, plus each skin rebuild), and `milliseconds` the bake's time in the worker (pass 1 and pass 2), for the plan's numbers.
export interface BakeMessage {
  kind: "bake";
  bonds: BakedPairs;
  links: BakedPairs;
  fullSearches: number;
  milliseconds: number;
}

// The file's exact frame count (trajectory/read-job.ts postIndex): the count the read ends with (R15). It comes once, as
// soon as the source knows it: a binary file's right after it opens, a text file's when the scanner reaches the file's end
// (a gzip file's scanner ends with the read, so its count comes late, and an estimate stands in until then). A rebake gets none.
export interface IndexMessage {
  kind: "index";
  frames: number;
}

// The read failed. The page must discard the whole partial trajectory, including the frames posted before this message:
// the frames are not a complete read of the file.
export interface ErrorMessage {
  kind: "error";
  message: string;
}

// The page's request, once the bake is in: the same candidates baked again with these hysteresis and debounce (the worker
// keeps them). The hysteresis must not exceed the band the bake's candidates cover (motion/bake.ts Baker.retune).
export interface RetuneRequest {
  kind: "retune";
  hysteresis: number;
  debounce: number;
}

// The page's request to let a held read go on (the test hook's, see OpenRequest.hold).
export interface ReleaseRequest {
  kind: "release";
}

// The bake failed (the bake worker stopped or threw, or the inline bake threw). The read goes on: the frames are still
// good, and the page keeps them without a bake. No bake comes after it, and a retune gets none either.
export interface BakeFailedMessage {
  kind: "bake-failed";
  message: string;
}

// What the worker posts: one message, with the buffers that move with it.
export type Post = (message: MotionMessage, transfer: Transferable[]) => void;

export type MotionMessage =
  | OpenRequest
  | FirstRequest
  | FirstFrameMessage
  | ChemFileRequest
  | ChemFileMessage
  | RetuneRequest
  | ReleaseRequest
  | FramesBatch
  | DoneMessage
  | BakeMessage
  | IndexMessage
  | ErrorMessage
  | BakeFailedMessage;
