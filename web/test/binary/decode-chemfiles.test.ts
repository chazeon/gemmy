// The chemfiles decoder adapter (web/src/read/structure/decode/chemfiles.ts), made through createDecoder, against the reader it is
// built beside: the frames
// of each binary fixture (XTC, DCD, and a TRR written here) and each PDB or GRO fixture, read through the same chemfiles
// step reader the binary path uses (read/binary/chemfiles.ts stepReaderOf) and the same topology reading (readChemFile).
// The fixtures are web/test/fixtures/binary/ (scripts/make_binary_fixtures.mjs); the TRR and a 12-atom PDB topology are
// written into a temporary folder by the chemfiles node build, so no fixture is added.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type ChemModule, memoryReaderOf, readChemFile, stepReaderOf } from "@/read/binary/chemfiles";
import { type StepReader } from "@/read/binary/steps";
import { createDecoder } from "@/read/structure/decode";
import { type Batch, type DecodedFrames, type DecodeResult, type DecodeSetup } from "@/read/structure/read-types";
import { type TextColumn, wordCount, wordsOf } from "@/read/structure/text-column";
import { nodeChemfiles } from "../support/chem-read";

const FIXTURES = `${fileURLToPath(new URL("../..", import.meta.url))}test/fixtures/binary/`;
const CHEM_URL = new URL("../../vendor/chemfiles/node/chemfiles.node.mjs", import.meta.url).href;

// The generator's atoms (scripts/make_binary_fixtures.mjs): frame k moves each atom by 0.1 * k along each axis.
const SIX = [
  [1.0, 2.0, 3.0],
  [1.5, 2.2, 3.1],
  [2.0, 2.5, 3.5],
  [4.0, 5.0, 6.0],
  [6.5, 1.0, 2.0],
  [11.5, 9.5, 10.5],
];
const SIX_NAMES = ["O", "H", "H", "Na", "Cl", "Ar"];
const TWELVE = Array.from({ length: 12 }, (_, i) => [1.23456 + 0.37 * i, 2.0 + 0.11 * i, 3.5 - 0.05 * i]);
const TWELVE_NAMES = Array.from({ length: 12 }, (_, i) => ["O", "H", "C", "N"][i % 4]);

// The chemfiles node build's writer, as the fixture script uses it (only what this test writes).
interface NodeChemfiles {
  Frame: new () => {
    addAtom(atom: unknown, position: number[]): void;
    setCell(cell: unknown): void;
    set(name: string, value: number): void;
    delete(): void;
  };
  Atom: new (name: string) => unknown;
  UnitCell: new (lengths: number[], angles: number[]) => unknown;
  Trajectory: new (path: string, mode: string) => { write(frame: unknown): void; close(): void };
}

let chem: ChemModule;
let node: NodeChemfiles;
let scratch: string;

beforeAll(async () => {
  chem = await nodeChemfiles(CHEM_URL);
  node = (await import(/* @vite-ignore */ CHEM_URL)) as unknown as NodeChemfiles;
  scratch = mkdtempSync(join(tmpdir(), "decode-chemfiles-"));
});

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(`${FIXTURES}${name}`));

// Writes frames of `positions` (the generator's frame k moves by 0.1 * k), each with its step when `steps` is given, in a
// chemfiles format, and returns its bytes.
function written(
  ext: string,
  positions: number[][],
  names: string[],
  frames: number,
  cell: boolean,
  steps?: number[],
): Uint8Array {
  const path = join(scratch, `w${frames}-${positions.length}-${steps?.join("_") ?? "none"}.${ext}`);
  const trajectory = new node.Trajectory(path, "w");
  for (let k = 0; k < frames; k++) {
    const frame = new node.Frame();
    for (const [i, position] of positions.entries()) {
      frame.addAtom(
        new node.Atom(names[i]),
        position.map((x) => x + 0.1 * k),
      );
    }
    if (cell) frame.setCell(new node.UnitCell([10, 11, 12], [90, 90, 90]));
    if (steps !== undefined) frame.set("simulation_step", steps[k]);
    trajectory.write(frame);
    frame.delete();
  }
  trajectory.close();
  return new Uint8Array(readFileSync(path));
}

// The binary path's frames: the step reader over the bytes, as read/binary/chemfiles.ts reads them, for frames [0, count).
function stepFramesOf(bytes: Uint8Array, format: string, name: string, count?: number) {
  const reader: StepReader = stepReaderOf(name, chem, memoryReaderOf(chem, bytes, format), []);
  try {
    const size = count ?? reader.size;
    return Array.from({ length: size }, (_, index) => {
      const frame = reader.frame(index);
      return { positions: Array.from(frame.positions), lattice: frame.lattice.flat() };
    });
  } finally {
    reader.close();
  }
}

// A steps batch over frames [from, to) numbered from 1, as the cutter makes one. The payload is the file's bytes: a Blob
// is read by a BlobReader, which chemfiles allows only in a worker (the parse worker, where the adapter runs), and these
// tests run on the main thread.
function batchOf(bytes: Uint8Array, from: number, to: number, first: number): Batch {
  return {
    first,
    refs: null,
    steps: { from, to },
    payload: { bytes, from: 0 },
    governingHeader: null,
    bytes: bytes.length,
  };
}

// The setup of a read: the format, the file's name, and a PDB topology when one is given (its bytes).
function setupOf(format: string, name: string, topology: Uint8Array | null = null): DecodeSetup {
  return {
    format,
    name,
    typeChoice: null,
    topology: topology === null ? null : { bytes: topology, format: "pdb" },
    coordinates: null,
  };
}

// The chemfiles module the decoders are given: this test's node build (the page's loader is chemfilesModule).
const loadNode = async (): Promise<ChemModule> => chem;

// The result of one steps batch, decoded by createDecoder, with the decoder closed after.
async function decodeResult(
  name: string,
  format: string,
  bytes: Uint8Array,
  from: number,
  to: number,
  first: number,
  topology: Uint8Array | null = null,
): Promise<DecodeResult> {
  const decoder = await createDecoder(setupOf(format, name, topology), loadNode);
  try {
    return await decoder.decode(batchOf(bytes, from, to, first));
  } finally {
    decoder.close();
  }
}

// The frames of the one run of a steps batch (the batch has frames).
async function decodeSteps(
  name: string,
  format: string,
  bytes: Uint8Array,
  from: number,
  to: number,
  first: number,
  topology: Uint8Array | null = null,
): Promise<DecodedFrames> {
  const { runs } = await decodeResult(name, format, bytes, from, to, first, topology);
  return runs[0].frames;
}

// The frames of a whole PDB or GRO file, decoded by createDecoder's decodeWhole.
async function wholeOf(name: string, format: string, bytes: Uint8Array): Promise<DecodedFrames> {
  const decoder = await createDecoder(setupOf(format, name), loadNode);
  try {
    return (await decoder.decodeWhole(bytes)).frames;
  } finally {
    decoder.close();
  }
}

// The frame's positions as the decoder gives them: the frames' coords, one frame after another.
function frameCoords(decoded: DecodedFrames, atoms: number, frame: number): number[] {
  return Array.from(decoded.coords.subarray(3 * atoms * frame, 3 * atoms * (frame + 1)));
}

// Checks that a decoder result equals the binary path's frames: Cartesian positions and the cell, frame by frame.
function expectSameAsBinaryPath(
  decoded: DecodedFrames,
  expected: { positions: number[]; lattice: number[] }[],
  atoms: number,
) {
  expect(decoded.count).toBe(expected.length);
  expected.forEach((frame, index) => {
    expect(frameCoords(decoded, atoms, index)).toEqual(frame.positions);
    expect(Array.from(decoded.lattice.subarray(9 * index, 9 * index + 9))).toEqual(frame.lattice);
  });
}

describe("a binary trajectory's steps batch", () => {
  it.each([
    ["orth.dcd", "DCD"],
    ["orth.xtc", "XTC"],
    ["tri.dcd", "DCD"],
    ["tri.xtc", "XTC"],
  ])("%s gives the binary path's positions and cells, with the topology's names", async (name, format) => {
    const bytes = fixture(name);
    const topology = gunzipSync(fixture("topo6.pdb.gz"));
    const file = await readChemFile(chem, topology, "PDB");
    const expected = stepFramesOf(bytes, format, name);
    const decoded = await decodeSteps(name, format, bytes, 1, expected.length + 1, 0, topology);
    expect(decoded.failure).toBeNull();
    expectSameAsBinaryPath(decoded, expected, SIX.length);
    expect(decoded.names).toEqual(file.labels);
    expect(decoded.elements).toEqual(file.elements);
    // One record per residue, at its first atom; an atom in no residue has residueOf -1.
    const firstAtoms = file.residues.flatMap((first, atom) => (first === atom ? [atom] : []));
    expect(decoded.residues).toEqual(firstAtoms.map((atom) => ({ name: file.residueNames[atom], firstAtom: atom })));
    expect(Array.from(decoded.residueOf ?? [])).toEqual(
      file.residues.map((first) => (first < 0 ? -1 : firstAtoms.indexOf(first))),
    );
    expect(decoded.ids).toBeNull();
    expect(decoded.imageFlags).toBeNull();
    // chemfiles' XTC reader gives each frame a step number, which the fixture generator never sets, so each is 0; its DCD
    // reader gives none. (A step that is set is read back: the TRR test below.)
    expect(decoded.timesteps).toEqual(format === "XTC" ? Float64Array.from([0, 0, 0, 0, 0]) : null);
    expect(Array.from(decoded.origin)).toEqual(new Array(3 * expected.length).fill(0));
  });

  it("orth.dcd and orth.xtc hold the generator's positions and cell", async () => {
    for (const [name, format] of [
      ["orth.dcd", "DCD"],
      ["orth.xtc", "XTC"],
    ]) {
      const bytes = fixture(name);
      const decoded = await decodeSteps(name, format, bytes, 1, 6, 0);
      expect(decoded.count).toBe(5);
      SIX.forEach((atom, a) => {
        for (let k = 0; k < 5; k++) {
          const at = 3 * 6 * k + 3 * a;
          for (const axis of [0, 1, 2]) {
            expect(decoded.coords[at + axis]).toBeCloseTo(atom[axis] + 0.1 * k, 2);
          }
        }
      });
      expect(decoded.lattice[0]).toBeCloseTo(10, 3);
      expect(decoded.lattice[4]).toBeCloseTo(11, 3);
      expect(decoded.lattice[8]).toBeCloseTo(12, 3);
      expect(Array.from(decoded.pbc.subarray(0, 3))).toEqual([1, 1, 1]);
    }
  });

  it("a TRR written here gives the binary path's frames, and the steps the writer set", async () => {
    const bytes = written("trr", SIX, SIX_NAMES, 4, true, [10, 20, 30, 40]);
    const expected = stepFramesOf(bytes, "TRR", "run.trr");
    const decoded = await decodeSteps("run.trr", "TRR", bytes, 1, 5, 0);
    expectSameAsBinaryPath(decoded, expected, 6);
    expect(decoded.names).toBeNull();
    expect(decoded.timesteps).toEqual(Float64Array.from([10, 20, 30, 40]));
  });

  it("a 12-atom XTC with a 12-atom PDB topology gives the names and residues of frame 1", async () => {
    const bytes = fixture("twelve.xtc");
    const topology = written("pdb", TWELVE, TWELVE_NAMES, 1, true);
    const file = await readChemFile(chem, topology, "PDB");
    const expected = stepFramesOf(bytes, "XTC", "twelve.xtc");
    const decoded = await decodeSteps("twelve.xtc", "XTC", bytes, 1, 3, 0, topology);
    expect(decoded.count).toBe(2);
    expectSameAsBinaryPath(decoded, expected, 12);
    expect(decoded.names).toEqual(file.labels);
    expect(decoded.names).toHaveLength(12);
  });

  it("a batch that starts after frame 1 has no names, and numbers its frames from its first", async () => {
    const bytes = fixture("orth.dcd");
    const topology = gunzipSync(fixture("topo6.pdb.gz"));
    const expected = stepFramesOf(bytes, "DCD", "orth.dcd");
    const decoded = await decodeSteps("orth.dcd", "DCD", bytes, 3, 5, 2, topology);
    expect(decoded.count).toBe(2);
    expect(decoded.names).toBeNull();
    expect(decoded.residues).toBeNull();
    expect(frameCoords(decoded, 6, 0)).toEqual(expected[2].positions);
    expect(frameCoords(decoded, 6, 1)).toEqual(expected[3].positions);
  });

  it("a truncated DCD gives the frames before the cut and a failure at the first frame cut short", async () => {
    const bytes = fixture("cut836.dcd");
    const decoded = await decodeSteps("cut836.dcd", "DCD", bytes, 1, 6, 0, gunzipSync(fixture("topo6.pdb.gz")));
    const whole = stepFramesOf(fixture("orth.dcd"), "DCD", "orth.dcd");
    expect(decoded.count).toBeLessThan(whole.length);
    expect(decoded.failure).not.toBeNull();
    expect(decoded.failure?.frame).toBe(decoded.count);
    expect(decoded.failure?.stage).toBe("decode");
    expect(decoded.failure?.text).toContain(`frame ${decoded.count + 1}`);
    expectSameAsBinaryPath(decoded, whole.slice(0, decoded.count), 6);
  });

  it("a truncated XTC gives the frames before the cut and a failure at the first frame cut short", async () => {
    const bytes = fixture("cut600.xtc");
    const decoded = await decodeSteps("cut600.xtc", "XTC", bytes, 1, 6, 0);
    const whole = stepFramesOf(fixture("orth.xtc"), "XTC", "orth.xtc");
    expect(decoded.count).toBeLessThan(whole.length);
    expect(decoded.failure?.frame).toBe(decoded.count);
    expect(decoded.failure?.text).toContain(`frame ${decoded.count + 1}`);
    expectSameAsBinaryPath(decoded, whole.slice(0, decoded.count), 6);
  });

  it("a file cut inside its first frame gives no frame and a failure at the batch's first frame", async () => {
    const decoded = await decodeResult("head60.xtc", "XTC", fixture("head60.xtc"), 1, 6, 0);
    expect(decoded.runs).toEqual([]);
    expect(decoded.failure).toEqual({ frame: 0, stage: "decode", text: expect.stringContaining("head60.xtc") });
  });

  it("a topology whose atoms differ from the batch's is refused at frame 1", async () => {
    const bytes = fixture("twelve.xtc");
    const decoded = await decodeResult("twelve.xtc", "XTC", bytes, 1, 3, 0, gunzipSync(fixture("topo6.pdb.gz")));
    expect(decoded.runs).toEqual([]);
    expect(decoded.failure?.text).toBe("twelve.xtc has 12 atoms, but its topology has 6");
  });

  it("the Decoder is the chemfiles backend, and refuses a batch with no steps", async () => {
    const decoder = await createDecoder(setupOf("DCD", "orth.dcd"), loadNode);
    expect(decoder.backend).toBe("chemfiles");
    const text = { ...batchOf(fixture("orth.dcd"), 1, 6, 0), steps: null };
    await expect(decoder.decode(text)).rejects.toThrow("orth.dcd: a binary batch has no steps");
    decoder.close();
  });
});

describe("a PDB or GRO file's models", () => {
  it("gives one frame per model, with the file's serials as ids", async () => {
    const bytes = fixture("multi.pdb");
    const expected = stepFramesOf(bytes, "PDB", "multi.pdb");
    const decoded = await wholeOf("multi.pdb", "pdb", bytes);
    expect(expected).toHaveLength(3);
    expect(decoded.count).toBe(3);
    expect(decoded.failure).toBeNull();
    // Only model 1 carries the CRYST1 cell as chemfiles reads it; the adapter gives the later models the file's cell.
    expect(expected[1].lattice.every((value) => value === 0)).toBe(true);
    const fileCell = expected.map((frame) => ({ ...frame, lattice: expected[0].lattice }));
    expectSameAsBinaryPath(decoded, fileCell, 4);
    const ids = decoded.ids as TextColumn;
    expect(wordsOf(ids, 0, wordCount(ids))).toEqual(["1", "2", "3", "4", "1", "2", "3", "4", "1", "2", "3", "4"]);
    const file = await readChemFile(chem, bytes, "PDB");
    expect(decoded.names).toEqual(file.labels);
    expect(decoded.elements).toEqual(file.elements);
  });

  it("seeds a fresh PDB decoder with the file cell when its batch starts at model two", async () => {
    const bytes = fixture("multi.pdb");
    const frames = stepFramesOf(bytes, "PDB", "multi.pdb");
    const decoded = await decodeSteps("multi.pdb", "pdb", bytes, 2, 4, 1);
    const expected = frames.slice(1).map((frame) => ({ ...frame, lattice: frames[0].lattice }));
    expect(decoded.failure).toBeNull();
    expectSameAsBinaryPath(decoded, expected, 4);
  });

  it("gives one frame per GRO frame, with no ids", async () => {
    const bytes = fixture("multi.gro");
    const expected = stepFramesOf(bytes, "GRO", "multi.gro");
    const decoded = await wholeOf("multi.gro", "gro", bytes);
    expect(expected).toHaveLength(3);
    expectSameAsBinaryPath(decoded, expected, 4);
    expect(decoded.ids).toBeNull();
    const file = await readChemFile(chem, bytes, "GRO");
    expect(decoded.names).toEqual(file.labels);
  });

  it("a single-frame GRO gives one frame", async () => {
    const decoded = await wholeOf("single.gro", "gro", fixture("single.gro"));
    expect(decoded.count).toBe(1);
    expect(decoded.failure).toBeNull();
  });

  it("a PDB without serials gives no ids", async () => {
    const text = [
      "CRYST1   30.000   30.000   30.000  90.00  90.00  90.00 P 1           1",
      "ATOM        N   ALA A   1       1.000   2.000   3.000  1.00  0.00           N",
      "ATOM        C   ALA A   1       2.000   2.000   3.000  1.00  0.00           C",
      "END",
      "",
    ].join("\n");
    const decoded = await wholeOf("noserial.pdb", "pdb", new TextEncoder().encode(text));
    expect(decoded.count).toBe(1);
    expect(decoded.ids).toBeNull();
    expect(decoded.names).toEqual(["N", "C"]);
  });

  it("a model that changes its atom count ends the file with a failure at that model", async () => {
    const bytes = fixture("changing.gro");
    const whole = stepFramesOf(bytes, "GRO", "changing.gro", 2);
    const decoded = await wholeOf("changing.gro", "gro", bytes);
    expect(decoded.count).toBe(2);
    expect(decoded.failure).toEqual({
      frame: 2,
      stage: "decode",
      text: "changing.gro: frame 3 has 3 atoms, but frame 1 has 4",
    });
    expectSameAsBinaryPath(decoded, whole, 4);
  });
});

describe("one decoder over a read", () => {
  it("decodes two batches from one open reader: the module and the reader are made once", async () => {
    const bytes = fixture("orth.xtc");
    let loads = 0;
    let opened = 0;
    const counted: ChemModule = {
      ...chem,
      MemoryReader: class extends chem.MemoryReader {
        constructor(data: Uint8Array, format: string) {
          super(data, format);
          opened++;
        }
      },
    };
    const decoder = await createDecoder(setupOf("XTC", "orth.xtc"), async () => {
      loads++;
      return counted;
    });
    const first = await decoder.decode(batchOf(bytes, 1, 3, 0));
    const second = await decoder.decode(batchOf(bytes, 3, 6, 2));
    decoder.close();
    expect(loads).toBe(1);
    expect(opened).toBe(1);
    const whole = stepFramesOf(bytes, "XTC", "orth.xtc");
    expect(first.runs).toHaveLength(1);
    expect(second.runs).toHaveLength(1);
    expectSameAsBinaryPath(first.runs[0].frames, whole.slice(0, 2), 6);
    expectSameAsBinaryPath(second.runs[0].frames, whole.slice(2, 5), 6);
    expect(second.failure).toBeNull();
  });
});
