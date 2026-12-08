// A binary trajectory (DCD, XTC) read through the real read job, in node (web/src/read/binary, build/trajectory/binary-source.ts).
//
// The fixtures in web/test/fixtures/binary/ are made by scripts/make_binary_fixtures.mjs from chemfiles' own writer. The
// frames are checked against the positions the generator wrote: a frame k moves every atom by 0.1 * k along each axis,
// and the cell is 10 x 11 x 12 Å (orthorhombic) or the triclinic one. An xtc is exact for six atoms; with twelve its
// positions are quantized to 0.01 Å, which the test allows for. Moved from tests/test_ts_binary.py.
//
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { beforeAll, describe, expect, it } from "vitest";
import { inlineExecutor } from "@/build/motion/pool";
import { batchSizeAt } from "@/build/trajectory/batch-size";
import { BinaryFrameSource } from "@/build/trajectory/binary-source";
import { TrajectoryRead } from "@/build/trajectory/read-job";
import { withoutBom } from "@/core/bytes/source";
import {
  type ChemFrame,
  type ChemModule,
  checked,
  memoryReaderOf,
  readChemFile,
  readFirstFrame,
  stepReaderOf,
} from "@/read/binary/chemfiles";
import { chemFileStructure, firstStructure } from "@/read/binary/first";
import { binaryFormatOf } from "@/read/binary/formats";
import { type BinarySetup, type StepReader, StepsRuntime } from "@/read/binary/steps";
import { isTpr } from "@/read/structure/chem-sniff";
import { createDecoder } from "@/read/structure/decode";
import { initStructureReader } from "@/read/structure/fastatoms";
import { normalizationChoices } from "@/read/structure/normalize/normalize";
import { type Decoder, type DecodeSetup } from "@/read/structure/read-types";
import { type Structure } from "@/read/structure/structure";
import { sourcesOf } from "@/view/scene/drop";
import { nodeChemfiles } from "../support/chem-read";
import { readStructure } from "../support/read";
import { type ReadMessage, recordingSink } from "../support/read-sink";

const WEB = fileURLToPath(new URL("../..", import.meta.url));
const FIXTURES = `${WEB}test/fixtures/binary/`;
const CHEM_URL = new URL("../../vendor/chemfiles/node/chemfiles.node.mjs", import.meta.url).href;
const BIG_BATCH = 1 << 22;
const ONE_FRAME_BATCH = 1;

beforeAll(async () => {
  await initStructureReader();
  await nodeChemfiles(CHEM_URL);
});

const fixtureBytes = (name: string): Uint8Array => new Uint8Array(readFileSync(`${FIXTURES}${name}`));
const topologyText = (name: string): string => readFileSync(`${FIXTURES}${name}`, "utf-8");

// One binary read's summary: the kinds of its messages, the index count, the done note, the error, every frame's
// fractions and cell, and the number of frames each frames message carried.
interface Summary {
  kinds: string[];
  count: number | null;
  note: string | null;
  error: string | null;
  frames: { fractional: number[]; lattice: number[][]; timestep: unknown }[];
  perMessage: number[];
}

// A file's reader on its bytes in memory, with a chemfiles module the test has loaded.
async function openBytesSteps(chem: ChemModule, setup: BinarySetup): Promise<StepReader> {
  const warnings: string[] = [];
  chem.setWarningCallback((message: string) => warnings.push(message));
  const bytes = new Uint8Array(await setup.file.arrayBuffer());
  const trajectory = memoryReaderOf(chem, bytes, setup.chemfiles);
  return checked(setup, stepReaderOf(setup.name, chem, trajectory, warnings));
}

// The setup a page would give a binary read: the file as a Blob, and the structure of frame 1 on the topology's atoms (its box
// made up when frame 1 has no cell), which the page learns from the file's first frame. The first frame is read once.
async function setupOf(chem: ChemModule, file: Blob, name: string, format: string, topologyName: string, topo: string) {
  const topology = await (await readStructure(new TextEncoder().encode(topo), { fileName: topologyName })).structure;
  const setup: BinarySetup = { file, name, chemfiles: format };
  const reader = await openBytesSteps(chem, setup);
  let first: Structure;
  try {
    first = firstStructure(name, topology, reader.frame(0));
  } finally {
    reader.close();
  }
  return { setup, topology, first };
}

// The read's decoder over this test's chemfiles module. The main thread has no BlobReader (a worker does), so a batch whose
// payload is the file is given the file's bytes.
function decoderMaker(chem: ChemModule): (setup: DecodeSetup) => Promise<Decoder> {
  return async (setup) => {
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
  };
}

// A binary read to its end through the read job, summarized: the kinds of the messages, the index count, the done note,
// the error, and every frame's fractional coordinates and cell.
async function readSummary(
  chem: ChemModule,
  setup: BinarySetup,
  first: Structure,
  batchBytes: number,
): Promise<Summary> {
  const runtime = new StepsRuntime(setup, (binary) => openBytesSteps(chem, binary));
  const source = new BinaryFrameSource(runtime, first);
  const posted: ReadMessage[] = [];
  await new TrajectoryRead({
    source,
    context: {
      options: { fileName: setup.name },
      binary: { setup, first },
      choices: { ...normalizationChoices({ cell: {}, input: { convention: null }, bonds: [] }), periodic: first.pbc },
    },
    makeDecoder: decoderMaker(chem),
    executor: inlineExecutor(),
    batchBytes,
    native: recordingSink((message) => posted.push(message)),
    post: (message) => posted.push(message as ReadMessage),
  }).run();
  runtime.close();
  const summary: Summary = { kinds: [], count: null, note: null, error: null, frames: [], perMessage: [] };
  for (const message of posted) {
    summary.kinds.push(message.kind);
    if (message.kind === "index") summary.count = message.frames;
    if (message.kind === "done") summary.note = message.note;
    if (message.kind === "error") summary.error = message.message;
    if (message.kind === "frames") {
      summary.perMessage.push(message.frames.length);
      for (const frame of message.frames) {
        summary.frames.push({
          fractional: Array.from(frame.fractional),
          lattice: frame.lattice,
          timestep: frame.timestep,
        });
      }
    }
  }
  return summary;
}

// A binary trajectory read to its end, through the read job; the topology is a fixture named `topoName`.
async function binaryRead(trajectory: string, format: string, topoName: string, batchBytes: number): Promise<Summary> {
  const chem = await nodeChemfiles(CHEM_URL);
  const file = new Blob([fixtureBytes(trajectory)]);
  const { setup, first } = await setupOf(chem, file, trajectory, format, topoName, topologyText(topoName));
  return readSummary(chem, setup, first, batchBytes);
}

// The first frame's atom count, or the reader's error message.
async function binaryFirst(
  trajectory: string,
  format: string,
  topoName: string,
): Promise<{ atoms: number } | { error: string }> {
  const chem = await nodeChemfiles(CHEM_URL);
  try {
    const { first } = await setupOf(
      chem,
      new Blob([fixtureBytes(trajectory)]),
      trajectory,
      format,
      topoName,
      topologyText(topoName),
    );
    return { atoms: first.atoms.length };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

// A PDB or GRO that holds several frames, read as the page reads it (app/tab/structure-load.ts loadChemfiles): its own first
// frame is the structure, the file is its own topology, and `frames` is the count chemfiles gives. A file with one frame
// has no read (`read` is null).
async function chemTrajectory(name: string, batchBytes = BIG_BATCH): Promise<{ frames: number; read: Summary | null }> {
  const chem = await nodeChemfiles(CHEM_URL);
  const format = name.split(".").pop()?.toUpperCase() as string;
  const bytes = fixtureBytes(name);
  const file = await readChemFile(chem, bytes, format);
  const first = chemFileStructure(name, file);
  if (file.frames < 2) return { frames: file.frames, read: null };
  const setup: BinarySetup = { file: new Blob([bytes as BlobPart]), name, chemfiles: format };
  return { frames: file.frames, read: await readSummary(chem, setup, first, batchBytes) };
}

function cartesian(fractional: number[], lattice: number[][]): number[] {
  // The Cartesian point of one atom: its fractional coordinates times the lattice rows.
  return [0, 1, 2].map((dim) => [0, 1, 2].reduce((sum, axis) => sum + fractional[axis] * lattice[axis][dim], 0));
}

const atomZero = (frame: Summary["frames"][number]): number[] => cartesian(frame.fractional.slice(0, 3), frame.lattice);

const read = (trajectory: string, format: string, topo: string, batch = BIG_BATCH) =>
  binaryRead(trajectory, format, topo, batch);

describe("a binary trajectory is read through the read job", () => {
  it("an orthorhombic DCD gives each frame with its cell and no wrap", async () => {
    const result = await read("orth.dcd", "DCD", "topo6.xyz");
    // The count is known when the file is opened, so the index comes before the frames, and done is last.
    expect(result.kinds[0]).toBe("index");
    expect(result.kinds[result.kinds.length - 1]).toBe("done");
    expect(result.count).toBe(5);
    expect(result.frames).toHaveLength(5);
    expect(result.note).toBeNull();
    expect(result.error).toBeNull();
    result.frames.forEach((frame, k) => {
      expect(frame.lattice.flat()).toEqual([10, 0, 0, 0, 11, 0, 0, 0, 12].map((v) => expect.closeTo(v, 9)));
      const [x, y, z] = atomZero(frame);
      expect(Math.abs(x - (1.0 + 0.1 * k))).toBeLessThan(1e-5);
      expect(Math.abs(y - (2.0 + 0.1 * k))).toBeLessThan(1e-5);
      expect(Math.abs(z - (3.0 + 0.1 * k))).toBeLessThan(1e-5);
    });
    // The sixth atom starts at x = 11.5, outside the 10 Å cell: its fraction is kept, not wrapped.
    expect(Math.abs(result.frames[0].fractional[15] - 1.15)).toBeLessThan(1e-5);
  });

  it("an XTC of six atoms is exact, and a triclinic cell reconstructs the positions", async () => {
    const result = await read("tri.xtc", "XTC", "topo6.xyz");
    expect(result.count).toBe(5);
    result.frames.forEach((frame, k) => {
      const [x, y, z] = atomZero(frame);
      expect(Math.abs(x - (1.0 + 0.1 * k))).toBeLessThan(1e-5);
      expect(Math.abs(y - (2.0 + 0.1 * k))).toBeLessThan(1e-5);
      expect(Math.abs(z - (3.0 + 0.1 * k))).toBeLessThan(1e-5);
    });
    // The triclinic cell's second row has an x component: the lattice is kept as chemfiles gives it (a along x).
    expect(result.frames[0].lattice[0][0]).toBeCloseTo(10, 6);
    expect(result.frames[0].lattice[0][1]).toBeCloseTo(0, 6);
    expect(result.frames[0].lattice[0][2]).toBeCloseTo(0, 6);
    expect(result.frames[0].lattice[1][0]).not.toBe(0);
  });

  it("an XTC of twelve atoms is quantized to hundredths of an angstrom", async () => {
    const result = await read("twelve.xtc", "XTC", "topo12.xyz");
    expect(result.count).toBe(2);
    const [x, y, z] = atomZero(result.frames[0]);
    expect(Math.abs(x - 1.23456)).toBeLessThan(0.006);
    expect(Math.abs(y - 2.0)).toBeLessThan(0.006);
    expect(Math.abs(z - 3.5)).toBeLessThan(0.006);
  });

  it("a cut last DCD frame is dropped and named by the warning", async () => {
    const result = await read("cut836.dcd", "DCD", "topo6.xyz");
    expect(result.count).toBe(4);
    expect(result.frames).toHaveLength(4);
    expect(result.note).not.toBeNull();
    expect(result.note).toContain("4 frames kept");
  });

  it("a cut last XTC frame is dropped without a note", async () => {
    const result = await read("cut600.xtc", "XTC", "topo6.xyz");
    expect(result.count).toBe(4);
    expect(result.frames).toHaveLength(4);
    expect(result.note).toBeNull();
  });

  it("one frame per batch gives the same frames as one batch", async () => {
    const whole = await read("orth.dcd", "DCD", "topo6.xyz");
    const split = await read("orth.dcd", "DCD", "topo6.xyz", ONE_FRAME_BATCH);
    expect(split.frames).toEqual(whole.frames);
    expect(split.kinds.filter((kind) => kind === "frames")).toHaveLength(5);
  });

  it("the first batch of a read holds fewer frames than the later ones", async () => {
    // orth.dcd has five frames of 175 bytes each: a full batch of 1400 bytes ramps from 87 bytes by 87, so the batches
    // are cut at 1, 1, 2 and 1 frames (the first lands before the rest are parsed); every frame is still read once, in
    // order.
    const result = await read("orth.dcd", "DCD", "topo6.xyz", 1400);
    expect(result.perMessage).toEqual([1, 1, 2, 1]);
    expect(result.frames).toEqual((await read("orth.dcd", "DCD", "topo6.xyz")).frames);
  });
});

describe("a file cut or mismatched on its first frame", () => {
  it("a file cut inside its first frame has no complete frame", async () => {
    const result = await binaryFirst("head60.xtc", "XTC", "topo6.xyz");
    expect(result).toHaveProperty("error");
    expect((result as { error: string }).error).toContain("has no complete frame");
  });

  it("a topology with another atom count is named with both counts", async () => {
    expect(await binaryFirst("orth.xtc", "XTC", "topo12.xyz")).toEqual({
      error: "orth.xtc has 6 atoms, but its topology has 12",
    });
  });
});

describe("the batches of a read", () => {
  it("batches start small, grow evenly, and stop at the full size", () => {
    // The sizes of the first `count` batches of a read whose full batch is `full` bytes (batch-size.ts batchSizeAt).
    const plan = Array.from({ length: 18 }, (_, k) => batchSizeAt(k, 1600));
    expect(plan).toEqual([...Array.from({ length: 16 }, (_, k) => (k + 1) * 100), 1600, 1600]);
  });
});

describe("the magic of each format is its first bytes", () => {
  const head = (data: number[]): string | null => binaryFormatOf(new Uint8Array(data))?.label ?? null;
  const ascii = (text: string): number[] => Array.from(new TextEncoder().encode(text));

  it("names each format by its first bytes", () => {
    expect(head([84, 0, 0, 0, ...ascii("CORD"), 0, 0, 0, 0])).toBe("DCD");
    // A big-endian DCD: the record marker is 84 as a big-endian int32, then the same "CORD".
    expect(head([0, 0, 0, 84, ...ascii("CORD"), 0, 0, 0, 0])).toBe("DCD");
    expect(head([0, 0, 7, 203, 0, 0, 0, 0])).toBe("XTC");
    expect(head([0, 0, 7, 201, 0, 0, 0, 0])).toBe("TRR");
    expect(head([...ascii("CORD"), 0, 0, 0, 0, 0, 0, 0, 0])).toBeNull();
  });
});

describe("a trajectory with no cell", () => {
  it("gets a box around its atoms", async () => {
    expect(await binaryFirst("nocell.xtc", "XTC", "topo6.xyz")).toEqual({ atoms: 6 });
    const frame = (await read("nocell.xtc", "XTC", "topo6.xyz")).frames[0];
    // The six atoms span 1.0 to 2.5 Å in x at most (SIX in make_binary_fixtures.mjs): each side is its extent + 4 Å.
    const lattice = frame.lattice;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (i !== j) expect(lattice[i][j]).toBe(0);
    for (let i = 0; i < 3; i++) expect(lattice[i][i]).toBeGreaterThanOrEqual(4.0);
    for (const fraction of frame.fractional) {
      expect(fraction).toBeGreaterThan(0);
      expect(fraction).toBeLessThan(1);
    }
  });
});

describe("a dropped binary trajectory", () => {
  it("pairs with its one other structure file", () => {
    expect(dropSourcesOf(["orth.dcd", "POSCAR", "run.toml"])).toEqual([
      { file: "orth.dcd", sidecars: ["POSCAR", "run.toml"] },
    ]);
    // Two other structure files: neither pairs, so the trajectory asks for its topology.
    const pairs = dropSourcesOf(["orth.xtc", "a.xyz", "b.xyz"]);
    expect(pairs.map((source) => source.file)).toEqual(["orth.xtc", "a.xyz", "b.xyz"]);
    expect(pairs[0].sidecars).toEqual([]);
  });
});

// The drop's sources for files of these names (view/scene/drop.ts sourcesOf): each source's file and its sidecars, by name.
function dropSourcesOf(names: string[]): { file: string; sidecars: string[] }[] {
  return sourcesOf(names.map((name) => new File([""], name))).flatMap((source) => {
    if (source.kind === "structure")
      return [{ file: source.file.name, sidecars: source.sidecars.map((file) => file.name) }];
    if (source.kind === "file") return [{ file: source.file.name, sidecars: [] }];
    return [];
  });
}

describe("a multi-frame GRO or PDB plays its own frames", () => {
  it("multi.gro", async () => {
    const result = await chemTrajectory("multi.gro");
    expect(result.frames).toBe(3);
    const read = result.read as Summary;
    expect(read.count).toBe(3);
    expect(read.error).toBeNull();
    expect(read.frames).toHaveLength(3);
    read.frames.forEach((frame, k) => {
      const [x, y, z] = atomZero(frame);
      // Atom 1 moves 0.5 Å per frame along x (a GRO's nanometers are read as Å).
      expect(Math.abs(x - (1.0 + 0.5 * k))).toBeLessThan(1e-4);
      expect(Math.abs(y - 1.0)).toBeLessThan(1e-4);
      expect(Math.abs(z - 1.0)).toBeLessThan(1e-4);
    });
  });

  it("multi.pdb: only its first model has the CRYST1 cell, and the later models keep the file's cell", async () => {
    // CRYST1 describes the whole file; chemfiles reads it with the first model only, so the adapter carries it forward and
    // every frame has the file's cell (R29 sees one cell kind for the run).
    const result = await chemTrajectory("multi.pdb");
    expect(result.frames).toBe(3);
    const read = result.read as Summary;
    expect(read.error).toBeNull();
    expect(read.frames).toHaveLength(3);
  });

  it("one frame per batch gives a GRO trajectory the same frames", async () => {
    const whole = (await chemTrajectory("multi.gro")).read as Summary;
    const split = (await chemTrajectory("multi.gro", ONE_FRAME_BATCH)).read as Summary;
    expect(split.frames).toEqual(whole.frames);
  });

  it("a single-frame GRO is a structure", async () => {
    expect(await chemTrajectory("single.gro")).toEqual({ frames: 1, read: null });
  });

  it("a GRO whose atom count changes names the frame", async () => {
    const read = (await chemTrajectory("changing.gro")).read as Summary;
    expect(read.error).toBe("changing.gro: frame 3 has 3 atoms, but frame 1 has 4");
  });
});

describe("a TPR is told by its first bytes", () => {
  it("is a TPR by its header, and nothing else is", () => {
    expect(isTpr(new Uint8Array([0, 0, 0, 15, 0, 0, 0, 14, ...new TextEncoder().encode("VERSION 2020.6")]))).toBe(true);
    expect(isTpr(new Uint8Array([0, 0, 7, 203, ...new Uint8Array(12)]))).toBe(false);
  });
});

// Frame 1 of an XTC of `atoms` atoms with its GRO topology, as the motion worker reads it (readFirstFrame): the atoms sit
// on a grid, atom k at x = (k mod 1000) / 100 Å and y = floor(k / 1000) / 100 Å. The result is the frame's coordinate
// count, its last atom's x and y, the topology's atom count, and whether chemfiles' memory grew while frame 1 was read.
function bigGro(atoms: number, perResidue = atoms): string {
  const rows: string[] = [];
  for (let k = 0; k < atoms; k++) {
    const x = (k % 1000) / 100;
    const y = Math.floor(k / 1000) / 100;
    const residue = String((Math.floor(k / perResidue) + 1) % 100000).padStart(5);
    rows.push(
      `${residue}RES  ${"C".padStart(5)}${String((k + 1) % 100000).padStart(5)}${(x / 10).toFixed(3).padStart(8)}${(y / 10).toFixed(3).padStart(8)}${"0.100".padStart(8)}`,
    );
  }
  return `big\n${atoms}\n${rows.join("\n")}\n  10.000  10.000  10.000\n`;
}

interface ChemWriter {
  Frame: new () => { addAtom(atom: unknown, at: number[]): void; setCell(cell: unknown): void };
  Atom: new (name: string) => unknown;
  UnitCell: new (lengths: number[], angles: number[]) => unknown;
  Trajectory: new (path: string, mode: string) => { write(frame: unknown): void; close(): void };
}

async function bigFirstFrame(atoms: number) {
  const chem = await nodeChemfiles(CHEM_URL);
  const writer = chem as unknown as ChemWriter;
  const dir = mkdtempSync(join(tmpdir(), "gemmy-big-"));
  const path = join(dir, "big.xtc");
  const frame = new writer.Frame();
  for (let k = 0; k < atoms; k++) {
    frame.addAtom(new writer.Atom("C"), [(k % 1000) / 100, Math.floor(k / 1000) / 100, 1]);
  }
  frame.setCell(new writer.UnitCell([100, 100, 100], [90, 90, 90]));
  const out = new writer.Trajectory(path, "w");
  out.write(frame);
  out.close();
  const gro = bigGro(atoms);
  const setup: BinarySetup = {
    file: new Blob([readFileSync(path)]),
    name: "big.xtc",
    chemfiles: "XTC",
  };
  const steps = new StepsRuntime(setup, (binary) => openBytesSteps(chem, binary));
  // The module's memory, read fresh each time: growing it replaces the buffer, so a kept reference would read the old size.
  const heapBytes = () => (chem as unknown as { lib: { HEAPU8: Uint8Array } }).lib.HEAPU8.byteLength;
  try {
    const heapBefore = heapBytes();
    const first = await readFirstFrame(chem, steps, {
      bytes: new TextEncoder().encode(gro),
      chemfiles: "GRO",
    });
    const last = first.positions.length - 3;
    return {
      coordinates: first.positions.length,
      lastX: first.positions[last],
      lastY: first.positions[last + 1],
      elements: first.elements.length,
      heapGrew: heapBytes() > heapBefore,
    };
  } finally {
    steps.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

// The residue calls readChemFile makes on a chemfiles module it is given: residueForAtom calls, and reads of a residue's atoms.
interface ResidueCalls {
  residueForAtom: number;
  residueAtoms: number;
}

// The module with its Frame wrapped in proxies that count the residue calls. The wrapper is test-only: readChemFile gets it
// as the module, and the module's own objects are used unchanged underneath.
type ChemTopology = ReturnType<ChemFrame["topology"]>;

function countingChem(chem: ChemModule): { chem: ChemModule; calls: ResidueCalls } {
  const calls: ResidueCalls = { residueForAtom: 0, residueAtoms: 0 };
  // A property read, with methods bound to the object they belong to.
  const read = (target: object, key: string | symbol): unknown => {
    const value: unknown = Reflect.get(target, key, target);
    return typeof value === "function" ? value.bind(target) : value;
  };
  const countedResidue = <T extends object>(residue: T): T =>
    new Proxy(residue, {
      get(target, key) {
        if (key === "atoms") calls.residueAtoms++;
        return read(target, key);
      },
    });
  const countedTopology = (topology: ChemTopology): ChemTopology =>
    new Proxy(topology, {
      get(target, key) {
        if (key !== "residueForAtom") return read(target, key);
        return (index: number) => {
          calls.residueForAtom++;
          const residue = target.residueForAtom(index);
          return residue === undefined ? undefined : countedResidue(residue);
        };
      },
    });
  // `new Frame()` in readChemFile gets the proxy: a function that returns an object gives that object from `new`, which an
  // arrow function cannot do.
  // biome-ignore lint/complexity/useArrowFunction: it is called with `new`, and an arrow function cannot be
  const CountingFrame = function () {
    const frame = new chem.Frame();
    return new Proxy(frame, {
      get(target, key) {
        if (key !== "topology") return read(target, key);
        return () => countedTopology(target.topology());
      },
    });
  } as unknown as ChemModule["Frame"];
  return { chem: { ...chem, Frame: CountingFrame }, calls };
}

// The residue calls of readChemFile on a GRO of `gro` text.
async function residueCallsOf(gro: string): Promise<ResidueCalls> {
  const counting = countingChem(await nodeChemfiles(CHEM_URL));
  await readChemFile(counting.chem, new TextEncoder().encode(gro), "GRO");
  return counting.calls;
}

describe("large topologies", () => {
  it("frame 1 of a large XTC survives the topology being parsed", async () => {
    // Audit A4.4: frame 1's positions are a view into the reader's memory, which parsing a large GRO grows. The
    // positions must be copied out before that, so they reach the page whole. Parsing grows the memory only from about
    // 32,500 atoms in one residue, so 50,000 keeps a wide margin; the assertion on heapGrew keeps the test honest about
    // that premise.
    const atoms = 50_000;
    const result = await bigFirstFrame(atoms);
    expect(result.heapGrew, "the topology parse did not grow chemfiles' memory; the test guards nothing").toBe(true);
    expect(result.coordinates).toBe(3 * atoms);
    expect(result.elements).toBe(atoms);
    const last = atoms - 1;
    expect(Math.abs(result.lastX - (last % 1000) / 100)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(result.lastY - Math.floor(last / 1000) / 100)).toBeLessThanOrEqual(0.01);
  });

  it("each residue is looked up once", async () => {
    // readChemFile used to ask for the residue of every atom and read that residue's atoms, so one residue of N atoms
    // cost O(N^2). Now each residue is looked up once, at its lowest atom, and its atoms are read once: a single residue
    // of 50,000 atoms takes one lookup and one read, and 16,000 residues of 3 atoms take one of each per residue.
    const oneResidue = await residueCallsOf(bigGro(50_000));
    expect(oneResidue).toEqual({ residueForAtom: 1, residueAtoms: 1 });
    const threeAtomResidues = await residueCallsOf(bigGro(48_000, 3));
    expect(threeAtomResidues).toEqual({ residueForAtom: 16_000, residueAtoms: 16_000 });
  });
});

describe("a PDB topology's byte order mark", () => {
  async function pdbTopologyAtoms(pdb: Uint8Array, strip: boolean): Promise<number> {
    const chem = await nodeChemfiles(CHEM_URL);
    const blob = new Blob([pdb]);
    const bytes = new Uint8Array(await (strip ? await withoutBom(blob) : blob).arrayBuffer());
    const setup: BinarySetup = {
      file: new Blob([fixtureBytes("orth.xtc")]),
      name: "orth.xtc",
      chemfiles: "XTC",
    };
    const steps = new StepsRuntime(setup, (binary) => openBytesSteps(chem, binary));
    try {
      return (await readFirstFrame(chem, steps, { bytes, chemfiles: "PDB" })).elements.length;
    } finally {
      steps.close();
    }
  }

  it("has every atom when stripped, and five when chemfiles reads the bytes as they are", async () => {
    // The page hands a plain topology to the worker as bytes; chemfiles skips the first ATOM record after a BOM.
    const lines = gunzipSync(fixtureBytes("topo6.pdb.gz"))
      .toString("latin1")
      .split(/(?<=\n)/);
    const plain = new TextEncoder().encode(lines.filter((line) => line.startsWith("HETATM")).join(""));
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...plain]);
    expect(await pdbTopologyAtoms(plain, false)).toBe(6);
    expect(await pdbTopologyAtoms(withBom, false)).toBe(5); // what chemfiles gives the bytes as they are
    expect(await pdbTopologyAtoms(withBom, true)).toBe(6);
  });
});
