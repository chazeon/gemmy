// The bytes of a dropped file (design §1 L0): a plain file is sliced, a gzip file is streamed decompressed. Gzip is told by
// its magic bytes, never by the name. Every read of a gzip file goes through stream(), so a truncated or broken gzip fails
// with one message on every path. Offsets are the file's own: a plain file's slice and the scanner's offsets count a byte
// order mark alike, and the text of a whole file drops one (decodeText, the one BOM rule of the page).
import { errorText } from "../errors";

const GZIP_FIRST_BYTE = 0x1f;
const GZIP_SECOND_BYTE = 0x8b;
const GZIP_MAGIC_LENGTH = 2;

// The message of every gzip failure: a truncated or corrupt file, whichever read found it.
export const GZIP_FAILED = "The gzip data could not be read";

// A file's bytes. A plain file can be sliced at any offset; a gzip file has no offsets of its own, so it can only be
// streamed from its start, decompressed.
export type ByteSource = PlainBytes | GzipBytes;

export interface PlainBytes {
  readonly seekable: true;
  readonly size: number;
  slice(from: number, to: number): Promise<Uint8Array>;
  stream(from?: number): AsyncGenerator<Uint8Array>;
}

export interface GzipBytes {
  readonly seekable: false;
  // The compressed size of the file (its offsets are not the decompressed ones).
  readonly size: number;
  // The compressed bytes the stream has read so far (the read's progress).
  readonly consumed: number;
  stream(): AsyncGenerator<Uint8Array>;
}

export function isGzip(bytes: Uint8Array): boolean {
  return bytes[0] === GZIP_FIRST_BYTE && bytes[1] === GZIP_SECOND_BYTE;
}

// The source of a file: gzip when its first bytes are the gzip magic, else plain.
export async function openSource(file: Blob): Promise<ByteSource> {
  const magic = new Uint8Array(await file.slice(0, GZIP_MAGIC_LENGTH).arrayBuffer());
  if (isGzip(magic)) {
    const read = { bytes: 0 };
    return {
      seekable: false,
      size: file.size,
      get consumed() {
        return read.bytes;
      },
      stream: () => gunzipped(file, read),
    };
  }
  return {
    seekable: true,
    size: file.size,
    slice: async (from, to) => new Uint8Array(await file.slice(from, to).arrayBuffer()),
    stream: (from = 0) => chunksOf(file.slice(from).stream()),
  };
}

// The chunks of a stream, one at a time. Leaving the loop early cancels the stream, so the file stops being read; a stream
// that has already failed cannot be canceled, and its error is the one the loop reports.
export async function* chunksOf(stream: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
  const reader = stream.getReader();
  let finished = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        finished = true;
        return;
      }
      yield value;
    }
  } finally {
    if (!finished) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

// The decompressed chunks of a gzip file, counting the compressed bytes read into `read`. Any failure of the decompressor is
// GZIP_FAILED, with its reason.
async function* gunzipped(file: Blob, read: { bytes: number }): AsyncGenerator<Uint8Array> {
  const counted = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      read.bytes += chunk.byteLength;
      controller.enqueue(chunk);
    },
  });
  const plain = file.stream().pipeThrough(counted).pipeThrough(new DecompressionStream("gzip"));
  try {
    yield* chunksOf(plain);
  } catch (error) {
    throw new Error(`${GZIP_FAILED}: ${errorText(error)}`);
  }
}

// The text of whole bytes: UTF-8, with a leading byte order mark dropped (the one BOM rule for whole text).
const decoder = new TextDecoder();
export function decodeText(bytes: Uint8Array): string {
  return decoder.decode(bytes);
}

// A file's bytes without a leading UTF-8 byte order mark, for a reader that takes bytes (chemfiles). Only the first three
// bytes are looked at; the rest of the file is not read.
const BOM = [0xef, 0xbb, 0xbf];
export async function withoutBom(file: Blob): Promise<Blob> {
  const head = new Uint8Array(await file.slice(0, BOM.length).arrayBuffer());
  return head.length === BOM.length && BOM.every((byte, k) => head[k] === byte) ? file.slice(BOM.length) : file;
}
