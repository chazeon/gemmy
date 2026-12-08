import { errorText } from "@/core/errors";

const GZIP_FIRST_BYTE = 0x1f;
const GZIP_SECOND_BYTE = 0x8b;
export const MEGABYTE = 1024 * 1024;

// The message of every gzip failure: a truncated or corrupt file, whichever read found it.
export const GZIP_FAILED = "The gzip data could not be read";

export function gzipReadError(error: unknown): Error {
  return new Error(`${GZIP_FAILED}: ${errorText(error)}`);
}

export function isGzip(bytes: Uint8Array): boolean {
  return bytes[0] === GZIP_FIRST_BYTE && bytes[1] === GZIP_SECOND_BYTE;
}

// A gzip source streams decoded bytes. Only plain sources can also slice by the file's own offsets.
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
