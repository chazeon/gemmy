import { governingHeader } from "@/read/scan/governing";
import { type FrameRef } from "@/read/scan/types";
import { frameBytes } from "./decode/batch-bytes";
import { type ScannedHead } from "./head-scan";
import { isPoscarLayout, MULTI_FRAME_ROWS, type TypeChoice } from "./read-prep";
import { type Batch, type DecodedRun, type Decoder, type DecodeSetup } from "./read-types";
import { type ReaderEntry } from "./readers";
import { coordinateFormOf } from "./triplet";

// frame 1 decoded under its setup.
export interface Decoded {
  readonly run: DecodedRun;
  readonly setup: DecodeSetup;
}

// Frame 1 of the file, decoded as one reader reads it under the answers' map.
export async function decodeFirstFrame(
  scanned: ScannedHead,
  reader: ReaderEntry,
  choice: TypeChoice | undefined,
  makeDecoder: (setup: DecodeSetup) => Promise<Decoder>,
): Promise<Decoded> {
  const { name, bytes, refs, tooLarge } = scanned;
  const frame = MULTI_FRAME_ROWS.has(reader.fastatomsFormat) ? (tooLarge ? refs[refs.length - 1] : refs[0]) : null;
  const setup: DecodeSetup = {
    format: reader.name,
    name,
    typeChoice: reader.typeNumbers && choice !== undefined ? choice : null,
    topology: null,
    coordinates: isPoscarLayout(reader) ? coordinateFormOf(frame === null ? bytes : frameBytes(bytes, frame)) : null,
  };
  return { run: await decodeFirst(makeDecoder, setup, name, bytes, frame), setup };
}

// Decodes frame 1 once and closes the decoder: a multi-frame row's first frame as a batch of one frame (its span, with the
// header that governs it when that lies outside the span), a whole file through decodeWhole.
async function decodeFirst(
  makeDecoder: (setup: DecodeSetup) => Promise<Decoder>,
  setup: DecodeSetup,
  name: string,
  bytes: Uint8Array,
  frame: FrameRef | null,
): Promise<DecodedRun> {
  const decoder = await makeDecoder(setup);
  try {
    if (frame === null) {
      const run = await decoder.decodeWhole(bytes);
      if (run.frames.failure !== null)
        throw new Error(`cannot read ${name} as a structure: ${run.frames.failure.text}`);
      return run;
    }
    const outside = governingHeader(frame);
    const batch: Batch = {
      first: 0,
      refs: [frame],
      steps: null,
      payload: { bytes: bytes.subarray(frame.start, frame.end), from: frame.start },
      governingHeader: outside === null ? null : bytes.subarray(outside.start, outside.end),
      bytes: frame.end - frame.start,
    };
    const decoded = await decoder.decode(batch);
    if (decoded.runs.length === 0) {
      const text = decoded.failure?.text ?? "the file has no frame";
      throw new Error(`cannot read ${name} as a structure: ${text}`);
    }
    return decoded.runs[0];
  } finally {
    decoder.close();
  }
}
