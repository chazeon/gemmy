// The motion worker's requests and replies. The index can precede the final
// batch, and the coordinator remains open after "done" to answer edits.

import { type ReadContext } from "@/build/trajectory/read-context";
import { type Vec3 } from "@/core/model/ids";
import { type ChemFile } from "@/read/binary/first";
import { type HeadHandoff } from "@/read/structure/head";
import { type RunFrameRequest, type RunReply, type RunRequest, type RunSetup } from "./run-protocol";
import { type WindowError, type WindowReply, type WindowRequest } from "./window-protocol";

// The test hook's hold on a read (OpenRequest.hold).
export type ReadHold = "none" | "first" | "after";

// The page's request: the dropped file (a File is sent by structured clone, so the worker reads it itself), the read's context
// (read-context.ts: the reader options, the binary setup and the unwrap inputs) and the run's setup (its config, labels,
// displacement vectors, tuning and first revisions). `read` is the read's number, which every run reply is tagged with.
export interface OpenRequest {
  kind: "open";
  file: File;
  context: ReadContext;
  // A text file's head (read/structure/head.ts handoffOf): frame 1 and where the scan resumes. Null for a binary file.
  head: HeadHandoff | null;
  setup: RunSetup;
  read: number;
  // The page's logical cores (navigator.hardwareConcurrency), used to size the worker pools.
  cores: number;
  // The test viewer can hold the read before its first frame or after its first batch.
  hold: ReadHold;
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

// The file is read to its end. `note` is the R15 note for a cut-short last frame, or null. A truncated gzip file ends in an error
// instead (its DecompressionStream fails at the cut), so it gets no done.
export interface DoneMessage {
  kind: "done";
  note: string | null;
}

// The file's exact frame count (build/trajectory/read-job.ts postIndex): the count the read ends with (R15). It comes once, as
// soon as the source knows it: a binary file's right after it opens, a text file's when the scanner reaches the file's end
// (a gzip file's scanner ends with the read, so its count comes late, and an estimate stands in until then).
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

// The page's request to let a held read go on (the test hook's, see OpenRequest.hold).
export interface ReleaseRequest {
  kind: "release";
}

// What the worker posts: one message, with the buffers that move with it.
export type Post = (message: MotionMessage, transfer: Transferable[]) => void;

export const WARM_PARSER = "gemmy-warm-parse";

export type MotionMessage =
  | { kind: "prepare"; parser?: MessagePort }
  | { kind: "warm-parser-error"; message: string }
  | { kind: "run-port"; id: number; port: MessagePort }
  | { kind: "run-port-closed"; id: number }
  | OpenRequest
  | FirstRequest
  | FirstFrameMessage
  | ChemFileRequest
  | ChemFileMessage
  | ReleaseRequest
  | DoneMessage
  | IndexMessage
  | ErrorMessage
  | WindowRequest
  | WindowReply
  | WindowError
  | RunFrameRequest
  | RunRequest
  | RunReply;
