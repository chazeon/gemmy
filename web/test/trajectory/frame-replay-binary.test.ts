// Random access to a binary trajectory's frames (XTC and DCD, read by chemfiles): each frame decoded from its step and the image
// events equals the sequential normalization bit for bit, through the same checks as the text formats (support/random-access.ts).
// The topology and frame 1's structure are read as the page reads them (the topology's atoms, the first frame's box).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { BinaryFrameSource } from "@/build/trajectory/binary-source";
import { decodeIndexedBatches } from "@/build/trajectory/frame-replay";
import { ImageEvents } from "@/build/trajectory/image-events";
import { ReadReplay } from "@/build/trajectory/read-replay";
import { type Ref } from "@/build/trajectory/refs";
import { createStop } from "@/build/trajectory/stop";
import { type Frame } from "@/core/model/frames";
import { type ChemModule, checked, memoryReaderOf, stepReaderOf } from "@/read/binary/chemfiles";
import { firstStructure } from "@/read/binary/first";
import { type BinarySetup, type StepReader, StepsRuntime } from "@/read/binary/steps";
import { createDecoder } from "@/read/structure/decode";
import { withAtomsOf } from "@/read/structure/decode/topology-atoms";
import { initStructureReader } from "@/read/structure/fastatoms";
import { neighborSource } from "@/read/structure/neighbors";
import { normalizationChoices, normalizeHead } from "@/read/structure/normalize/normalize";
import { type Decoder, type DecodeSetup } from "@/read/structure/read-types";
import { type Structure } from "@/read/structure/structure";
import { nodeChemfiles } from "../support/chem-read";
import { checkRandomAccess, type OpenRun, sequential } from "../support/random-access";
import { readStructure } from "../support/read";

const WEB = fileURLToPath(new URL("../..", import.meta.url));
const FIXTURES = `${WEB}test/fixtures/binary/`;
const CHEM_URL = new URL("../../vendor/chemfiles/node/chemfiles.node.mjs", import.meta.url).href;

beforeAll(async () => {
  await initStructureReader();
  await nodeChemfiles(CHEM_URL);
});

// A file's reader on its bytes in memory, with the chemfiles module the test has loaded.
async function openBytesSteps(chem: ChemModule, setup: BinarySetup): Promise<StepReader> {
  const bytes = new Uint8Array(await setup.file.arrayBuffer());
  return checked(setup, stepReaderOf(setup.name, chem, memoryReaderOf(chem, bytes, setup.chemfiles), []));
}

// The decoder over this test's chemfiles module. The main thread has no BlobReader (a worker does), so a batch whose payload
// is the file is given the file's bytes.
async function decoderFor(chem: ChemModule, setup: DecodeSetup): Promise<Decoder> {
  const decoder = await createDecoder(setup, async () => chem);
  return {
    ...decoder,
    decode: async (batch) =>
      decoder.decode(
        "file" in batch.payload
          ? { ...batch, payload: { bytes: new Uint8Array(await batch.payload.file.arrayBuffer()), from: 0 } }
          : batch,
      ),
  };
}

// A binary trajectory opened the way the page reads it: the topology, frame 1 on its atoms, the source, and every frame's step.
async function openBinaryRun(trajectory: string, format: string, topology: string): Promise<OpenRun> {
  const chem = await nodeChemfiles(CHEM_URL);
  const structure = (await readStructure(readFileSync(`${FIXTURES}${topology}`), { fileName: topology })).structure;
  const setup: BinarySetup = {
    file: new Blob([new Uint8Array(readFileSync(`${FIXTURES}${trajectory}`))]),
    name: trajectory,
    chemfiles: format,
  };
  const reader = await openBytesSteps(chem, setup);
  let first: Structure;
  try {
    first = firstStructure(trajectory, structure, reader.frame(0));
  } finally {
    reader.close();
  }
  const runtime = new StepsRuntime(setup, (binary) => openBytesSteps(chem, binary));
  const source = new BinaryFrameSource(runtime, first);
  const head = await source.open();
  if (!("batch" in head.first)) throw new Error(`${trajectory}: a binary head is a batch`);
  const decoder = await decoderFor(chem, head.setup);
  const decoded = await decoder.decode(head.first.batch);
  const frame1 = withAtomsOf(decoded.runs[0], first);
  const choices = {
    ...normalizationChoices({ cell: {}, input: { convention: null }, bonds: [] }),
    periodic: first.pbc,
  };
  const normal = normalizeHead(frame1, choices, trajectory, neighborSource);
  if ("failure" in normal) throw new Error(normal.failure.text);
  const refs: Ref[] = [];
  for await (const found of source.index(createStop())) refs.push(...found);
  return { source, decoder, refs, context: normal.context, head: normal.frame, state: normal.state };
}

describe("random access to a binary trajectory's frames", () => {
  it("replays binary steps after closing the live scan", async () => {
    const run = await openBinaryRun("orth.dcd", "DCD", "topo6.xyz");
    const live = await sequential(run, 1);
    const { setup } = await run.source.open();
    const replay = new ReadReplay({ ...run, decode: setup, openDecoder: async () => run.decoder });
    for (const ref of run.refs) replay.index(ref);
    const frames = live.slice(1);
    replay.add(frames, { last: live.at(-1)!, lastExact: live.at(-1)! }, { independent: false, bytes: 0 });
    replay.finish();
    await run.source.finishScan();
    const cold = await replay.indexed(1, live.length);
    if (!("batches" in cold)) throw new Error("Binary replay must use step ranges");
    expect(cold.batches[0].steps).toEqual({ from: 2, to: live.length + 1 });
    const restored: Frame[] = [];
    const { offsets, frames: changes, cells } = cold.images;
    const settings = {
      decoder: run.decoder,
      context: run.context,
      absoluteFlags: true,
      events: new ImageEvents(offsets, changes, cells),
    };
    for await (const batch of decodeIndexedBatches(cold.batches, settings)) restored.push(...batch);
    expect(restored).toEqual(frames);
    run.decoder.close();
  });

  for (const [trajectory, format] of [
    ["cut600.xtc", "XTC"],
    ["tri.xtc", "XTC"],
    ["orth.dcd", "DCD"],
  ] as const) {
    it(`decodes every checkpoint and random ranges bit for bit: ${trajectory}`, async () => {
      const run = await openBinaryRun(trajectory, format, "topo6.xyz");
      await checkRandomAccess(run, null);
    });
  }
});
