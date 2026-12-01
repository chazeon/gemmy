// Parses one batch of whole frames (motion.md §11.9): the batch's bytes are read, decoded by the batch reader in one call
// (trajectory/frame-source.ts decodeBatch), and with the bake's rules pass 1 (the candidate pairs) runs on its frames. It
// runs in a parse worker (parse-worker.ts) or in the motion worker when the pool has none. It never throws: a batch it cannot
// read is refused, and the refusal names the first frame that fails on its own, which is the error path's one re-read.
import { type BatchSpec, batchCandidates, noCandidates } from "../compile/candidates";
import { errorText } from "../errors";
import { keptFrame, sortedFrame } from "../structure/batch-frames";
import { readStructure } from "../structure/fastatoms";
import { neighborPairsBatch } from "../structure/neighbors";
import { readerNamed } from "../structure/readers";
import { batchUnwrapped } from "../trajectory/coordinator";
import type { Batch, RawFrame, StepsBatch } from "../trajectory/frame-source";
import { batchBytes, decodeBatch, frameTextIn } from "../trajectory/text-batch";
import { type StepsRuntime, stepsOfBatch } from "../binary/steps";
import type { ParseReply, ParseRequest, RefusedBatch } from "./pool-protocol";

// Parses one batch. A text batch is read from its bytes; a binary batch's frames are read from the file's reader (`steps`,
// the read's binary side; a binary read always has one).
export async function parseBatch(
  request: ParseRequest,
  rules: BatchSpec | null,
  steps: StepsRuntime | null,
): Promise<ParseReply> {
  const job = request.job;
  if ("steps" in job) return parseSteps(request.batch, job, rules, steps);
  let bytes: Uint8Array | null = null;
  try {
    bytes = await batchBytes(job.frames);
    const frames = decodeBatch(job, bytes, request.options, readerNamed(request.reader));
    const candidates = rules === null ? undefined : candidatesOf(frames, rules);
    return { kind: "parsed", batch: request.batch, frames, candidates };
  } catch (error) {
    return refusal(request, job, bytes, errorText(error));
  }
}

// A binary batch: its frames are read from the reader, and a reader's error (chemfiles', through binary/chemfiles.ts) refuses the
// batch, named by its first frame.
async function parseSteps(
  batch: number,
  job: StepsBatch,
  rules: BatchSpec | null,
  steps: StepsRuntime | null,
): Promise<ParseReply> {
  // A binary read always has its runtime; the check sits inside the try so that a batch without one is refused, not left
  // unanswered (the read would wait for its reply forever).
  try {
    if (steps === null) throw new Error("a binary batch needs the file's reader");
    const frames = stepsOfBatch(await steps.open(), job, steps.setup);
    const candidates = rules === null ? undefined : candidatesOf(frames, rules);
    return { kind: "parsed", batch, frames, candidates };
  } catch (error) {
    return { kind: "refused", batch, frame: job.firstFrame, message: errorText(error) };
  }
}

// The refusal of a batch: the first frame that the reader refuses alone, named by its number, else the batch's first frame.
function refusal(request: ParseRequest, job: Batch, bytes: Uint8Array | null, message: string): RefusedBatch {
  const named = bytes === null ? undefined : firstRefusedFrame(request, job, bytes);
  return {
    kind: "refused",
    batch: request.batch,
    frame: named?.number ?? job.firstFrame,
    message: named?.message ?? message,
  };
}

// The first frame of the batch that the reader refuses when read alone, with the reader's message. Each frame is read the
// exact way (readStructure on its own canonical text), the read the page gives a single frame.
function firstRefusedFrame(
  request: ParseRequest,
  job: Batch,
  bytes: Uint8Array,
): { number: number; message: string } | undefined {
  const origin = job.frames.from;
  for (const ref of job.refs) {
    const text = frameTextIn(job, ref, bytes, origin);
    try {
      readStructure(text, request.options);
    } catch (error) {
      return { number: ref.number, message: errorText(error) };
    }
  }
  return undefined;
}

// The batch's pass 1: none when the bake names no kind pair (the frames are not unwrapped then), else the search on the
// batch's unwrapped frames, which have the atoms the kinds are for, as the coordinator's frames do (coordinator.ts). They are
// unwrapped along the spec's axes, as the coordinator unwraps along the config's.
function candidatesOf(frames: RawFrame[], rules: BatchSpec) {
  if (rules.pairs.length === 0) return noCandidates(frames.length, rules.pbc);
  const kept = rules.kept;
  const atoms = frames.map((frame) => (kept === null ? sortedFrame(frame) : keptFrame(sortedFrame(frame), kept)));
  return batchCandidates(batchUnwrapped(atoms, rules.pbc), rules, neighborPairsBatch);
}
