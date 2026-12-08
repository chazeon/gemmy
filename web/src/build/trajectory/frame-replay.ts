// Random access to a trajectory's frames. A frame is decoded alone: its own bytes are parsed and its fractions are wrapped, and
// the whole cells its unwrap moved each atom by come from the image events (image-events.ts), a binary search per atom. Nothing
// before the frame is read. The events are recorded during the ordered read.
import { type Frame } from "@/core/model/frames";
import { governingHeader } from "@/read/scan/governing";
import { type ByteRange } from "@/read/scan/types";
import { frameWithCells } from "@/read/structure/normalize/normalize";
import { type Batch, type Decoder, type NormalizeContext } from "@/read/structure/read-types";
import { BATCH_BYTES } from "./batch-size";
import { type FrameSource } from "./frame-source";
import { type ImageEvents } from "./image-events";
import { type Ref, refWeight } from "./refs";

export const CHECKPOINT_INTERVAL = 64;

export interface ReplayRange {
  from: number;
  to: number;
}

// The batches of refs (the refs of frames in file order, `refs[k]` being frame k), cut as the read cuts them: a batch fills to
// `batchBytes`, and a batch never spans a change of governing header.
export async function batchesOf(
  source: FrameSource,
  refs: readonly Ref[],
  batchBytes: number = BATCH_BYTES,
): Promise<Batch[]> {
  const batches: Batch[] = [];
  for await (const batch of replayBatches(source, refs, batchBytes)) batches.push(batch);
  return batches;
}

export async function* replayBatches(source: FrameSource, refs: readonly Ref[], batchBytes = BATCH_BYTES) {
  let pending: Ref[] = [];
  let pendingBytes = 0;
  let pendingHeader: ByteRange | null = null;
  for (const ref of refs) {
    const header = "start" in ref ? governingHeader(ref) : null;
    if (pending.length > 0 && (pendingBytes >= batchBytes || !sameRange(pendingHeader, header))) {
      yield await source.batchOf(pending, pendingHeader, {});
      pending = [];
      pendingBytes = 0;
    }
    if (pending.length === 0) pendingHeader = header;
    pending.push(ref);
    pendingBytes += refWeight(ref);
  }
  if (pending.length > 0) yield await source.batchOf(pending, pendingHeader, {});
}

function sameRange(first: ByteRange | null, later: ByteRange | null): boolean {
  if (first === null || later === null) return first === later;
  return first.start === later.start && first.end === later.end;
}

export async function* decodeIndexedBatches(
  batches: readonly Batch[],
  {
    decoder,
    context,
    events,
    absoluteFlags,
  }: {
    decoder: Pick<Decoder, "decode">;
    context: NormalizeContext;
    events: Pick<ImageEvents, "cellsAt">;
    absoluteFlags?: boolean;
  },
): AsyncGenerator<Frame[]> {
  const cells = new Int32Array(3 * context.atoms.count);
  const zero = new Int32Array(cells.length);
  for (const batch of batches) {
    const frames: Frame[] = [];
    const decoded = await decoder.decode(batch, absoluteFlags);
    if (decoded.failure !== null) throw new Error(decoded.failure.text);
    let index = batch.first;
    for (const run of decoded.runs) {
      for (let f = 0; f < run.frames.count; f++) {
        const at = index + f;
        const flags = events.cellsAt(at, cells);
        const made = frameWithCells({ run, f, index: at, context, cells: absoluteFlags ? zero : flags });
        if ("failure" in made) throw new Error(made.failure.text);
        if (absoluteFlags) made.frame.positions.imageFlags.set(flags);
        frames.push(made.frame);
      }
      index += run.frames.count;
    }
    yield frames;
  }
}
