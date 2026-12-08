// The fastatoms decoder adapter (read/structure/decode/fastatoms.ts, transition 1b), made through createDecoder and checked on its
// raw values, not normalized ones: the geometry fixtures (phase-1 acceptance cases), the ids as written, the prefix and failure, the R1 origin, the
// header runs of a batch, a fixed-cell XDATCAR's governing header, and a CIF read whole.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { createScanner } from "@/read/scan/driver";
import { createDecoder } from "@/read/structure/decode";
import { initStructureReader } from "@/read/structure/fastatoms";
import { type Batch, type DecodedRun, type DecodeResult, type DecodeSetup } from "@/read/structure/read-types";
import { type TextColumn, wordCount, wordsOf } from "@/read/structure/text-column";
import { scanWhole } from "../support/read";

const FIXTURES = fileURLToPath(new URL("../../../tests/fixtures/", import.meta.url));

// Every word of an id column, as strings (none for no column).
function allWords(column: TextColumn | null): string[] {
  return column === null ? [] : wordsOf(column, 0, wordCount(column));
}

function fixture(path: string): string {
  return readFileSync(`${FIXTURES}${path}`, "utf-8");
}

function setupOf(format: string, name: string, coordinates: "direct" | "cartesian" | null = null): DecodeSetup {
  return { format, name, typeChoice: null, topology: null, coordinates };
}

// The runs of a text: a whole file (a POSCAR or CIF, one structure) through decodeWhole, anything else as one batch from
// file offset 0 (the scanner cuts its frames, as the cutter does).
async function decodeBatch(
  text: string,
  format: string,
  name: string,
  coordinates: "direct" | "cartesian" | null = null,
): Promise<readonly DecodedRun[]> {
  if (format === "vasp" || format === "cif") {
    const decoder = await createDecoder(setupOf(format, name, coordinates));
    try {
      return [await decoder.decodeWhole(new TextEncoder().encode(text))];
    } finally {
      decoder.close();
    }
  }
  return (await decodeResult(text, format, name, coordinates)).runs;
}

// The result of a text decoded as one batch from file offset 0.
async function decodeResult(
  text: string,
  format: string,
  name: string,
  coordinates: "direct" | "cartesian" | null = null,
): Promise<DecodeResult> {
  const bytes = new TextEncoder().encode(text);
  const decoder = await createDecoder(setupOf(format, name, coordinates));
  try {
    const refs = scanWhole(createScanner(name), bytes);
    const batch: Batch = {
      first: 0,
      refs,
      steps: null,
      payload: { bytes, from: 0 },
      governingHeader: null,
      bytes: bytes.length,
    };
    return await decoder.decode(batch);
  } finally {
    decoder.close();
  }
}

// The dump of a fixture, decoded as one batch.
function dumpRuns(file: string): Promise<readonly DecodedRun[]> {
  return decodeBatch(fixture(file), "lammps-dump", file.split("/").pop() ?? file);
}

// The inverse of a row-major 3x3 matrix (its rows are the lattice vectors).
function inverse3(m: readonly number[]): number[] {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const D = -(b * i - c * h);
  const E = a * i - c * g;
  const F = -(a * h - b * g);
  const G = b * f - c * e;
  const H = -(a * f - c * d);
  const I = a * e - b * d;
  const det = a * A + b * B + c * C;
  return [A, D, G, B, E, H, C, F, I].map((value) => value / det);
}

// The fractions of a Cartesian point in a cell: r = f . L, so f = r . L^-1.
function fractionsOf(cell: readonly number[], cartesian: readonly number[]): number[] {
  const inv = inverse3(cell);
  return [0, 1, 2].map((j) => cartesian[0] * inv[j] + cartesian[1] * inv[3 + j] + cartesian[2] * inv[6 + j]);
}

// The decoded frames of every run, as one list: frame f's cell, its positions (fractions when the run's triplet is scaled,
// else the Cartesian positions converted to fractions), its ids and its labels.
interface FlatFrame {
  readonly fractions: number[];
  readonly ids: string[] | null;
  readonly labels: string[] | null;
}

function _flatten(runs: readonly DecodedRun[]): FlatFrame[] {
  const frames: FlatFrame[] = [];
  for (const { header, frames: part } of runs) {
    const n = part.count === 0 ? 0 : part.coords.length / (3 * part.count);
    for (let f = 0; f < part.count; f++) {
      const cell = Array.from(part.lattice.slice(9 * f, 9 * f + 9));
      const coords = Array.from(part.coords.slice(3 * n * f, 3 * n * (f + 1)));
      const fractions: number[] = [];
      for (let k = 0; k < n; k++) {
        const point = coords.slice(3 * k, 3 * k + 3);
        fractions.push(...(header.triplet.scaled ? point : fractionsOf(cell, point)));
      }
      frames.push({
        fractions,
        ids: part.ids === null ? null : wordsOf(part.ids, n * f, n),
        labels: part.names === null ? null : part.names.slice(n * f, n * (f + 1)),
      });
    }
  }
  return frames;
}

beforeAll(async () => {
  await initStructureReader();
});

describe("createDecoder: the geometry fixtures (raw values)", () => {
  it("unwrapped-input: the xu triplet, Cartesian, no flags, element column", async () => {
    const [{ frames: part }] = await dumpRuns("geometry/unwrapped-input/input.dump");
    expect(part.count).toBe(3);
    expect(part.failure).toBeNull();
    expect(Array.from(part.coords)).toEqual([9, 5, 5, 15, 5, 5, 21, 5, 5]);
    expect(part.imageFlags).toBeNull();
    expect(part.elements).toEqual(["Ar", "Ar", "Ar"]);
    expect(allWords(part.ids)).toEqual(["1", "1", "1"]);
    expect(Array.from(part.timesteps ?? [])).toEqual([0, 1, 2]);
  });

  it("image-flags: the x triplet with its flags on each frame", async () => {
    const [{ frames: part }] = await dumpRuns("geometry/image-flags/input.dump");
    expect(part.count).toBe(3);
    expect(Array.from(part.coords)).toEqual([9, 5, 5, 3, 5, 5, 7, 5, 5]);
    expect(Array.from(part.imageFlags ?? [])).toEqual([0, 0, 0, 1, 0, 0, 1, 0, 0]);
  });

  it("column-switch: three segments (xu, x, xu), each with its own triplet", async () => {
    const parts = (await dumpRuns("geometry/column-switch/input.dump")).map((run) => run.frames);
    expect(parts.map((part) => part.count)).toEqual([2, 1, 1]);
    expect(Array.from(parts[0].coords)).toEqual([9, 5, 5, 11, 5, 5]);
    expect(parts[1].imageFlags).toBeNull();
    expect(Array.from(parts[1].coords)).toEqual([3, 5, 5]);
    expect(Array.from(parts[2].coords)).toEqual([15, 5, 5]);
    expect(Array.from(parts[1].timesteps ?? [])).toEqual([2]);
  });

  it("large-opposite-flags: the flags are exactly plus and minus one million", async () => {
    const [{ frames: part }] = await dumpRuns("geometry/large-opposite-flags/input.dump");
    expect(Array.from(part.imageFlags ?? [])).toEqual([1000000, 0, 0, -1000000, 0, 0]);
  });

  it("box-flip: the cells of the two frames, and the raw fractions", async () => {
    const [{ frames: part }] = await dumpRuns("geometry/box-flip/input.dump");
    expect(part.count).toBe(2);
    expect(Array.from(part.lattice.slice(0, 9))).toEqual([10, 0, 0, 4.9, 10, 0, 0, 0, 10]);
    expect(Array.from(part.lattice.slice(9, 18))).toEqual([10, 0, 0, -5.1, 10, 0, 0, 0, 10]);
    const expected = [0.2, 0.7, 0.5, 0.9, 0.7, 0.5];
    for (let k = 0; k < expected.length; k++) expect(part.coords[k]).toBeCloseTo(expected[k], 9);
  });

  it("changing-cell: each frame keeps its own cell", async () => {
    const [{ frames: part }] = await dumpRuns("geometry/changing-cell/input.dump");
    expect([part.lattice[0], part.lattice[9], part.lattice[18]]).toEqual([10, 11, 12]);
  });
});

describe("createDecoder: ids, origin and failure", () => {
  it("reads ids as written, exact above 2^53, in file order", async () => {
    const text = [
      "ITEM: TIMESTEP",
      "0",
      "ITEM: NUMBER OF ATOMS",
      "2",
      "ITEM: BOX BOUNDS pp pp pp",
      "0 10",
      "0 10",
      "0 10",
      "ITEM: ATOMS id type x y z",
      "9007199254740993 1 1 1 1",
      "9007199254740992 1 2 2 2",
      "",
    ].join("\n");
    const [{ frames: part }] = await decodeBatch(text, "lammps-dump", "dump.lammpstrj");
    expect(allWords(part.ids)).toEqual(["9007199254740993", "9007199254740992"]);
    expect(Array.from(part.coords)).toEqual([1, 1, 1, 2, 2, 2]);
  });

  it("reads a dump whose ids are UUIDs as written, in file order", async () => {
    const text = [
      "ITEM: TIMESTEP",
      "0",
      "ITEM: NUMBER OF ATOMS",
      "2",
      "ITEM: BOX BOUNDS pp pp pp",
      "0 10",
      "0 10",
      "0 10",
      "ITEM: ATOMS id type x y z",
      "f47ac10b-58cc-4372-a567-0e02b2c3d479 1 1 1 1",
      "3f2c9a1e-7b4d-4e8a-9c1f-0a1b2c3d4e5f 1 2 2 2",
      "",
    ].join("\n");
    const [{ frames: part }] = await decodeBatch(text, "lammps-dump", "uuid.lammpstrj");
    expect(part.failure).toBeNull();
    expect(allWords(part.ids)).toEqual([
      "f47ac10b-58cc-4372-a567-0e02b2c3d479",
      "3f2c9a1e-7b4d-4e8a-9c1f-0a1b2c3d4e5f",
    ]);
    expect(Array.from(part.coords)).toEqual([1, 1, 1, 2, 2, 2]);
  });

  it("the R1 origin of a tilted box, and positions measured from it", async () => {
    const text = fixture("reader-contract/R1-dump-origin/origin-tilted.dump");
    const [{ frames: part }] = await decodeBatch(text, "lammps-dump", "dump.lammpstrj");
    expect(Array.from(part.origin.slice(0, 3))).toEqual([-1, 2, 0.5]);
    expect(Array.from(part.lattice.slice(0, 9))).toEqual([4, 0, 0, -1, 4, 0, 0.5, 0.25, 4]);
    // The first atom sits at (-0.4375, 4.03125, 1.0): its fractions from the origin are the contract's (0.25, 0.5, 0.125).
    const fractions = fractionsOf(Array.from(part.lattice.slice(0, 9)), Array.from(part.coords.slice(0, 3)));
    const expected = [0.25, 0.5, 0.125];
    for (let k = 0; k < 3; k++) expect(fractions[k]).toBeCloseTo(expected[k], 9);
  });

  it("an abc-origin dump's origin is the fourth word of its vector lines", async () => {
    const text = [
      "ITEM: TIMESTEP",
      "0",
      "ITEM: NUMBER OF ATOMS",
      "1",
      "ITEM: BOX BOUNDS abc origin pp pp pp",
      "10 0 0 1",
      "0 10 0 2",
      "0 0 10 3",
      "ITEM: ATOMS id type x y z",
      "1 1 5 6 7",
      "",
    ].join("\n");
    const [{ frames: part }] = await decodeBatch(text, "lammps-dump", "dump.lammpstrj");
    expect(Array.from(part.origin)).toEqual([1, 2, 3]);
    expect(Array.from(part.coords)).toEqual([4, 4, 4]);
  });

  it("a broken second frame keeps the first and names frame 2 (0-based 1)", async () => {
    const text = [
      "ITEM: TIMESTEP",
      "0",
      "ITEM: NUMBER OF ATOMS",
      "1",
      "ITEM: BOX BOUNDS pp pp pp",
      "0 10",
      "0 10",
      "0 10",
      "ITEM: ATOMS id type x y z",
      "1 1 1 1 1",
      "ITEM: TIMESTEP",
      "1",
      "ITEM: NUMBER OF ATOMS",
      "1",
      "ITEM: BOX BOUNDS pp pp pp",
      "0 10",
      "0 10",
      "0 10",
      "ITEM: ATOMS id type x y z",
      "1 1 oops 1 1",
      "",
    ].join("\n");
    const [{ frames: part }] = await decodeBatch(text, "lammps-dump", "dump.lammpstrj");
    expect(part.count).toBe(1);
    expect(part.failure).not.toBeNull();
    expect(part.failure?.frame).toBe(1);
    expect(part.failure?.stage).toBe("decode");
    expect(Array.from(part.coords)).toEqual([1, 1, 1]);
  });
});

describe("createDecoder: the fastatoms backend over a batch", () => {
  it("decodes a batch of the unwrapped-input frames from its refs and payload", async () => {
    const text = fixture("geometry/unwrapped-input/input.dump");
    const bytes = new TextEncoder().encode(text);
    const refs = scanWhole(createScanner("dump.lammpstrj"), bytes);
    const batch: Batch = {
      first: 0,
      refs,
      steps: null,
      payload: { bytes, from: 0 },
      governingHeader: null,
      bytes: bytes.length,
    };
    const decoder = await createDecoder(setupOf("lammps-dump", "dump.lammpstrj"));
    const [{ header, frames: decoded }] = (await decoder.decode(batch)).runs;
    decoder.close();
    expect(header.triplet).toEqual({ name: "xu", scaled: false, wrapping: "unwrapped" });
    expect(header.atomCount).toBe(1);
    expect(decoded.count).toBe(3);
    expect(Array.from(decoded.coords)).toEqual([9, 5, 5, 15, 5, 5, 21, 5, 5]);
    expect(Array.from(decoded.timesteps ?? [])).toEqual([0, 1, 2]);
    expect(decoded.imageFlags).toBeNull();
  });

  it("returns one run per header run of a batch that spans two", async () => {
    const text = [
      "ITEM: TIMESTEP",
      "0",
      "ITEM: NUMBER OF ATOMS",
      "1",
      "ITEM: BOX BOUNDS pp pp pp",
      "0 10",
      "0 10",
      "0 10",
      "ITEM: ATOMS id type x y z",
      "1 1 1 1 1",
      "ITEM: TIMESTEP",
      "1",
      "ITEM: NUMBER OF ATOMS",
      "1",
      "ITEM: BOX BOUNDS pp pp pp",
      "0 10",
      "0 10",
      "0 10",
      "ITEM: ATOMS id type xu yu zu",
      "1 1 2 2 2",
      "",
    ].join("\n");
    const runs = await decodeBatch(text, "lammps-dump", "two-runs.dump");
    expect(runs.map((run) => run.header.triplet.name)).toEqual(["x", "xu"]);
    expect(runs.map((run) => run.frames.count)).toEqual([1, 1]);
    expect(Array.from(runs[0].frames.coords)).toEqual([1, 1, 1]);
    expect(Array.from(runs[1].frames.coords)).toEqual([2, 2, 2]);
    expect(Array.from(runs[1].frames.timesteps ?? [])).toEqual([1]);
  });

  it("a dump run whose columns name no coordinate triplet ends the batch with a failure, after its frames", async () => {
    const text = [
      "ITEM: TIMESTEP",
      "0",
      "ITEM: NUMBER OF ATOMS",
      "1",
      "ITEM: BOX BOUNDS pp pp pp",
      "0 10",
      "0 10",
      "0 10",
      "ITEM: ATOMS id type x y z",
      "1 1 1 1 1",
      "ITEM: TIMESTEP",
      "1",
      "ITEM: NUMBER OF ATOMS",
      "1",
      "ITEM: BOX BOUNDS pp pp pp",
      "0 10",
      "0 10",
      "0 10",
      "ITEM: ATOMS id type foo bar",
      "1 1 2 2",
      "",
    ].join("\n");
    const { runs, failure } = await decodeResult(text, "lammps-dump", "no-triplet.dump");
    expect(runs).toHaveLength(1);
    expect(runs[0].frames.count).toBe(1);
    expect(Array.from(runs[0].frames.coords)).toEqual([1, 1, 1]);
    expect(runs[0].frames.failure).toBeNull();
    expect(failure).toEqual({
      frame: 1,
      stage: "decode",
      text: "frame 2: no complete coordinate triplet was found in its ATOMS columns",
    });
  });

  it("a fixed-cell XDATCAR frame reads its header from the batch's governing header", async () => {
    const name = "XDATCAR";
    const text = fixture("reader-contract/R20-xdatcar-cartesian/XDATCAR");
    const bytes = new TextEncoder().encode(text);
    const refs = scanWhole(createScanner(name), bytes);
    const whole = await decodeBatch(text, "xdatcar", name, "cartesian");
    const second = refs[1];
    if (second.header === null || second.header.start >= second.start) throw new Error("expected a fixed-cell frame");
    const decoder = await createDecoder(setupOf("xdatcar", name, "cartesian"));
    const batch: Batch = {
      first: 1,
      refs: [second],
      steps: null,
      payload: { bytes: bytes.subarray(second.start, second.end), from: second.start },
      governingHeader: bytes.subarray(second.header.start, second.header.end),
      bytes: second.end - second.start,
    };
    const [{ frames: decoded }] = (await decoder.decode(batch)).runs;
    decoder.close();
    const [{ frames: all }] = whole;
    const atoms = all.coords.length / (3 * all.count);
    expect(decoded.count).toBe(1);
    expect(decoded.failure).toBeNull();
    expect(Array.from(decoded.coords)).toEqual(Array.from(all.coords.slice(3 * atoms, 6 * atoms)));
    expect(Array.from(decoded.lattice)).toEqual(Array.from(all.lattice.slice(9, 18)));
  });

  it("refuses a frame whose header lies before the batch when no governing header is named", async () => {
    const text = fixture("reader-contract/R20-xdatcar-cartesian/XDATCAR");
    const bytes = new TextEncoder().encode(text);
    const second = scanWhole(createScanner("XDATCAR"), bytes)[1];
    const decoder = await createDecoder(setupOf("xdatcar", "XDATCAR", "cartesian"));
    const batch: Batch = {
      first: 1,
      refs: [second],
      steps: null,
      payload: { bytes: bytes.subarray(second.start, second.end), from: second.start },
      governingHeader: null,
      bytes: second.end - second.start,
    };
    await expect(decoder.decode(batch)).rejects.toThrow("names no governing header");
    decoder.close();
  });

  it("a CIF read whole: fractional sites, wrapped in the cell", async () => {
    const decoder = await createDecoder(setupOf("cif", "NaCl-labels.cif"));
    const bytes = new TextEncoder().encode(fixture("reader-contract/R12-cif-labels/NaCl-labels.cif"));
    const { header, frames } = await decoder.decodeWhole(bytes);
    decoder.close();
    expect(header.triplet).toEqual({ name: "xs", scaled: true, wrapping: "wrapped" });
    expect(header.atomCount).toBe(2);
    expect(frames.count).toBe(1);
    expect(Array.from(frames.coords)).toEqual([0, 0, 0, 0.5, 0.5, 0.5]);
    expect(Array.from(frames.lattice.slice(0, 9))).toEqual([4, 0, 0, 0, 4, 0, 0, 0, 4]);
  });

  it("a CIF keeps the site of maximum occupancy, with its element symbols and occupancies (R12)", async () => {
    const [run] = await decodeBatch(fixture("reader-contract/R12-cif-disorder/disorder.cif"), "cif", "disorder.cif");
    expect(run.header.atomCount).toBe(2);
    expect(run.frames.elements).toEqual(["Co", "Cl"]);
    expect(run.frames.partial).toEqual([{ index: 0, occupants: { Co: 0.7, Fe: 0.3 } }]);
  });
});

describe("createDecoder: LAMMPS types, masses and data files", () => {
  const dir = "reader-contract/";

  it("a type map gives typeLabels the map's labels (R8)", async () => {
    const text = fixture(`${dir}R8-map-over-element-column/element.dump`);
    const decoder = await createDecoder({
      ...setupOf("lammps-dump", "element.dump"),
      typeChoice: { map: { 1: "Fe1", 2: "O" }, strict: true },
    });
    const bytes = new TextEncoder().encode(text);
    const refs = scanWhole(createScanner("element.dump"), bytes);
    const { runs } = await decoder.decode({
      first: 0,
      refs,
      steps: null,
      payload: { bytes, from: 0 },
      governingHeader: null,
      bytes: bytes.length,
    });
    decoder.close();
    expect(Array.from(runs[0].frames.typeLabels ?? [])).toEqual([
      [1, "Fe1"],
      [2, "O"],
    ]);
  });

  it("a lenient map neutralizes the element column of a type it leaves out (R8)", async () => {
    const text = fixture(`${dir}R8-map-over-element-column/element.dump`);
    const decoder = await createDecoder({
      ...setupOf("lammps-dump", "element.dump"),
      typeChoice: { map: { 1: "Fe1" }, strict: false },
    });
    const bytes = new TextEncoder().encode(text);
    const refs = scanWhole(createScanner("element.dump"), bytes);
    const { runs } = await decoder.decode({
      first: 0,
      refs,
      steps: null,
      payload: { bytes, from: 0 },
      governingHeader: null,
      bytes: bytes.length,
    });
    decoder.close();
    expect(runs[0].frames.elements).toEqual(["Mg", "X"]);
  });

  it("a dump's mass column gives each atom's mass (R13)", async () => {
    const [run] = await dumpRuns(`${dir}R13-nomap-dump-mass/mass.dump`);
    expect(Array.from(run.frames.masses ?? [])).toEqual([15.999]);
  });

  it("a dump that opens with an ITEM: UNITS block decodes its frames (the block is not a frame)", async () => {
    const result = await decodeResult(
      fixture(`${dir}U-R5-dump-first-block-units/structure.dump`),
      "lammps-dump",
      "structure.dump",
    );
    expect(result.failure).toBeNull();
    expect(result.runs.map((run) => run.frames.count)).toEqual([2]);
  });

  it("a failing first frame gives no run, and the failure is the result's", async () => {
    const text = [
      "ITEM: TIMESTEP",
      "0",
      "ITEM: NUMBER OF ATOMS",
      "1",
      "ITEM: BOX BOUNDS pp pp pp",
      "0 10",
      "0 10",
      "0 10",
      "ITEM: ATOMS id type x y z",
      "1 1 oops 1 1",
      "",
    ].join("\n");
    const result = await decodeResult(text, "lammps-dump", "bad.dump");
    expect(result.runs).toEqual([]);
    expect(result.failure).toMatchObject({ frame: 0, stage: "decode" });
  });

  it("a data file decodes its names, types, Masses comments, masses, image flags and origin (R1, R2, R13)", async () => {
    const decoder = await createDecoder(setupOf("lammps-data", "disagree.data"));
    const bytes = new TextEncoder().encode(fixture(`${dir}R13-nomap-masses-disagree/disagree.data`));
    const { header, frames } = await decoder.decodeWhole(bytes);
    decoder.close();
    expect(header.triplet).toEqual({ name: "x", scaled: false, wrapping: "wrapped" });
    expect(frames.names).toEqual(["1", "2"]);
    expect(Array.from(frames.types ?? [])).toEqual([1, 2]);
    expect(Array.from(frames.massComments ?? [])).toEqual([
      [1, "Mg1"],
      [2, "O"],
    ]);
    expect(Array.from(frames.masses ?? [])).toEqual([15.999, 15.999]);
    expect(frames.typeLabels).toBeNull();
    expect(allWords(frames.ids)).toEqual(["1", "2"]);
  });

  it("a data file's image flags come with its wrapped positions, and its origin is its header's", async () => {
    const decoder = await createDecoder(setupOf("lammps-data", "image.data"));
    const flagged = await decoder.decodeWhole(
      new TextEncoder().encode(fixture(`${dir}R2-data-image-flags/image.data`)),
    );
    const shifted = await decoder.decodeWhole(
      new TextEncoder().encode(fixture(`${dir}R1-data-general-triclinic/general.data`)),
    );
    decoder.close();
    expect(Array.from(flagged.frames.imageFlags ?? [])).toEqual([1, 0, 0, 0, 1, 0]);
    expect(Array.from(flagged.frames.coords.slice(0, 3))).toEqual([5, 1, 1]);
    expect(Array.from(shifted.frames.origin)).toEqual([-1, 2, 0.5]);
  });

  it("a data file's own labels are its typeLabels, and a map's labels win over them (R7, R8)", async () => {
    const bytes = new TextEncoder().encode(fixture(`${dir}R7-type-labels-permuted/permuted.data`));
    const plain = await createDecoder(setupOf("lammps-data", "permuted.data"));
    const given = (await plain.decodeWhole(bytes)).frames.typeLabels;
    plain.close();
    expect(Array.from(given ?? [])).toEqual([
      [2, "O"],
      [1, "Fe"],
    ]);
    const mapped = await createDecoder({
      ...setupOf("lammps-data", "permuted.data"),
      typeChoice: { map: { 1: "Fe1", 2: "O" }, strict: true },
    });
    const winning = (await mapped.decodeWhole(bytes)).frames.typeLabels;
    mapped.close();
    expect(Array.from(winning ?? [])).toEqual([
      [2, "O"],
      [1, "Fe1"],
    ]);
  });
});

// Regressions of the byte path against the string path (the old decoder's results are the expected values).
describe("createDecoder: the dump's bytes against the string path", () => {
  it("a blank line in a box's body is not a row: the origin is the next three lines' (the string path gives 2, 3, 4)", async () => {
    const text = [
      "ITEM: TIMESTEP",
      "0",
      "ITEM: NUMBER OF ATOMS",
      "1",
      "ITEM: BOX BOUNDS pp pp pp",
      "2 12",
      "",
      "3 13",
      "4 14",
      "ITEM: ATOMS id type x y z",
      "1 1 3 4 5",
      "",
    ].join("\n");
    const result = await decodeResult(text, "lammps-dump", "blank-box.dump");
    expect(result.failure).toBeNull();
    expect(Array.from(result.runs[0].frames.origin)).toEqual([2, 3, 4]);
  });

  it("an ATOMS header with no blank after its colon hides its id column (the string path reads the id)", async () => {
    const text = [
      "ITEM: TIMESTEP",
      "0",
      "ITEM: NUMBER OF ATOMS",
      "1",
      "ITEM: BOX BOUNDS pp pp pp",
      "0 10",
      "0 10",
      "0 10",
      "ITEM:ATOMS id element x y z",
      "名 Fe 1 2 3",
      "",
    ].join("\n");
    const result = await decodeResult(text, "lammps-dump", "colon-atoms.dump");
    expect(result.failure).toBeNull();
    expect(allWords(result.runs[0].frames.ids)).toEqual(["名"]);
  });

  it("a stray line the scanner leaves in no frame is not copied into a frame (the string path reads two frames)", async () => {
    const frame = (step: number) =>
      [
        "ITEM: TIMESTEP",
        `${step}`,
        "ITEM: NUMBER OF ATOMS",
        "1",
        "ITEM: BOX BOUNDS pp pp pp",
        "0 10",
        "0 10",
        "0 10",
        "ITEM: ATOMS id type x y z",
        `1 1 ${step} 1 1`,
        "",
      ].join("\n");
    const text = `${frame(0)}ITEM: ATOMS id junk\n${frame(1)}`;
    const bytes = new TextEncoder().encode(text);
    const refs = scanWhole(createScanner("stray.dump"), bytes);
    expect(refs).toHaveLength(2);
    expect(refs[1].start).toBeGreaterThan(refs[0].end);
    const result = await decodeResult(text, "lammps-dump", "stray.dump");
    expect(result.failure).toBeNull();
    expect(result.runs.map((run) => run.frames.count)).toEqual([2]);
  });

  it("an id that starts with a byte order mark is its own id, not a duplicate of the id without it", async () => {
    const text = [
      "ITEM: TIMESTEP",
      "0",
      "ITEM: NUMBER OF ATOMS",
      "2",
      "ITEM: BOX BOUNDS pp pp pp",
      "0 10",
      "0 10",
      "0 10",
      "ITEM: ATOMS id type x y z",
      "\uFEFF名 1 1 1 1",
      "名 1 2 2 2",
      "",
    ].join("\n");
    const result = await decodeResult(text, "lammps-dump", "bom-id.dump");
    expect(result.failure).toBeNull();
    expect(allWords(result.runs[0].frames.ids)).toEqual(["\uFEFF名", "名"]);
  });
});
