import { GZIP_FAILED, gzipReadError, MEGABYTE } from "@/core/bytes/source";
import { nextTask } from "@/core/lib/task-queue";
import { GzipCursor } from "./cursor";
import { GzipIndexer } from "./indexer";
import { gzipModule } from "./module";
import { type AccessPoint, pointFor } from "./points";
import { GzipRestarter, RESTART_INPUT_BYTES } from "./restarter";

const CHECKPOINT_SPACING = 4 * MEGABYTE;
const INPUT_BYTES = MEGABYTE;
// Yield after about 4 MiB of restart output, including bytes skipped inside a long block.
const RESTART_TURNS_PER_TASK = 128;

// Index the compressed bytes on demand while live drawing and compile work use the native read.
export class GzipByteIndex {
  private points!: readonly AccessPoint[];
  private consumed = 0;
  private plainThrough = 0;
  private readonly index = this.scan();
  private indexing?: Promise<IteratorResult<Uint8Array>>;

  constructor(
    private readonly file: Blob,
    private readonly spacing = CHECKPOINT_SPACING,
  ) {}

  // The native inflater cannot report where it stopped in the compressed input. On recovery, skip
  // the prefix it already delivered and stream the remaining plain bytes in member order.
  static async *tail(file: Blob, skip: number): AsyncGenerator<Uint8Array> {
    for await (const plain of new GzipByteIndex(file).index) {
      const start = Math.min(skip, plain.length);
      skip -= start;
      if (start < plain.length) yield plain.slice(start);
    }
  }

  async prepare(to: number, signal?: AbortSignal): Promise<void> {
    while (this.plainThrough < to) {
      signal?.throwIfAborted();
      this.indexing ??= this.index.next().finally(() => {
        this.indexing = undefined;
      });
      if ((await this.indexing).done) throw new Error(GZIP_FAILED);
    }
  }

  private async *scan(): AsyncGenerator<Uint8Array> {
    const indexer = new GzipIndexer(await gzipModule(), this.spacing);
    this.points = indexer.points;
    try {
      for (let from = 0; from < this.file.size; from = this.consumed) {
        const compressed = await this.compressed(from, from + INPUT_BYTES);
        this.consumed += compressed.length;
        for (const plain of indexer.inflate(compressed)) {
          this.plainThrough += plain.byteLength;
          yield plain;
        }
      }
      indexer.finish();
    } catch (error) {
      throw gzipReadError(error);
    } finally {
      indexer.dispose();
    }
  }

  async slice(from: number, to: number, signal?: AbortSignal): Promise<Uint8Array> {
    const cursor = this.cursor(from, to, signal);
    try {
      return await cursor.read(from, to);
    } finally {
      await cursor.close();
    }
  }

  cursor(from: number, to: number, signal?: AbortSignal): GzipCursor {
    return new GzipCursor(this.restart(from, to, signal), from, signal);
  }

  private async *restart(from: number, to: number, signal?: AbortSignal): AsyncGenerator<Uint8Array> {
    signal?.throwIfAborted();
    await this.prepare(to, signal);
    signal?.throwIfAborted();
    const point = pointFor(this.points, from);
    const gz = await gzipModule();
    signal?.throwIfAborted();
    const restarter = new GzipRestarter(gz);
    let turns = 0;
    try {
      signal?.throwIfAborted();
      restarter.start(point, { from, to });
      const watermark = this.consumed;
      for (let at = point.inOffset; at < watermark && !restarter.complete; at += RESTART_INPUT_BYTES) {
        const input = await this.compressed(at, Math.min(at + RESTART_INPUT_BYTES, watermark));
        signal?.throwIfAborted();
        for (const plain of restarter.push(input)) {
          if (plain.length > 0) {
            yield plain.slice();
            signal?.throwIfAborted();
          }
          if (++turns % RESTART_TURNS_PER_TASK === 0) {
            await nextTask();
            signal?.throwIfAborted();
          }
        }
      }
      if (!restarter.complete) throw new Error(GZIP_FAILED);
    } finally {
      restarter.dispose();
    }
  }

  private async compressed(from: number, to: number): Promise<Uint8Array> {
    return new Uint8Array(await this.file.slice(from, to).arrayBuffer());
  }
}
