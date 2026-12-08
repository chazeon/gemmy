import { type ParseExecutor } from "../../src/build/motion/pool-protocol";
import { TextFrameSource as RefTextSource } from "../../src/build/trajectory/frame-source";
import { TrajectoryRead as RefRead } from "../../src/build/trajectory/read-job";
import { openSource } from "../../src/read/gzip/source";
import { createDecoder } from "../../src/read/structure/decode";
import { handoffOf } from "../../src/read/structure/head";
import { normalizationChoices } from "../../src/read/structure/normalize/normalize";
import { type ReadStructureOptions } from "../../src/read/structure/read-prep";
import { type ReadMessage, recordingSink } from "./read-sink";
import { pageHead } from "./trajectory-read";

// Test-only (the read): a text read by the page's pipeline, with the executor and the batch size given. Its messages (read-sink.ts)
// are pushed to `messages`, and a failure is the last of them as an error. `periodic` is the config's axes (frame 1's own axes
// mapped by `periodicOf`).
export async function readPipeline(
  text: string,
  options: ReadStructureOptions,
  executor: ParseExecutor,
  batchBytes: number | undefined,
  messages: ReadMessage[],
  periodicOf: (pbc: [boolean, boolean, boolean]) => [boolean, boolean, boolean] = (pbc) => pbc,
): Promise<void> {
  const file = new Blob([new TextEncoder().encode(text)]);
  const head = await pageHead(file, options);
  const source = new RefTextSource(options.fileName, file, await openSource(file), handoffOf(head));
  const { structure } = head;
  const choices = {
    ...normalizationChoices({ cell: {}, input: { convention: null }, bonds: [] }),
    periodic: periodicOf(structure.pbc),
  };
  const context = { options, binary: null, choices };
  await new RefRead({
    source,
    context,
    makeDecoder: createDecoder,
    executor,
    batchBytes,
    native: recordingSink((message) => messages.push(message)),
    post: (message) => messages.push(message as ReadMessage),
  }).run();
}
