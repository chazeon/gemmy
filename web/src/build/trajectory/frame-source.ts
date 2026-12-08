// The source of a trajectory's frames. The scanner (web/src/read/scan) finds the complete frames in the file's
// bytes, and the source cuts them into batches (read-types.ts Batch) for the decoder, which reads each one under the file's
// format. FrameSource is the contract; TextFrameSource is the text formats' implementation and BinaryFrameSource the binary ones'.
import { type ByteSource } from "@/core/bytes/source";
import { GzipByteIndex } from "@/read/gzip/byte-index";
import { type GzipCursor } from "@/read/gzip/cursor";
import { createScanner } from "@/read/scan/driver";
import { type ByteRange, FrameError, type FrameRef, type FrameScanner, type ScanEnd } from "@/read/scan/types";
import { type HeadHandoff } from "@/read/structure/head";
import { type Batch, type DecodedRun, type DecodeSetup } from "@/read/structure/read-types";
import { type Structure } from "@/read/structure/structure";
import { type Ref } from "./refs";
import { type Stop } from "./stop";

// The head of a file, as the read takes it: its setup, its topology (a binary trajectory's structure, else null), frame 1 (the
// run the page decoded and handed to a text file's read, or the batch a binary file's read decodes), and the ref frame 1 is
// counted by (null when the index lists it, as a binary file's does).
export interface Head {
  readonly setup: DecodeSetup;
  readonly topology: Structure | null;
  readonly first: { readonly run: DecodedRun } | { readonly batch: Batch };
  readonly ref: FrameRef | null;
}

export interface FrameSource {
  // The head of the file: frame 1, and the setup the decoder is made with.
  open(): Promise<Head>;
  // The refs as found, in file order, each group as the scanner finds it. A text file's frame 1 is not among them (its head
  // gives it, Head.ref); a binary file's is.
  index(stop: Stop): AsyncGenerator<Ref[]>;
  // The scanner's end, once the file is read to its end (null before).
  readonly end: ScanEnd | null;
  // Whether the file is read in its own bytes (a plain file), so a batch can name its bytes as a Blob range.
  readonly seekable: boolean;
  // Gzip text uses compressed-byte restart points. Binary files replay by step.
  readonly compressed: boolean;
  finishScan(): void | Promise<void>;
  readonly byteLength?: number;
  // The share of the file read so far (the page's progress).
  readonly progress: number;
  gzipCursor?(from: number, to: number, signal?: AbortSignal): GzipCursor;
  batchOf(refs: readonly Ref[], header: ByteRange | null, replay?: { cursor?: GzipCursor }): Promise<Batch>;
}

// The bytes a gzip file's stream has delivered and that a batch may still need, from `base` on. The read releases bytes once
// the batch cut from them is made; a governing header's bytes are copied out when its frame is found (TextFrameSource).
class Window {
  base: number;
  private bytes = new Uint8Array(0);
  private used = 0;

  constructor(base: number) {
    this.base = base;
  }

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

  clear(): void {
    this.bytes = new Uint8Array(0);
    this.used = 0;
  }

  // Drops the bytes before `offset`.
  release(offset: number): void {
    if (offset <= this.base) return;
    this.bytes.copyWithin(0, offset - this.base, this.used);
    this.used -= offset - this.base;
    this.base = offset;
  }
}

// The part of a chunk that lies at or after file offset `from`, for a chunk that starts at file offset `start`.
function fromOffset(chunk: Uint8Array, start: number, from: number): Uint8Array {
  return chunk.subarray(Math.max(0, from - start));
}

// The scanner plus the byte source. A plain file is read from the scanner's cursor on, in slices (its frames are a Blob range,
// read by the worker); a gzip file is inflated from its start, its bytes before the cursor are skipped, and the bytes from the
// handoff's rewind on are held in a Window while the batches are cut, since they cannot be read again.
export class TextFrameSource implements FrameSource {
  private readonly file: Blob;
  private readonly source: ByteSource;
  private readonly gzip: GzipByteIndex | null;
  private readonly first: DecodedRun;
  private readonly setup: DecodeSetup;
  // The scanner's cursor, and the first byte a gzip file's window keeps (the handoff's rewind).
  private readonly cursorOffset: number;
  private readonly rewind: number;
  private readonly scanner: FrameScanner;
  private readonly chunks: AsyncGenerator<Uint8Array>;
  // The file offset of the next chunk's first byte: the stream's position.
  private streamed: number;
  private readonly window: Window;
  // A gzip file's governing headers (a header outside its frame's span, such as a fixed-cell XDATCAR's), by their start,
  // copied out of the window when a frame that needs one is found: the window may release them before a later batch is cut.
  private readonly headers = new Map<number, Uint8Array>();
  // The refs the scanner has found and index has not yet yielded: the head's refs after frame 1 come first.
  private found: FrameRef[];
  private scanEnd: ScanEnd | null = null;
  private finished = false;
  // The framing error that ended the scan: index yields the refs before it, then throws it (R45).
  private scanError: FrameError | null = null;
  private readonly ref: FrameRef;

  constructor(name: string, file: Blob, source: ByteSource, handoff: HeadHandoff) {
    this.file = file;
    this.source = source;
    this.first = handoff.first;
    this.setup = handoff.setup;
    this.cursorOffset = handoff.cursor.offset;
    this.rewind = handoff.rewind;
    this.scanner = createScanner(name, handoff.cursor);
    if (source.seekable) {
      this.gzip = null;
      this.streamed = handoff.cursor.offset;
      this.chunks = source.stream(handoff.cursor.offset);
    } else {
      this.gzip = new GzipByteIndex(file);
      this.streamed = 0;
      this.chunks = source.stream();
    }
    this.window = new Window(handoff.rewind);
    this.ref = handoff.refs[0];
    this.found = handoff.refs.slice(1);
  }

  get byteLength(): number {
    return this.file.size;
  }

  get end(): ScanEnd | null {
    return this.scanEnd;
  }

  // The share of the file read so far (the progress the page shows): the bytes the stream has read, or for a gzip file the
  // compressed bytes its stream has read.
  get progress(): number {
    const read = this.source.seekable ? this.streamed : this.source.consumed;
    return this.file.size === 0 ? 1 : Math.min(1, read / this.file.size);
  }

  // Whether the file is read in its own bytes (a plain file), so a batch can name its bytes as a Blob range.
  get seekable(): boolean {
    return this.source.seekable;
  }

  get compressed(): boolean {
    return this.gzip !== null;
  }

  async finishScan(): Promise<void> {
    await this.chunks.return(undefined);
    this.window.clear();
  }

  // The head of the file, as the page decoded it: frame 1 is the run handed over, and the read starts its batches at frame 2. A
  // gzip file's stream is read up to the cursor first (its bytes from the rewind on go into the window, nothing into the
  // scanner), so the headers the head's refs are governed by are in the window before any batch is cut.
  async open(): Promise<Head> {
    if (!this.source.seekable) {
      while (!this.finished && this.streamed < this.cursorOffset) await this.pull();
      this.copyHeaders(this.found);
    }
    return { setup: this.setup, topology: null, first: { run: this.first }, ref: this.ref };
  }

  // The refs as found, in file order: the head's first, then the ones the scanner finds, one slice's at a time until the file's
  // end. Leaving early (a failed read) closes the file's stream.
  async *index(stop: Stop): AsyncGenerator<FrameRef[]> {
    try {
      for (;;) {
        if (this.found.length > 0) {
          const refs = this.found;
          this.found = [];
          yield refs;
        } else if (this.finished) {
          if (this.scanError !== null) throw this.scanError;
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

  gzipCursor(from: number, to: number, signal?: AbortSignal): GzipCursor {
    return this.gzip!.cursor(from, to, signal);
  }

  // A batch of the refs (their frames' bytes as the worker reads them), with the header that governs them when it is outside
  // their spans. A gzip file's bytes are copied out of the window, which is then released up to the batch's end.
  async batchOf(refs: readonly FrameRef[], header: ByteRange | null, replay?: { cursor?: GzipCursor }): Promise<Batch> {
    const from = refs[0].start;
    const to = refs[refs.length - 1].end;
    const governingHeader = header === null ? null : await this.bytesOf(header.start, header.end);
    const batch = { first: refs[0].number - 1, refs, steps: null, governingHeader, bytes: to - from };
    if (this.source.seekable) return { ...batch, payload: { file: this.file, from, to } };
    if (replay !== undefined) {
      const bytes = await (replay.cursor?.read(from, to) ?? this.gzip!.slice(from, to));
      return { ...batch, payload: { bytes, from } };
    }
    const payload = { bytes: this.window.slice(from, to), from };
    this.window.release(to);
    return { ...batch, payload };
  }

  // The bytes [from, to) of the file: a plain file's slice, else a governing header's copy (when the range is that
  // header) or what the window still holds.
  private async bytesOf(from: number, to: number): Promise<Uint8Array> {
    if (this.source.seekable) return this.source.slice(from, to);
    const header = this.headers.get(from);
    return header !== undefined && header.byteLength === to - from ? header : this.window.slice(from, to);
  }

  // The refs a push found, after their governing headers are copied out of a gzip file's window.
  private take(refs: FrameRef[]): void {
    if (!this.source.seekable) this.copyHeaders(refs);
    this.found.push(...refs);
  }

  // Copies the governing headers of refs (a header outside its frame's span) out of a gzip file's window, once each.
  private copyHeaders(refs: readonly FrameRef[]): void {
    for (const { header, start } of refs) {
      if (header !== null && header.start !== start && !this.headers.has(header.start)) {
        this.headers.set(header.start, this.window.slice(header.start, header.end));
      }
    }
  }

  // The next chunk of the file into the scanner; the end of the file is the final push. The scanner gets the chunk's bytes from
  // the cursor on; a gzip file's window gets them from the rewind on.
  private async pull(): Promise<void> {
    const next = await this.chunks.next();
    if (next.done) {
      this.take(this.scanner.finish());
      this.scanEnd = this.scanner.end;
      this.finished = true;
      return;
    }
    const chunk = next.value;
    const start = this.streamed;
    this.streamed += chunk.byteLength;
    if (!this.source.seekable) this.window.append(fromOffset(chunk, start, this.rewind));
    try {
      this.take(this.scanner.push(fromOffset(chunk, start, this.cursorOffset)));
    } catch (error) {
      // The push that fails still completed frames before the error: they are taken, and the scan ends with the error.
      if (!(error instanceof FrameError)) throw error;
      this.take(error.emitted);
      this.scanError = error;
      this.finished = true;
    }
  }
}
