// The page's trajectory reader (web/src/read/structure/trajectory.ts, R15 to R18) on tiny synthetic files written inline. Each
// expected value is worked out by hand in the comment beside it. The reader is the reference read (support/trajectory-read.ts,
// the same scanner and batch reader the page runs, synchronously); a framing or read error is thrown with its message.
import { beforeAll, describe, expect, it } from "vitest";
import { initStructureReader } from "@/read/structure/fastatoms";
import { readTrajectoryPlain, readTrajectoryPrefix } from "../support/trajectory-read";
import {
  DUMP_BOX,
  DUMP_SHUFFLED,
  dumpFrame,
  EXTXYZ_CROSSING,
  extxyzCartesian,
  LATTICE_4A,
  LATTICE_5A,
} from "../support/trajectory-text";

const EXTXYZ_OPTIONS = { fileName: "traj.xyz" };
const DUMP_OPTIONS = { fileName: "traj.dump", configTypes: { "1": "Fe1", "2": "O1" } };
const DUMP_OPTIONS_THREE_TYPES = { fileName: "traj.dump", configTypes: { "1": "Fe1", "2": "O1", "3": "O2" } };
const UNITS_AND_TIME = (time: number) => `ITEM: UNITS\nmetal\nITEM: TIME\n${time}\n`;

type Options = { fileName: string; configTypes?: Record<string, string> };
type Trajectory = Awaited<ReturnType<typeof readTrajectoryPlain>>;

function readOk(text: string, options: Options): Promise<Trajectory> {
  return readTrajectoryPlain(text, options);
}

// The message of the error a read throws. A read that does not fail is itself a failure.
async function readError(text: string, options: Options): Promise<string> {
  try {
    await readTrajectoryPlain(text, options);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("the read did not fail");
}

function fractionalX(trajectory: Trajectory): number[] {
  return trajectory.frames.map((frame) => frame.fractional[0]);
}

function expectApprox(actual: ArrayLike<number>, expected: number[], absTol = 1e-6) {
  expect(actual.length).toBe(expected.length);
  for (let k = 0; k < expected.length; k++) expect(Math.abs(actual[k] - expected[k])).toBeLessThanOrEqual(absTol);
}

const CUBE_4 = [
  [4, 0, 0],
  [0, 4, 0],
  [0, 0, 4],
];
const CUBE_5 = [
  [5, 0, 0],
  [0, 5, 0],
  [0, 0, 5],
];

// Three frames of one Fe at x = 0.9 (raw), with the O atoms in the same places in each frame.
const DUMP_EXPECTED = [
  [0.9, 0.5, 0.5, 0.25, 0.25, 0.25, 0.75, 0.75, 0.75],
  [1.05, 0.5, 0.5, 0.25, 0.25, 0.25, 0.8, 0.75, 0.75],
  [1.1, 0.5, 0.5, 0.25, 0.25, 0.25, 0.85, 0.75, 0.75],
];

// Ids in an extended XYZ (id:I:1). Frame 2 lists its rows the other way round and moves Fe (id 1) from x = 0.4 to 0.8 (fraction
// 0.1 to 0.2 on the 4 Å cube); O (id 2) stays at 0.5. The atoms are in id order, so Fe is atom 1 in both frames.
const EXTXYZ_IDS_SWAPPED =
  `2\nLattice="${LATTICE_4A}" Properties=species:S:1:pos:R:3:id:I:1 pbc="T T T"\nFe 0.4 2.0 2.0 1\nO 2.0 2.0 2.0 2\n` +
  `2\nLattice="${LATTICE_4A}" Properties=species:S:1:pos:R:3:id:I:1 pbc="T T T"\nO 2.0 2.0 2.0 2\nFe 0.8 2.0 2.0 1\n`;

// An extended XYZ frame, the cell in quotes, with the atoms in Cartesian positions.
const xyzFrame = (lattice: string, pbc: string, rows: [string, number, number, number][]) =>
  extxyzCartesian(`"${lattice}"`, pbc, rows);

// The comment line declares seven columns (species, positions, forces), so a row with four fields is cut short even
// though it has species and positions.
const FORCES_HEADER = `Lattice="${LATTICE_4A}" Properties=species:S:1:pos:R:3:forces:R:3 pbc="T T T"\n`;
const FORCES_TWO_FRAMES =
  `2\n${FORCES_HEADER}Fe 1 2 2 0 0 0\nO 2 2 2 0 0 0\n` + `2\n${FORCES_HEADER}Fe 1.1 2 2 0 0 0\nO 2 2 2 0 0 0\n`;

// The batch reader's typed frames: an atom's element and style key come from its species column, whatever a `type` column holds.
const typedExtxyz = (species: string) =>
  `2\nLattice="${LATTICE_4A}" Properties=species:S:1:pos:R:3:id:I:1:type:I:1 pbc="T T T"\n` +
  `${species} 1.0 2.0 2.0 1 1\nO 2.0 2.0 2.0 2 2\n`;

// Audit 3 item 1: an indented ITEM: ATOMS line still names its element column.
function elementDump(indent: string, elements: [string, string], timestep: number): string {
  return (
    `ITEM: TIMESTEP\n${timestep}\nITEM: NUMBER OF ATOMS\n2\nITEM: BOX BOUNDS pp pp pp\n${DUMP_BOX}\n` +
    `${indent}ITEM: ATOMS id type xs ys zs element\n` +
    `1 1 0.25 0.5 0.5 ${elements[0]}\n2 2 0.75 0.5 0.5 ${elements[1]}\n`
  );
}

function quotedFrame(label: string, x: number): string {
  const props = '"species:S:1:Z:I:1:pos:R:3"';
  return `1\nLattice="${LATTICE_4A}" Properties=${props} pbc="T T T"\n${label} 26 ${x} 2.0 2.0\n`;
}

beforeAll(async () => {
  await initStructureReader();
});

describe("extended XYZ", () => {
  it("an atom crossing a face is unwrapped", async () => {
    const trajectory = await readOk(EXTXYZ_CROSSING, EXTXYZ_OPTIONS);
    expect(trajectory.note).toBeNull();
    expectApprox(fractionalX(trajectory), [0.95, 1.05, 1.1]);
    // Frame 0 is the structure as read (the first row is Fe at 0.95).
    expect(trajectory.structure.atoms.map((atom) => atom.element)).toEqual(["Fe", "O"]);
    expectApprox(trajectory.structure.atoms[0].fractional, [0.95, 0.5, 0.5]);
    for (const frame of trajectory.frames) {
      expect(frame.timestep).toBeNull();
      expect(frame.lattice).toEqual(CUBE_4);
      expectApprox(frame.fractional.slice(3), [0.5, 0.5, 0.5]);
    }
  });

  it("frame 1's fractional equals the structure for every atom", async () => {
    const trajectory = await readOk(DUMP_SHUFFLED, DUMP_OPTIONS);
    const fractional = trajectory.frames[0].fractional;
    trajectory.structure.atoms.forEach((atom, k) => {
      expectApprox(fractional.slice(3 * k, 3 * k + 3), [...atom.fractional]);
    });
  });

  it("CRLF line endings read the same", async () => {
    const trajectory = await readOk(EXTXYZ_CROSSING.replace(/\n/g, "\r\n"), EXTXYZ_OPTIONS);
    expectApprox(fractionalX(trajectory), [0.95, 1.05, 1.1]);
  });

  it("a non-periodic axis is as read", async () => {
    // z is not periodic: Fe's z goes 0.95 -> 0.05 and is kept as read (no unwrapping on that axis). x is periodic and
    // crosses the face as before: 0.95 -> 1.05.
    const text =
      xyzFrame(LATTICE_4A, "T T F", [["Fe", 3.8, 2.0, 3.8]]) + xyzFrame(LATTICE_4A, "T T F", [["Fe", 0.2, 2.0, 0.2]]);
    const trajectory = await readOk(text, EXTXYZ_OPTIONS);
    expectApprox(trajectory.frames[0].fractional, [0.95, 0.5, 0.95]);
    expectApprox(trajectory.frames[1].fractional, [1.05, 0.5, 0.05]);
  });

  it("a changing cell unwraps in fractions", async () => {
    // Frame 1: cell 4 Å, Fe at x = 3.8 Å, fractional 0.95. Frame 2: cell 5 Å, Fe at x = 0.5 Å, fractional 0.1. The step is
    // 0.1 - 0.95 = -0.85, whose minimum image is +0.15, so the unwrapped x is 1.10. Frame 2 keeps its cell.
    const text =
      xyzFrame(LATTICE_4A, "T T T", [["Fe", 3.8, 2.0, 2.0]]) + xyzFrame(LATTICE_5A, "T T T", [["Fe", 0.5, 2.5, 2.5]]);
    const trajectory = await readOk(text, EXTXYZ_OPTIONS);
    expectApprox(fractionalX(trajectory), [0.95, 1.1]);
    expect(trajectory.frames[1].lattice).toEqual(CUBE_5);
  });

  it("an element change names the frame and the atom", async () => {
    const text =
      xyzFrame(LATTICE_4A, "T T T", [
        ["Fe", 3.8, 2.0, 2.0],
        ["O", 2.0, 2.0, 2.0],
      ]) +
      xyzFrame(LATTICE_4A, "T T T", [
        ["Fe", 0.2, 2.0, 2.0],
        ["O", 2.0, 2.0, 2.0],
      ]) +
      xyzFrame(LATTICE_4A, "T T T", [
        ["Fe", 0.4, 2.0, 2.0],
        ["N", 2.0, 2.0, 2.0],
      ]);
    expect(await readError(text, EXTXYZ_OPTIONS)).toContain("frame 3: atom 1 changed its name from O to N");
  });

  it("an atom count change names the frame", async () => {
    const text =
      xyzFrame(LATTICE_4A, "T T T", [
        ["Fe", 3.8, 2.0, 2.0],
        ["O", 2.0, 2.0, 2.0],
      ]) +
      xyzFrame(LATTICE_4A, "T T T", [
        ["Fe", 0.2, 2.0, 2.0],
        ["O", 2.0, 2.0, 2.0],
        ["O", 1.0, 1.0, 1.0],
      ]);
    expect(await readError(text, EXTXYZ_OPTIONS)).toContain("frame 2: it has 3 atoms, not frame 1's 2");
  });

  it("a change of the file's periodic axes is not an error (R16: the axes are the run's one triple)", async () => {
    // Frame 2 says pbc "T T F", frame 1 "T T T": the read no longer compares them, and unwraps along frame 1's axes.
    const text =
      xyzFrame(LATTICE_4A, "T T T", [["Fe", 3.8, 2.0, 2.0]]) + xyzFrame(LATTICE_4A, "T T F", [["Fe", 0.2, 2.0, 2.0]]);
    expectApprox(fractionalX(await readOk(text, EXTXYZ_OPTIONS)), [0.95, 1.05]);
  });

  it("an unreadable species names the frame", async () => {
    const text =
      xyzFrame(LATTICE_4A, "T T T", [["Fe", 3.8, 2.0, 2.0]]) + xyzFrame(LATTICE_4A, "T T T", [["Qq", 0.2, 2.0, 2.0]]);
    const message = await readError(text, EXTXYZ_OPTIONS);
    expect(message).toContain("frame 2");
    expect(message).toContain("Qq");
  });

  it("a cut last frame is dropped with a note", async () => {
    // The last frame declares 2 atoms and has one row: it is cut short, so the two complete frames are kept.
    const two =
      xyzFrame(LATTICE_4A, "T T T", [
        ["Fe", 3.8, 2.0, 2.0],
        ["O", 2.0, 2.0, 2.0],
      ]) +
      xyzFrame(LATTICE_4A, "T T T", [
        ["Fe", 0.2, 2.0, 2.0],
        ["O", 2.0, 2.0, 2.0],
      ]);
    const cut = `2\nLattice="${LATTICE_4A}" Properties=species:S:1:pos:R:3 pbc="T T T"\nFe 0.4 2.0 2.0\n`;
    const trajectory = await readOk(two + cut, EXTXYZ_OPTIONS);
    expect(trajectory.frames).toHaveLength(2);
    expect(trajectory.note).not.toBeNull();
    expect(trajectory.note).toContain("cut short");
    expect(trajectory.note).toContain("2 frames kept");
  });

  it("a bare count where a row belongs ends the frame as cut", async () => {
    // Frame 2 declares 4 atoms and has one row: frame 3's count line (1) comes where a row belongs. Frame 2 is cut in the
    // middle of the file, so the read names it (R15), and frame 3 is not swallowed into frame 2.
    const one = xyzFrame(LATTICE_4A, "T T T", [["Fe", 3.8, 2.0, 2.0]]);
    const cut = `4\nLattice="${LATTICE_4A}" Properties=species:S:1:pos:R:3 pbc="T T T"\nFe 0.4 2.0 2.0\n`;
    expect(await readError(one + cut + one, EXTXYZ_OPTIONS)).toContain(
      "frame 2 is cut short, but only the last frame may be",
    );
  });

  it("ids in swapped rows keep each atom's motion", async () => {
    const trajectory = await readOk(EXTXYZ_IDS_SWAPPED, EXTXYZ_OPTIONS);
    expect(trajectory.structure.atoms.map((atom) => atom.element)).toEqual(["Fe", "O"]);
    const want = [
      [0.1, 0.5, 0.5, 0.5, 0.5, 0.5],
      [0.2, 0.5, 0.5, 0.5, 0.5, 0.5],
    ];
    for (const [k, frame] of trajectory.frames.entries()) expectApprox(frame.fractional, want[k]);
  });

  it("the last frame cut after its positions is dropped with a note", async () => {
    const trajectory = await readOk(`${FORCES_TWO_FRAMES}2\n${FORCES_HEADER}Fe 1.2 2 2 0 0 0\nO 2 2 2`, EXTXYZ_OPTIONS);
    expect(trajectory.frames).toHaveLength(2);
    expect(trajectory.note).not.toBeNull();
    expect(trajectory.note).toContain("cut short");
    expect(trajectory.note).toContain("2 frames kept");
  });

  it("a last row short with a line break is dropped with a note", async () => {
    const trajectory = await readOk(
      `${FORCES_TWO_FRAMES}2\n${FORCES_HEADER}Fe 1.2 2 2 0 0 0\nO 2 2 2 0\n`,
      EXTXYZ_OPTIONS,
    );
    expect(trajectory.frames).toHaveLength(2);
    expect(trajectory.note).toContain("2 frames kept");
  });

  it("a short middle row of the last frame is a parser error naming it", async () => {
    // A short row before a frame's last row is not a cut frame (only the frame's end can be cut, R15): the frame is whole,
    // and the parser refuses its short row, naming the frame. The last frame is not dropped silently.
    const text = `${FORCES_TWO_FRAMES}2\n${FORCES_HEADER}Fe 1.2 2 2\nO 2 2 2 0 0 0\n`;
    expect(await readError(text, EXTXYZ_OPTIONS)).toContain("frame 3");
  });

  it("a quoted Properties species change between frames is refused, naming frame two", async () => {
    // Audit 2 item 4: quoted Properties hide the species column, so a change of label between frames (Fe_one to Fe_two, both
    // Z 26) was read as Fe to Fe and accepted. Frame 2 must be refused (R16).
    const text = quotedFrame("Fe_one", 1.0) + quotedFrame("Fe_two", 1.1);
    expect(await readError(text, EXTXYZ_OPTIONS)).toContain("frame 2: atom 0 changed its name from Fe_one to Fe_two");
  });

  it("a batch frame with a changed species and the same type column is refused", async () => {
    // An extended XYZ atom's element and style key come from its species column, whatever a `type` column holds. Frame 2
    // changes atom 1 from Fe to O with the same id and the same type; the exact read refuses it, so the batch must too.
    const text = typedExtxyz("Fe") + typedExtxyz("O") + typedExtxyz("Fe");
    expect(await readError(text, EXTXYZ_OPTIONS)).toContain("frame 2: atom 0 (id 1) changed its name from Fe to O");
  });

  it("ids above 2^31 keep their order and positions", async () => {
    // Ids are kept exactly: 1 and 4294967297 are different atoms. Frame 2 lists them the other way round, so the atom sorted
    // first in frame 2 is id 1 (it moves 0.95 -> 1.05 across the face), not the one that comes first in the file.
    const header = `Lattice="${LATTICE_4A}" Properties=species:S:1:pos:R:3:id:I:1 pbc="T T T"\n`;
    const frameOne = `2\n${header}Fe 3.8 2.0 2.0 1\nFe 2.0 2.0 2.0 4294967297\n`;
    const frameTwo = `2\n${header}Fe 2.0 2.0 2.0 4294967297\nFe 0.2 2.0 2.0 1\n`;
    const trajectory = await readOk(frameOne + frameTwo, EXTXYZ_OPTIONS);
    expectApprox(fractionalX(trajectory), [0.95, 1.05]);
    expectApprox([trajectory.frames[1].fractional[3]], [0.5]);
  });

  it("a timestep with no number is an error even in a cut last frame", async () => {
    const first = dumpFrame(0, [[1, 1, 0.9, 0.5, 0.5]]);
    const bad = `ITEM: TIMESTEP\nabc\nITEM: NUMBER OF ATOMS\n2\nITEM: BOX BOUNDS pp pp pp\n${DUMP_BOX}\nITEM: ATOMS id type xs ys zs\n1 1 0.1 0.5 0.5\n`;
    expect(await readError(first + bad, DUMP_OPTIONS)).toContain("frame 2 has an ITEM: TIMESTEP block with no number");
  });

  it("a timestep line the file ends on is a cut frame, not an error", async () => {
    const first = dumpFrame(0, [[1, 1, 0.9, 0.5, 0.5]]);
    const trajectory = await readOk(`${first}ITEM: TIMESTEP\n`, DUMP_OPTIONS);
    expect(trajectory.frames).toHaveLength(1);
    expect(trajectory.note).not.toBeNull();
  });

  it("an extended XYZ with no lattice is read in frame one's made-up box", async () => {
    // Frame 1's atoms span x 0 to 1 and y, z 0: the box is 5 x 4 x 4 Å from (-2, -2, -2), periodic on no axis. Frame 2 moves
    // the first atom by 3 Å in x, and has no cell either: it is read in the same box, with nothing unwrapped.
    const text = "2\ncomment\nFe 0 0 0\nO 1 0 0\n2\ncomment\nFe 3 0 0\nO 1 0 0\n";
    const trajectory = await readOk(text, { fileName: "free.xyz" });
    expect(trajectory.structure.pbc).toEqual([false, false, false]);
    expect(trajectory.structure.lattice).toEqual([
      [5, 0, 0],
      [0, 4, 0],
      [0, 0, 4],
    ]);
    expectApprox(fractionalX(trajectory), [0.4, 1.0]);
    for (const frame of trajectory.frames) {
      expect(frame.lattice).toEqual([
        [5, 0, 0],
        [0, 4, 0],
        [0, 0, 4],
      ]);
    }
  });

  it("species that stay while the Z column changes are the same atoms", async () => {
    // R11: the species column is the element, and Z is not used with it. Frame 2 changes Z from 1 to 26 under Fe.
    const header = `Lattice="${LATTICE_4A}" Properties=species:S:1:pos:R:3:Z:I:1 pbc="T T T"`;
    const text = `1\n${header}\nFe 1.0 2.0 2.0 1\n1\n${header}\nFe 1.1 2.0 2.0 26\n`;
    const trajectory = await readOk(text, EXTXYZ_OPTIONS);
    expectApprox(
      trajectory.frames.map((frame) => frame.fractional[0]),
      [0.25, 0.275],
    );
  });
});

describe("LAMMPS dump", () => {
  it("shuffled ids keep each atom and unwrap", async () => {
    const trajectory = await readOk(DUMP_SHUFFLED, DUMP_OPTIONS);
    expect(trajectory.note).toBeNull();
    expect(trajectory.frames.map((frame) => frame.timestep)).toEqual([100, 200, 300]);
    expect(trajectory.structure.atoms.map((atom) => atom.element)).toEqual(["Fe", "O", "O"]);
    expect(trajectory.structure.atoms.map((atom) => atom.styleKey)).toEqual(["Fe1", "O1", "O1"]);
    for (const [k, frame] of trajectory.frames.entries()) expectApprox(frame.fractional, DUMP_EXPECTED[k]);
  });

  it("ids that change between frames are an error naming the frame", async () => {
    // Frame 1 has ids 1 and 2, frame 2 has ids 2 and 3: the same two O atoms by element and key, but not the same atoms.
    const text =
      dumpFrame(100, [
        [1, 2, 0.25, 0.25, 0.25],
        [2, 2, 0.75, 0.75, 0.75],
      ]) +
      dumpFrame(200, [
        [2, 2, 0.75, 0.75, 0.75],
        [3, 2, 0.5, 0.5, 0.5],
      ]);
    expect(await readError(text, DUMP_OPTIONS)).toContain("frame 2: frame 1's ids do not include 3");
  });

  it("units and time blocks belong to their frame", async () => {
    // dump_modify units yes time yes: the ITEM: UNITS and ITEM: TIME blocks come before each TIMESTEP block.
    const text = DUMP_SHUFFLED.split("ITEM: TIMESTEP\n")
      .slice(1)
      .map((frame, k) => `${UNITS_AND_TIME(k)}ITEM: TIMESTEP\n${frame}`)
      .join("");
    const trajectory = await readOk(text, DUMP_OPTIONS);
    expect(trajectory.frames.map((frame) => frame.timestep)).toEqual([100, 200, 300]);
    for (const [k, frame] of trajectory.frames.entries()) expectApprox(frame.fractional, DUMP_EXPECTED[k]);
  });

  it("CRLF line endings read the same", async () => {
    const trajectory = await readOk(DUMP_SHUFFLED.replace(/\n/g, "\r\n"), DUMP_OPTIONS);
    expect(trajectory.frames.map((frame) => frame.timestep)).toEqual([100, 200, 300]);
    for (const [k, frame] of trajectory.frames.entries()) expectApprox(frame.fractional, DUMP_EXPECTED[k]);
  });

  it("a cut last frame is dropped with a note", async () => {
    // The third frame has its header and one of its three rows: it is dropped, so two frames are kept.
    const cut =
      `ITEM: TIMESTEP\n300\nITEM: NUMBER OF ATOMS\n3\nITEM: BOX BOUNDS pp pp pp\n${DUMP_BOX}\n` +
      "ITEM: ATOMS id type xs ys zs\n1 1 0.1 0.5 0.5\n";
    const trajectory = await readOk(
      DUMP_SHUFFLED.slice(0, DUMP_SHUFFLED.indexOf("ITEM: TIMESTEP\n300")) + cut,
      DUMP_OPTIONS,
    );
    expect(trajectory.frames.map((frame) => frame.timestep)).toEqual([100, 200]);
    expect(trajectory.note).not.toBeNull();
    expect(trajectory.note).toContain("2 frames kept");
  });

  it("one kept frame is singular in the note", async () => {
    const cut =
      `ITEM: TIMESTEP\n200\nITEM: NUMBER OF ATOMS\n3\nITEM: BOX BOUNDS pp pp pp\n${DUMP_BOX}\n` +
      "ITEM: ATOMS id type xs ys zs\n1 1 0.1 0.5 0.5\n";
    const trajectory = await readOk(
      dumpFrame(100, [
        [1, 1, 0.9, 0.5, 0.5],
        [2, 2, 0.25, 0.25, 0.25],
        [3, 2, 0.75, 0.75, 0.75],
      ]) + cut,
      DUMP_OPTIONS,
    );
    expect(trajectory.frames).toHaveLength(1);
    expect(trajectory.note).not.toBeNull();
    expect(trajectory.note).toContain("1 frame kept");
  });

  it("a cut frame in the middle is an error", async () => {
    const cut =
      `ITEM: TIMESTEP\n200\nITEM: NUMBER OF ATOMS\n3\nITEM: BOX BOUNDS pp pp pp\n${DUMP_BOX}\n` +
      "ITEM: ATOMS id type xs ys zs\n1 1 0.1 0.5 0.5\n";
    let text =
      dumpFrame(100, [
        [1, 1, 0.9, 0.5, 0.5],
        [2, 2, 0.25, 0.25, 0.25],
        [3, 2, 0.75, 0.75, 0.75],
      ]) + cut;
    text += dumpFrame(300, [
      [1, 1, 0.1, 0.5, 0.5],
      [2, 2, 0.25, 0.25, 0.25],
      [3, 2, 0.85, 0.75, 0.75],
    ]);
    expect(await readError(text, DUMP_OPTIONS)).toContain("frame 2 is cut short, but only the last frame may be");
  });

  it("no complete frame is an error", async () => {
    const cut =
      `ITEM: TIMESTEP\n100\nITEM: NUMBER OF ATOMS\n3\nITEM: BOX BOUNDS pp pp pp\n${DUMP_BOX}\n` +
      "ITEM: ATOMS id type xs ys zs\n1 1 0.1 0.5 0.5\n";
    expect(await readError(cut, DUMP_OPTIONS)).toContain("no complete frame");
  });

  it("a single-frame file is a trajectory of one", async () => {
    const text = dumpFrame(100, [
      [1, 1, 0.9, 0.5, 0.5],
      [2, 2, 0.25, 0.25, 0.25],
      [3, 2, 0.75, 0.75, 0.75],
    ]);
    const trajectory = await readOk(text, DUMP_OPTIONS);
    expect(trajectory.note).toBeNull();
    expect(trajectory.frames.map((frame) => frame.timestep)).toEqual([100]);
    expectApprox(trajectory.frames[0].fractional, DUMP_EXPECTED[0]);
  });

  it("a bad timestep names the frame", async () => {
    const text = DUMP_SHUFFLED.replace("ITEM: TIMESTEP\n200", "ITEM: TIMESTEP\nabc");
    const message = await readError(text, DUMP_OPTIONS);
    expect(message).toContain("frame 2");
    expect(message).toContain("TIMESTEP");
  });

  it("a style key change names the frame and the atom", async () => {
    // Frame 2's second atom (id 2) takes type 3, labeled O2 by the map: the same element, a different style key.
    const text =
      dumpFrame(100, [
        [1, 1, 0.9, 0.5, 0.5],
        [2, 2, 0.25, 0.25, 0.25],
        [3, 2, 0.75, 0.75, 0.75],
      ]) +
      dumpFrame(200, [
        [1, 1, 0.05, 0.5, 0.5],
        [2, 3, 0.25, 0.25, 0.25],
        [3, 2, 0.8, 0.75, 0.75],
      ]);
    expect(await readError(text, DUMP_OPTIONS_THREE_TYPES)).toContain(
      "frame 2: atom 1 (id 2) changed its type from 2 to 3",
    );
  });

  it("a type the map does not name is a changed atom, naming the frame", async () => {
    // Frame 2's third atom is type 3, which DUMP_OPTIONS does not name: its name is the type number, not frame 1's O.
    const text = DUMP_SHUFFLED.replace("3 2 0.8 0.75 0.75", "3 3 0.8 0.75 0.75");
    const message = await readError(text, DUMP_OPTIONS);
    expect(message).toContain("frame 2: atom 2 (id 3) changed its name from O to 3");
  });

  it("a batch frame that adds an element column is refused", async () => {
    // A LAMMPS dump with no type map: frame 2 adds an element column that names other elements for the same types. The
    // element decides the atom's identity, so the frame is refused, as the exact read refuses it.
    const frameTwo =
      `ITEM: TIMESTEP\n200\nITEM: NUMBER OF ATOMS\n2\nITEM: BOX BOUNDS pp pp pp\n${DUMP_BOX}\n` +
      "ITEM: ATOMS id type xs ys zs element\n1 1 0.05 0.5 0.5 Ni\n2 2 0.25 0.25 0.25 Co\n";
    const text =
      dumpFrame(100, [
        [1, 1, 0.9, 0.5, 0.5],
        [2, 2, 0.25, 0.25, 0.25],
      ]) +
      frameTwo +
      dumpFrame(300, [
        [1, 1, 0.1, 0.5, 0.5],
        [2, 2, 0.25, 0.25, 0.25],
      ]);
    expect(await readError(text, { fileName: "traj.dump" })).toContain(
      "frame 2: atom 0 (id 1) changed its name from 1 to Ni",
    );
  });

  it("a batch element change with the same type is refused (indented or not)", async () => {
    // Audit 3 item 1: an indented ITEM: ATOMS line still names its element column, so a frame that changes an atom's element
    // with the same id and type is refused, indented or not.
    for (const indent of ["", "  "]) {
      const text =
        elementDump(indent, ["Fe", "O"], 100) +
        elementDump(indent, ["O", "O"], 200) +
        elementDump(indent, ["Fe", "O"], 300);
      expect(await readError(text, { fileName: "traj.dump" })).toContain(
        "frame 2: atom 0 (id 1) changed its name from Fe to O",
      );
    }
  });

  it("a type change is an error even when the map gives both types one label (R16)", async () => {
    // The atom changes from type 1 to type 2 and the config maps both to Fe: the name is the same, the type is not, and the
    // frames before the failing one are kept (R-b).
    const text = dumpFrame(100, [[1, 1, 0.25, 0.5, 0.5]]) + dumpFrame(200, [[1, 2, 0.3, 0.5, 0.5]]);
    const read = await readTrajectoryPrefix(text, { fileName: "traj.dump", configTypes: { "1": "Fe", "2": "Fe" } });
    expect(read.failure).toBe("traj.dump: frame 2: atom 0 (id 1) changed its type from 1 to 2");
    expectApprox(
      read.frames.map((frame) => frame.fractional[0]),
      [0.25],
    );
  });

  it("a type change under an element column that stays is an error naming the type (R16)", async () => {
    const text = elementDump("", ["Fe", "O"], 100) + elementDump("", ["Fe", "O"], 200).replace("2 2 0.75", "2 3 0.75");
    expect(await readError(text, { fileName: "traj.dump" })).toContain(
      "frame 2: atom 1 (id 2) changed its type from 2 to 3",
    );
  });

  it("types mapped to other elements name the frame and the atom", async () => {
    const text = dumpFrame(100, [[1, 1, 0.25, 0.5, 0.5]]) + dumpFrame(200, [[1, 2, 0.3, 0.5, 0.5]]);
    expect(await readError(text, { fileName: "traj.dump", configTypes: { "1": "Fe", "2": "O" } })).toContain(
      "frame 2: atom 0 (id 1) changed its name from Fe to O",
    );
  });
});
