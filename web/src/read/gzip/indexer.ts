// The index pass: a gzip stream fed in chunks, inflated once. It hands the plain bytes to the caller (who scans them) and
// records an access point at a deflate block boundary each `spacing` plain bytes, so a later read can restart there
// (restarter.ts). A file of several members (cat a.gz b.gz) reads as the members' plain bytes joined; each member's
// window starts empty. Trailing bytes that are not a member are an error, as in any strict reader.
import { gzipErrorOf } from "./error";
import { type GzModule } from "./module";
import { type AccessPoint } from "./points";

const NEED_INPUT = 0;
const OUT_FULL = 1;
const POINT = 2;

// The plain output of one call, 4 MB: the size the benchmark measured.
const OUT_BYTES = 4 * 1024 * 1024;

// `plain` is a view into wasm memory, valid only during the call: copy what must outlive it.
export type PlainSink = (plain: Uint8Array) => void;

export class GzipIndexer {
  readonly points: AccessPoint[] = [];
  private readonly gz: GzModule;
  private readonly handle: number;

  constructor(gz: GzModule, spacing: number) {
    this.gz = gz;
    this.handle = gz._gz_open(spacing);
    gz._gz_out(this.handle, OUT_BYTES);
  }

  // The plain bytes produced so far.
  get plainLength(): number {
    return this.gz._gz_plain_total(this.handle);
  }

  // Inflate one chunk of the file. Everything it yields reaches `sink` before this returns. A corrupt stream throws, after
  // the plain bytes that came before the damage.
  push(chunk: Uint8Array, sink: PlainSink): void {
    for (const plain of this.inflate(chunk)) sink(plain);
  }

  *inflate(chunk: Uint8Array): Generator<Uint8Array> {
    const { gz, handle } = this;
    const input = gz._gz_in(handle, chunk.length);
    gz.HEAPU8.set(chunk, input);
    gz._gz_set_input(handle, chunk.length);
    for (;;) {
      const status = gz._gz_run(handle);
      const length = gz._gz_out_len(handle);
      if (length !== 0) {
        const start = gz._gz_out(handle, 0);
        yield gz.HEAPU8.subarray(start, start + length);
      }
      if (status === POINT) this.takePoint();
      else if (status < 0) throw gzipErrorOf(status);
      else if (status === NEED_INPUT) return;
      else if (status !== OUT_FULL) throw new Error(`gzindex: unknown status ${status}`);
    }
  }

  // The end of the file: throws when the stream stops inside a member, after the plain bytes of the members before it.
  finish(): void {
    const status = this.gz._gz_finish(this.handle);
    if (status < 0) throw gzipErrorOf(status);
  }

  dispose(): void {
    this.gz._gz_close(this.handle);
  }

  private takePoint(): void {
    const { gz, handle } = this;
    const windowStart = gz._gz_point_window(handle);
    const windowLength = gz._gz_point_value(handle, 3);
    this.points.push({
      inOffset: gz._gz_point_value(handle, 0),
      bits: gz._gz_point_value(handle, 1),
      plainOffset: gz._gz_point_value(handle, 2),
      window: gz.HEAPU8.slice(windowStart, windowStart + windowLength),
    });
  }
}
