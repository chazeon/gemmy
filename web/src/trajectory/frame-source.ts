// The source of a trajectory's frames (design §1 L2, §4). The scanner (web/src/scan) finds the complete frames in the file's
// bytes; fastatoms reads each batch of them with one readAll call, under the file's row. FrameSource is the contract;
// TextFrameSource is its one implementation.
import type { ByteSource } from "../bytes/source";
import { createScanner } from "../scan/driver";
import { frameText } from "../scan/frame-text";
import type { ByteRange, FrameRef, FrameScanner, ScanEnd } from "../scan/types";
import type { BatchFrame } from "../structure/fastatoms-batch";
import type { ReadStructureOptions } from "../structure/fastatoms";
import { type ReaderEntry, readerNamed } from "../structure/readers";
import type { Structure } from "../structure/structure";
import type { Stop } from "./stop";
import { batchBytes, decodeBatch, readFrameExact } from "./text-batch";

// A frame as the batch reader gives it, with its number in the file (from 1) and its timestep (a dump's TIMESTEP value, or
// null for the other rows; R18). The coordinator checks it against frame 1 (R16) and unwraps it (R17).
export type RawFrame = BatchFrame & {
  readonly number: number;
  readonly timestep: number | null;
};

// The bytes of a text batch's frames: a plain file's Blob range (the worker slices its own bytes), or the bytes a gzip
// file's stream held (a gzip file cannot be read again, so they are sent with the batch).
export type TextFrames =
  | { readonly file: Blob; readonly from: number; readonly to: number }
  | { readonly bytes: Uint8Array; readonly from: number };

// A frame of a binary trajectory: its number in the file (from 1) and its share of the file's bytes, which the batch cutter
// weighs a batch by. A binary frame is not a byte range: the reader finds it by its number.
export interface StepRef {
  readonly number: number;
  readonly bytes: number;
}

// One frame's ref, of either kind.
export type Ref = FrameRef | StepRef;

// A text batch: whole frames in file order, as the scanner found them. `header` is the header that governs the batch's frames
// when they have none of their own (an XDATCAR's fixed-cell frames): its bytes, and where they start in the file. It is
// always sent as bytes.
export interface Batch {
  readonly firstFrame: number;
  readonly refs: readonly FrameRef[];
  readonly frames: TextFrames;
  readonly header: { readonly bytes: Uint8Array; readonly start: number } | null;
}

// A binary batch: the frames numbered [from, to) of the file, which the parse worker reads itself (binary/steps.ts).
export interface StepsBatch {
  readonly firstFrame: number;
  readonly refs: readonly StepRef[];
  readonly steps: { readonly from: number; readonly to: number };
}

export type AnyBatch = Batch | StepsBatch;

// The header a ref's frame needs from outside its own span (a variable-cell XDATCAR frame has its own, so none), or null.
export function governingHeader(ref: Ref): ByteRange | null {
  if (!("start" in ref) || ref.header === null || ref.header.start === ref.start) return null;
  return ref.header;
}

// The weight of a ref in bytes, which the batch cutter fills a batch by.
export function refWeight(ref: Ref): number {
  return "start" in ref ? ref.end - ref.start : ref.bytes;
}

// The source of a read's frames. open gives frame 1 as the compile reads it (its Structure), reading the head of the file.
// index yields the refs as the scanner finds them, in file order; `end` is the scanner's end once the index has run to the
// file's end. decode reads one batch into RawFrames.
export interface FrameSource {
  open(): Promise<{ first: Structure }>;
  index(stop: Stop): AsyncGenerator<Ref[]>;
  readonly end: ScanEnd | null;
  // Whether the frames are byte ranges of the file, so a read can say how many bytes it has consumed.
  readonly seekable: boolean;
  // The share of the file read so far (the page's progress).
  readonly progress: number;
  // The reader's name, which a text batch is parsed with (readers.ts).
  readonly readerName: string;
  batchOf(refs: readonly Ref[], firstFrame: number, header: ByteRange | null): Promise<AnyBatch>;
}

// The bytes a gzip file's stream has delivered and that a batch may still need, from `base` on. The read releases bytes once
// the batch cut from them is made; a governing header's bytes are copied out when its frame is found (TextFrameSource).
class Window {
  base = 0;
  private bytes = new Uint8Array(0);
  private used = 0;

  append(chunk: Uint8Array): void {
    const needed = this.used + chunk.byteLength;
    if (needed > this.bytes.length) {
      const grown = new Uint8Array(Math.max(needed, 2 * this.bytes.length));
      grown.set(this.bytes.subarray(0, this.used));
      this.bytes = grown;
    }
    this.bytes.set(chunk, this.used);
    this.used = needed;
  }

  // The bytes [from, to) of the file, all of which the window still holds.
  slice(from: number, to: number): Uint8Array {
    return this.bytes.slice(from - this.base, to - this.base);
  }

  // Drops the bytes before `offset`.
  release(offset: number): void {
    if (offset <= this.base) return;
    this.bytes.copyWithin(0, offset - this.base, this.used);
    this.used -= offset - this.base;
    this.base = offset;
  }
}

// The scanner plus fastatoms. A plain file is read in slices (its frames are a Blob range, read by the worker); a gzip file
// is held in a Window while its batches are cut, since its bytes cannot be read again.
export class TextFrameSource implements FrameSource {
  private readonly name: string;
  private readonly options: ReadStructureOptions;
  private readonly file: Blob;
  private readonly source: ByteSource;
  private readonly scanner: FrameScanner;
  private readonly chunks: AsyncGenerator<Uint8Array>;
  private readonly window = new Window();
  // A gzip file's governing headers (a header outside its frame's span, such as a fixed-cell XDATCAR's), by their start,
  // copied out of the window when a frame that needs one is found: the window may release them before a later batch is cut.
  private readonly headers = new Map<number, Uint8Array>();
  // The refs the scanner has found and index has not yet yielded.
  private found: FrameRef[] = [];
  private scanEnd: ScanEnd | null = null;
  private finished = false;
  private pushed = 0;

  constructor(name: string, options: ReadStructureOptions, file: Blob, source: ByteSource) {
    this.name = name;
    this.options = options;
    this.file = file;
    this.source = source;
    this.scanner = createScanner(name);
    this.chunks = source.stream();
  }

  get end(): ScanEnd | null {
    return this.scanEnd;
  }

  // The share of the file read so far (the progress the page shows): the bytes pushed to the scanner, or for a gzip file
  // the compressed bytes its stream has read (its pushed bytes are decompressed ones).
  get progress(): number {
    const read = this.source.seekable ? this.pushed : this.source.consumed;
    return this.file.size === 0 ? 1 : Math.min(1, read / this.file.size);
  }

  // Whether the file is read in its own bytes (a plain file), so a batch can name its bytes as a Blob range.
  get seekable(): boolean {
    return this.source.seekable;
  }

  // The reader the file's frames are read with, once the scanner has found the row.
  get readerName(): string {
    return this.reader.name;
  }

  get reader(): ReaderEntry {
    const row = this.scanner.cursor.row;
    if (row === null) throw new Error(`${this.name}: the file's row has not been found`);
    return readerNamed(row);
  }

  // Frame 1 as the compile reads it: the head of the file is read until the first complete frame is found, and its text is
  // readStructure's read of that one frame.
  async open(): Promise<{ first: Structure }> {
    while (this.found.length === 0) await this.pull();
    const [frame1] = this.found;
    const header = frame1.header === null ? null : await this.bytesOf(frame1.header.start, frame1.header.end);
    const span = await this.bytesOf(frame1.start, frame1.end);
    return { first: readFrameExact(frameText(span, frame1, header), frame1.number, this.options) };
  }

  // The refs as found, in file order: the ones open found first, then one slice's at a time until the file's end. Leaving
  // early (a failed read) closes the file's stream.
  async *index(stop: Stop): AsyncGenerator<FrameRef[]> {
    try {
      for (;;) {
        if (this.found.length > 0) {
          const refs = this.found;
          this.found = [];
          yield refs;
        } else if (this.finished) {
          return;
        } else {
          stop.check();
          await this.pull();
        }
      }
    } finally {
      await this.chunks.return(undefined);
    }
  }

  async decode(batch: Batch): Promise<RawFrame[]> {
    return decodeBatch(batch, await batchBytes(batch.frames), this.options, this.reader);
  }

  // A batch of the refs (their frames' bytes as the worker reads them), with the header that governs them when it is outside
  // their spans. A gzip file's bytes are copied out of the window, which is then released up to the batch's end.
  async batchOf(
    refs: readonly FrameRef[],
    firstFrame: number,
    header: { start: number; end: number } | null,
  ): Promise<Batch> {
    const from = refs[0].start;
    const to = refs[refs.length - 1].end;
    const governing =
      header === null ? null : { start: header.start, bytes: await this.bytesOf(header.start, header.end) };
    if (this.source.seekable) {
      return { firstFrame, refs, frames: { file: this.file, from, to }, header: governing };
    }
    const frames = { bytes: this.window.slice(from, to), from };
    this.window.release(to);
    return { firstFrame, refs, frames, header: governing };
  }

  // The bytes [from, to) of the file: a plain file's slice, else a governing header's copy or what the window still holds.
  private async bytesOf(from: number, to: number): Promise<Uint8Array> {
    if (this.source.seekable) return this.source.slice(from, to);
    return this.headers.get(from) ?? this.window.slice(from, to);
  }

  // The refs a push found, after their governing headers are copied out of a gzip file's window.
  private take(refs: FrameRef[]): void {
    if (!this.source.seekable) {
      for (const { header, start } of refs) {
        if (header !== null && header.start !== start && !this.headers.has(header.start)) {
          this.headers.set(header.start, this.window.slice(header.start, header.end));
        }
      }
    }
    this.found.push(...refs);
  }

  // The next chunk of the file into the scanner; the end of the file is the final push. A gzip chunk joins the window.
  private async pull(): Promise<void> {
    const next = await this.chunks.next();
    if (next.done) {
      this.take(this.scanner.push(new Uint8Array(0), true));
      this.scanEnd = this.scanner.end;
      this.finished = true;
      return;
    }
    if (!this.source.seekable) this.window.append(next.value);
    this.pushed += next.value.byteLength;
    this.take(this.scanner.push(next.value, false));
  }
}
