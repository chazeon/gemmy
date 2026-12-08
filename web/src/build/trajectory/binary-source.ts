// The frames of a binary trajectory as a FrameSource. The file's frame count is known when it is opened, so the
// index is one list of frame numbers, and each batch is a range of them that the chemfiles decoder reads from the file
// (read/structure/decode/chemfiles.ts). Its atoms are the page's own: the structure the page compiled (read/binary/first.ts) names
// them, since the frames carry no names, elements or residues.
import { BINARY_FORMATS } from "@/read/binary/formats";
import { type StepReader, type StepRef, type StepsRuntime } from "@/read/binary/steps";
import { type ScanEnd } from "@/read/scan/types";
import { type Batch, type DecodeSetup } from "@/read/structure/read-types";
import { type Structure } from "@/read/structure/structure";
import { type Head } from "./frame-source";
import { type Ref } from "./refs";
import { type Stop } from "./stop";

export class BinaryFrameSource {
  private readonly runtime: StepsRuntime;
  private readonly first: Structure;
  private scanEnd: ScanEnd | null = null;
  // A binary frame is not a byte range, so a read does not count consumed bytes for it.
  readonly seekable = false;
  readonly compressed = false;
  // The index is one list, so the whole file is found at once.
  readonly progress = 1;

  constructor(runtime: StepsRuntime, first: Structure) {
    this.runtime = runtime;
    this.first = first;
  }

  get end(): ScanEnd | null {
    return this.scanEnd;
  }

  // The head of the file: its reader is opened (which counts the frames, so the end is known), and frame 1 is a batch the read decodes. The index
  // lists frame 1 too, so the head gives no ref.
  async open(): Promise<Head> {
    const reader = await this.runtime.open();
    this.scanEnd = { frames: reader.size, droppedTail: reader.droppedTail };
    const { name, chemfiles } = this.runtime.setup;
    // A multi-frame PDB or GRO is read as the chemfiles row of its name; DCD, XTC and TRR keep their label.
    const format = BINARY_FORMATS.some((row) => row.label === chemfiles) ? chemfiles : chemfiles.toLowerCase();
    const setup: DecodeSetup = { format, name, typeChoice: null, topology: null, coordinates: null };
    return {
      setup,
      topology: this.first,
      first: { batch: await this.batchOf([{ number: 1, bytes: 0 }]) },
      ref: null,
    };
  }

  finishScan(): void {
    this.runtime.close();
  }

  // The frames of the file, numbered from 1, each weighed by an equal share of the file's bytes (the cutter's batch size).
  async *index(stop: Stop): AsyncGenerator<Ref[]> {
    stop.check();
    const reader: StepReader = await this.runtime.open();
    const share = this.runtime.setup.file.size / reader.size;
    const refs: StepRef[] = Array.from({ length: reader.size }, (_, k) => ({ number: k + 1, bytes: share }));
    yield refs;
  }

  // The frames of the refs as one batch: the steps [first, last + 1) of the file, which the decoder reads from the file itself.
  async batchOf(refs: readonly StepRef[]): Promise<Batch> {
    const { file } = this.runtime.setup;
    return {
      first: refs[0].number - 1,
      refs: null,
      steps: { from: refs[0].number, to: refs[refs.length - 1].number + 1 },
      payload: { file, from: 0, to: file.size },
      governingHeader: null,
      bytes: refs.reduce((sum, ref) => sum + ref.bytes, 0),
    };
  }
}
