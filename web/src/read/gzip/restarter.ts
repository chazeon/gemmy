// Resume inflate at a deflate access point with fixed input and output buffers.
import { MEGABYTE } from "@/core/bytes/source";
import { gzipErrorOf } from "./error";
import { type GzModule } from "./module";
import { type AccessPoint } from "./points";

const DONE = 0;
const NEED_INPUT = 1;
export const RESTART_INPUT_BYTES = MEGABYTE;

export interface PlainRange {
  readonly from: number;
  readonly to: number;
}

export interface RangeResult {
  readonly bytes: Uint8Array;
  readonly complete: boolean;
}

export class GzipRestarter {
  private readonly handle: number;
  complete = false;

  constructor(private readonly gz: GzModule) {
    this.handle = gz._gz_open(0);
  }

  start(point: AccessPoint, { from, to }: PlainRange): void {
    const { gz, handle } = this;
    gz.HEAPU8.set(point.window, gz._gz_window(handle));
    const status = gz._gz_restart(handle, point.bits, point.window.length, from - point.plainOffset, to - from);
    if (status < 0) throw gzipErrorOf(status);
    this.complete = from === to;
  }

  // Each turn yields a view valid until the next WASM call, including empty turns that skip plain bytes.
  *push(compressed: Uint8Array): Generator<Uint8Array> {
    const { gz, handle } = this;
    const input = gz._gz_in(handle, compressed.length);
    gz.HEAPU8.set(compressed, input);
    gz._gz_set_input(handle, compressed.length);
    while (!this.complete) {
      const status = gz._gz_restart_run(handle);
      if (status < 0) throw gzipErrorOf(status);
      this.complete = status === DONE;
      if (status === NEED_INPUT) return;
      const count = gz._gz_out_len(handle);
      const output = gz._gz_out(handle, 0);
      yield gz.HEAPU8.subarray(output, output + count);
    }
  }

  // In-memory callers already own their compressed bytes, but feed them through the same bounded buffers.
  inflateRange(point: AccessPoint, compressed: Uint8Array, range: PlainRange): RangeResult {
    this.start(point, range);
    const bytes = new Uint8Array(range.to - range.from);
    let written = 0;
    for (let from = 0; from < compressed.length && !this.complete; from += RESTART_INPUT_BYTES) {
      for (const plain of this.push(compressed.subarray(from, from + RESTART_INPUT_BYTES))) {
        bytes.set(plain, written);
        written += plain.length;
      }
    }
    return { bytes: bytes.subarray(0, written), complete: this.complete };
  }

  dispose(): void {
    this.gz._gz_close(this.handle);
  }
}
