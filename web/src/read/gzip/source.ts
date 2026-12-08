import { type ByteSource, chunksOf, gzipReadError, isGzip, MEGABYTE } from "@/core/bytes/source";
import { GzipByteIndex } from "./byte-index";

const GZIP_MAGIC_LENGTH = 2;

// Every chunk a file's stream reads, seen as it is read: the file, the bytes read from it so far (from its start, a gzip
// file's compressed bytes) and its size. The load progress shows a file's read from it (view/page/load-progress.ts); one observer
// at a time, set by its owner.
export type ReadObserver = (file: Blob, read: number, size: number) => void;
let readObserver: ReadObserver | null = null;
export function observeReads(observer: ReadObserver | null): void {
  readObserver = observer;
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
    stream: (from = 0) => observed(file, from, plainSlices(file, from)),
  };
}

// Bound the scanner's input even when a Blob stream returns the entire file in one chunk.
async function* plainSlices(file: Blob, from: number): AsyncGenerator<Uint8Array> {
  for (let at = from; at < file.size; at += 4 * MEGABYTE)
    yield new Uint8Array(await file.slice(at, at + 4 * MEGABYTE).arrayBuffer());
}

// The chunks of a plain file's stream from `from`, each reported to the read observer as it passes.
async function* observed(file: Blob, from: number, chunks: AsyncIterable<Uint8Array>): AsyncGenerator<Uint8Array> {
  let read = from;
  for await (const chunk of chunks) {
    read += chunk.byteLength;
    readObserver?.(file, read, file.size);
    yield chunk;
  }
}

// The decompressed chunks of a gzip file, counting the compressed bytes read into `read`. Any failure of the decompressor is
// GZIP_FAILED, with its reason.
async function* gunzipped(file: Blob, read: { bytes: number }): AsyncGenerator<Uint8Array> {
  let offset = 0;
  const compressed = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (offset === file.size) {
        controller.close();
        return;
      }
      const chunk = new Uint8Array(await file.slice(offset, offset + MEGABYTE).arrayBuffer());
      offset += chunk.byteLength;
      read.bytes = offset;
      readObserver?.(file, offset, file.size);
      controller.enqueue(chunk);
    },
  });
  const plain = compressed.pipeThrough(new DecompressionStream("gzip"));
  // Keep native inflate on the live path. If it rejects the next member, resume at the
  // decoded byte count with the inflater that handles concatenated members.
  let delivered = 0;
  try {
    for await (const chunk of chunksOf(plain)) {
      delivered += chunk.length;
      yield chunk;
    }
  } catch (error) {
    try {
      yield* GzipByteIndex.tail(file, delivered);
    } catch {
      throw gzipReadError(error);
    }
  }
}
