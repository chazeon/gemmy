// The read of a batch's frames through fastatoms (readAll). The whole batch is read in one call. When that call throws, the
// frames are read one at a time to find the first that fails, and the atoms read are those before it, so the failure names
// the frame. A source gives the text or bytes of each of the three reads (the whole batch, one frame alone, the first frames).

import { errorText } from "@/core/errors";
import { type Atoms, type ReadAllOptions, readAll } from "../../../../vendor/fastatoms/index.js";

// The atoms read, and the failure that ended the read: `index` is the count of frames before it (the prefix's length).
export interface Read {
  readonly atoms: Atoms[];
  readonly failure: { readonly index: number; readonly message: string } | null;
}

// Where a read's input comes from: the whole batch, one of its frames alone, or its first `count` frames.
export interface DecodeInput<T extends string | Uint8Array> {
  readonly frames: number;
  whole(): T;
  alone(k: number): T;
  prefix(count: number): T;
}

// The read of a source. The first failing frame is found with readAll over each frame alone; when every frame reads alone but
// the batch does not, the batch's own error is the failure, at its last frame.
export function readFrames<T extends string | Uint8Array>(source: DecodeInput<T>, options: ReadAllOptions): Read {
  try {
    return { atoms: readAll(source.whole(), options), failure: null };
  } catch (error) {
    const { count, message } = firstFailingFrame(
      source.frames,
      (k) => disposeAll(readAll(source.alone(k), options)),
      errorText(error),
    );
    const atoms = count === 0 ? [] : readAll(source.prefix(count), options);
    return { atoms, failure: { index: count, message } };
  }
}

// The count of frames before the first one that reads alone, with its message. `readFrame(k)` reads frame k alone and throws
// when it fails.
function firstFailingFrame(
  frames: number,
  readFrame: (k: number) => void,
  wholeMessage: string,
): { count: number; message: string } {
  for (let k = 0; k < frames; k++) {
    try {
      readFrame(k);
    } catch (error) {
      return { count: k, message: errorText(error) };
    }
  }
  return { count: Math.max(0, frames - 1), message: wholeMessage };
}

export function disposeAll(atoms: readonly Atoms[]): void {
  for (const frame of atoms) frame.dispose();
}
