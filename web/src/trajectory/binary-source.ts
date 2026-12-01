// The frames of a binary trajectory as a FrameSource. The file's frame count is known when it is opened, so the
// index is one list of frame numbers, and each batch is a range of them that the parse reads from the file's reader
// (binary/steps.ts). The first frame is the page's own: it is the structure the page compiled (binary/first.ts).
import type { StepReader, StepsRuntime } from "../binary/steps";
import type { ScanEnd } from "../scan/types";
import type { Structure } from "../structure/structure";
import type { Ref, StepRef, StepsBatch } from "./frame-source";
import type { Stop } from "./stop";

export class BinaryFrameSource {
  private readonly runtime: StepsRuntime;
  private readonly first: Structure;
  private scanEnd: ScanEnd | null = null;
  // A binary frame is not a byte range, so a read does not count consumed bytes for it.
  readonly seekable = false;
  // The index is one list, so the whole file is found at once.
  readonly progress = 1;
  // A binary batch is parsed by its steps, not by a text reader; the name is only the format's.
  readonly readerName: string;

  constructor(runtime: StepsRuntime, first: Structure) {
    this.runtime = runtime;
    this.first = first;
    this.readerName = runtime.setup.chemfiles.toLowerCase();
  }

  get end(): ScanEnd | null {
    return this.scanEnd;
  }

  async open(): Promise<{ first: Structure }> {
    await this.runtime.open();
    return { first: this.first };
  }

  // The frames of the file, numbered from 1, each weighed by an equal share of the file's bytes (the cutter's batch size).
  async *index(stop: Stop): AsyncGenerator<Ref[]> {
    stop.check();
    const reader: StepReader = await this.runtime.open();
    const share = this.runtime.setup.file.size / reader.size;
    const refs: StepRef[] = Array.from({ length: reader.size }, (_, k) => ({ number: k + 1, bytes: share }));
    this.scanEnd = { frames: reader.size, droppedTail: reader.droppedTail };
    yield refs;
  }

  async batchOf(refs: readonly StepRef[], firstFrame: number): Promise<StepsBatch> {
    return { firstFrame, refs, steps: { from: refs[0].number, to: refs[refs.length - 1].number + 1 } };
  }
}
