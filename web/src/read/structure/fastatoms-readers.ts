// The fastatoms-backed HeadReaders (head.ts): the decoder factory, fastatoms' content guess and the neighbor source. The compile
// bundle passes it to readHead; the tests use it directly. The head reads text formats only, so the factory is the fastatoms
// decoder itself: decode/index.ts would load the chemfiles module (read/binary/chemfiles.ts), whose URL is resolved when the
// bundle loads, and a bundle loaded from a blob: address cannot resolve it. Its imports are the wasm's, so only the bundles that hold fastatoms
// import this module.

import { createFastatomsDecoder } from "./decode/fastatoms";
import { guessFormat } from "./fastatoms";
import { type HeadReaders } from "./head";
import { neighborSource } from "./neighbors";

export const fastatomsReaders: HeadReaders = {
  makeDecoder: async (setup) => createFastatomsDecoder(setup),
  guessFormat: (text) => guessFormat("", text),
  neighbors: neighborSource,
};
