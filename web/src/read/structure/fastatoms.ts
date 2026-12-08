// The fastatoms setup the page's structure reads share: the wasm build in web/vendor/fastatoms, its content guess (the format
// fastatoms tells a text is, which fastatoms-readers.ts gives head.ts) and its init. The decoder (decode/fastatoms.ts) and the
// neighbor lists (neighbors.ts) import the vendored package too. Call initStructureReader() once before anything else here.
//
// The glue is imported statically and handed to init(), so the bundle needs no dynamic import of the wasm file.
import { init } from "../../../vendor/fastatoms/index.js";
import { native, requireModule } from "../../../vendor/fastatoms/module.js";
import createFastAtoms from "../../../vendor/fastatoms/wasm/fastatoms.mjs";

export function initStructureReader(): Promise<void> {
  return init(createFastAtoms);
}

// The format fastatoms guesses, or "" when it cannot tell. Only the head of the text is needed for any signature; a head that
// is cut short is not the whole text, so fastatoms is told it is final only when nothing was cut.
const GUESS_HEAD_CHARS = 4096;

export function guessFormat(name: string, text: string): string {
  const whole = text.length <= GUESS_HEAD_CHARS;
  return native(() => requireModule().guessFormat(name, text.slice(0, GUESS_HEAD_CHARS), whole));
}
