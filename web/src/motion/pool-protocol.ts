// The messages of the parse pool (docs/plans/motion.md §11.9): the read (trajectory/read-job.ts) sends a parse request for
// each batch of whole frames, and gets back the batch's frames as the batch reader gives them (RawFrame) and, with rules,
// the batch's candidate pairs. Types only; the parse is parse-batch.ts.
import type { BatchCandidates, BatchSpec } from "../compile/candidates";
import type { ReadStructureOptions } from "../structure/fastatoms";
import type { AnyBatch, RawFrame } from "../trajectory/frame-source";
import type { BinarySetup } from "../binary/steps";

// A worker's rules, sent once before its first request, when the read has a bake: the spec of pass 1 (bake.ts batchSpecOf).
// A worker with rules runs pass 1 on the batches it parses (ParsedBatch.candidates); one without only parses.
export interface ParseRules {
  kind: "rules";
  spec: BatchSpec;
}

// A binary read's setup, sent once to each worker before its first request (binary/steps.ts BinarySetup).
export interface ParseSetup {
  kind: "setup";
  binary: BinarySetup;
}

// One batch of whole frames, `batch` its number in the read. `reader` is the file's row (readers.ts name).
export interface ParseRequest {
  kind: "parse";
  batch: number;
  job: AnyBatch;
  reader: string;
  options: ReadStructureOptions;
}

// A batch parsed: its frames as the batch reader gives them, in file order. With rules, `candidates` is the batch's pass 1
// on its frames, unwrapped from the batch's own first frame (compile/candidates.ts shiftCandidates moves them to the
// coordinator's unwrap).
export interface ParsedBatch {
  kind: "parsed";
  batch: number;
  frames: RawFrame[];
  candidates?: BatchCandidates;
}

// A batch the parser could not read: `frame` is the first frame that fails on its own (its number in the file), and
// `message` the reader's error. The read names the frame from them.
export interface RefusedBatch {
  kind: "refused";
  batch: number;
  frame: number;
  message: string;
}

export type ParseReply = ParsedBatch | RefusedBatch;

// Runs parse requests: the pool's workers, or the parse in this worker. A run never rejects: a failure is a refused reply.
export interface ParseExecutor {
  // The most parse workers that run requests (started as they are needed); 0 for the parse in this worker. The read keeps
  // at most two batches in flight per lane (one when the parse is in this worker).
  readonly lanes: number;
  run(request: ParseRequest): Promise<ParseReply>;
  close(): void;
}
