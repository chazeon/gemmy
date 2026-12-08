// The page's VASP XDATCAR trajectory (the XDATCAR framer, splitter and stream, R19 to R23) on synthetic files. The fixtures
// are the reader-contract folders named R19 to R22 (their XDATCAR files). The texts built here are the variants the
// fixtures do not hold: CRLF, a byte order mark, chunks, the batch path, and the errors. Each expected value is worked
// out by hand beside it.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { initStructureReader } from "@/read/structure/fastatoms";
import { settle } from "../support/fake-time";
import { poolReadOfText } from "../support/pool-harness";
import { readStructure } from "../support/read";
import { readTrajectoryPlain } from "../support/trajectory-read";

const CASES = resolve(dirname(fileURLToPath(import.meta.url)), "../../..", "tests", "fixtures", "reader-contract");
const OPTIONS = { fileName: "XDATCAR" };
// The cell of the synthetic files: 4 Å cubes, and Fe at x = 0.9 in frame 1.
const HEADER = "Fe O\n1.0\n  4.0 0.0 0.0\n  0.0 4.0 0.0\n  0.0 0.0 4.0\nFe O\n1 1\n";
const FRAME_1 = "Direct configuration=     1\n0.9 0.5 0.5\n0.5 0.5 0.5\n";
const _FRAME_2 = "Direct configuration=     2\n0.05 0.5 0.5\n0.5 0.5 0.5\n";
const FRAME_3 = "Direct configuration=     3\n0.1 0.5 0.5\n0.5 0.5 0.5\n";

// A read's value, or the read's error message (the reader's own message, as the page shows it).
function readOk(text: string, options: { fileName: string }) {
  return readTrajectoryPlain(text, options as never);
}

async function readError(text: string, options: { fileName: string }): Promise<string> {
  try {
    await readTrajectoryPlain(text, options as never);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("the read gave no error");
}

// The x fractional coordinate of each frame's Fe atom.
function xOf(trajectory: { frames: { fractional: number[] }[] }): number[] {
  return trajectory.frames.map((frame) => frame.fractional[0]);
}

function fixture(name: string): string {
  return readFileSync(join(CASES, name, "XDATCAR"), "utf8");
}

function crlf(text: string): string {
  return text.replaceAll("\n", "\r\n");
}

// Each value within abs of its expectation, as pytest.approx(abs=...) checks a list.
function expectClose(actual: number[], expected: number[], abs = 1e-6): void {
  expect(actual.length).toBe(expected.length);
  for (const [k, value] of actual.entries()) {
    expect(Math.abs(value - expected[k]), `value ${k}`).toBeLessThanOrEqual(abs);
  }
}

beforeAll(async () => {
  await initStructureReader();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the XDATCAR reader", () => {
  it("unwraps a fixed-cell crossing as the fixture says", async () => {
    // Fe's raw x is 0.90, 0.05, 0.10 (the file wraps it). Unwrapped: 0.90, 0.90 + minimum_image(-0.85) = 1.05, then
    // 1.05 + minimum_image(0.05) = 1.10 (R17). Frame 1 is as read.
    const trajectory = await readOk(fixture("R19-xdatcar-fixed-cell"), OPTIONS);
    expect(trajectory.note).toBeNull();
    expectClose(xOf(trajectory), [0.9, 1.05, 1.1]);
    expectClose(Array.from(trajectory.structure.atoms[0].fractional), [0.9, 0.5, 0.5]);
    expect(trajectory.structure.atoms.map((atom) => atom.styleKey)).toEqual(["Fe", "O"]);
  });

  it("gives no frame a timestep, and each keeps its cell", async () => {
    // The configuration number is a label, not a time (R23): every frame's timestep is null.
    const trajectory = await readOk(fixture("R19-xdatcar-variable-cell"), OPTIONS);
    expect(trajectory.frames.map((frame) => frame.timestep)).toEqual([null, null, null]);
    expect(trajectory.frames.map((frame) => frame.lattice[0][0])).toEqual([4.0, 4.2, 4.4]);
  });

  it("unwraps in fractions across a variable cell", async () => {
    // The cells are 4.0, 4.2 and 4.4 Å and the raw fractions 0.90, 0.05, 0.10: the steps are taken in fractions, so the
    // unwrapped x is 0.90, 1.05, 1.10, whatever the cell (R17).
    expectClose(xOf(await readOk(fixture("R19-xdatcar-variable-cell"), OPTIONS)), [0.9, 1.05, 1.1]);
  });

  it("converts Cartesian rows with the frame cell", async () => {
    // Cartesian x of 3.6, 0.2 and 0.4 Å in a 4 Å cell: fractions 0.90, 0.05, 0.10, unwrapped as above.
    expectClose(xOf(await readOk(fixture("R20-xdatcar-cartesian"), OPTIONS)), [0.9, 1.05, 1.1]);
  });

  it("drops a cut last frame, with a note", async () => {
    // Frame 3 has one of its two rows: it is dropped (R22), and the note says two frames were kept.
    const trajectory = await readOk(fixture("R22-xdatcar-cut-last-frame"), OPTIONS);
    expect(trajectory.frames.length).toBe(2);
    expect(trajectory.note).not.toBeNull();
    expect(trajectory.note).toContain("cut short");
    expect(trajectory.note).toContain("2 frames kept");
    expectClose(xOf(trajectory), [0.9, 1.05]);
  });

  it("keys the atoms of a VASP 4 comment's species as a POSCAR does", async () => {
    // The fixture's comment is `Fe_pv O`: its atoms are keyed by the labels (R21), and frame 2's Fe moves 0.0 -> 0.1.
    const trajectory = await readOk(fixture("R21-xdatcar-vasp4-comment"), OPTIONS);
    expect(trajectory.structure.atoms.map((atom) => atom.styleKey)).toEqual(["Fe_pv", "O"]);
    expectClose(xOf(trajectory), [0.0, 0.1]);
  });

  it("reads CRLF and a byte order mark the same", async () => {
    const text = `﻿${crlf(fixture("R19-xdatcar-fixed-cell"))}`;
    expectClose(xOf(await readOk(text, OPTIONS)), [0.9, 1.05, 1.1]);
  });

  it("reads more than sixty-four frames in batches and splits them right", async () => {
    // 70 frames: the batch holds 64 (BATCH_FRAMES), then 6. Each frame's unwrapped x is 0.5 + 0.02 k.
    const frames = 70;
    let body = "";
    for (let k = 0; k < frames; k++) {
      const x = Math.round(((0.5 + 0.02 * k) % 1.0) * 1e6) / 1e6;
      body += `Direct configuration=${String(k + 1).padStart(6)}\n${x} 0.5 0.5\n0.5 0.5 0.5\n`;
    }
    const trajectory = await readOk(HEADER + body, OPTIONS);
    expect(trajectory.frames.length).toBe(70);
    expectClose(
      xOf(trajectory),
      Array.from({ length: frames }, (_, k) => 0.5 + 0.02 * k),
      1e-4,
    );
  });

  it("names a cut frame that comes before another", async () => {
    // Frame 2 has one row of its two, and frame 3's configuration line comes where a row belongs (R22).
    const text = `${HEADER + FRAME_1}Direct configuration=     2\n0.05 0.5 0.5\n${FRAME_3}`;
    expect(await readError(text, OPTIONS)).toContain("frame 2 is cut short, but only the last frame may be");
  });

  it("names a variable-cell frame with a different atom count", async () => {
    // Frame 2's header counts 2 Fe and 1 O: three atoms, against two in frame 1 (R16).
    const later =
      "Fe O\n1.0\n  4.0 0.0 0.0\n  0.0 4.0 0.0\n  0.0 0.0 4.0\nFe O\n2 1\n" + "Direct configuration=     2\n";
    const text = `${HEADER + FRAME_1 + later}0.1 0.5 0.5\n0.2 0.5 0.5\n0.5 0.5 0.5\n`;
    expect(await readError(text, OPTIONS)).toContain("frame 2: it has 3 atoms, not frame 1's 2");
  });

  it("has no complete frame when its only frame is cut", async () => {
    // Its configuration line is there, so the file is an XDATCAR, and its one frame has one of its two rows.
    const text = `${HEADER}Direct configuration=     1\n0.9 0.5 0.5\n`;
    expect(await readError(text, OPTIONS)).toContain("no complete frame");
  });

  it("keeps the two complete variable-cell frames before a partial header", async () => {
    // Each variable-cell frame is its 7-line header, its configuration line and two rows: 10 lines.
    const lines = fixture("R19-xdatcar-variable-cell").match(/[^\n]*\n|[^\n]+$/g)!;
    const text = `${lines.slice(0, 20).join("")}run\n1\n10 0 0\n`;
    const trajectory = await readOk(text, OPTIONS);
    expect(trajectory.frames.length).toBe(2);
    expect(trajectory.note).not.toBeNull();
    expect(trajectory.note).toContain("cut short");
    expect(trajectory.note).toContain("2 frames kept");
  });

  it("refuses a batch whose later frame names another element, at that frame", async () => {
    const text = vasp4Frame("Fe", 0.9) + vasp4Frame("Fe", 0.05) + vasp4Frame("O", 0.1) + vasp4Frame("Fe", 0.2);
    expect(await readError(text, OPTIONS)).toContain("frame 3: atom 0 changed its name from Fe to O");
  });

  it("refuses a batch whose later frame has another label of the same element", async () => {
    const text = vasp4Frame("Fe_a", 0.05) + vasp4Frame("Fe_b", 0.1) + vasp4Frame("Fe_b", 0.2);
    expect(await readError(text, OPTIONS)).toContain("frame 2: atom 0 changed its name from Fe_a to Fe_b");
  });

  it("reads a single frame with a blank title as its trajectory frame does", async () => {
    // A one-frame file reads as a structure through the same frame text a trajectory gives: its blank title is a line of
    // the header, so the header is 7 lines (VASP 5) and the cell is the 4 Å cube of the header.
    const text = `\n1.0\n  4.0 0.0 0.0\n  0.0 4.0 0.0\n  0.0 0.0 4.0\nFe O\n1 1\n${FRAME_1}`;
    const { structure } = await readStructure(text, OPTIONS);
    expect(structure.atoms.map((atom) => atom.element)).toEqual(["Fe", "O"]);
    expectClose(Array.from(structure.atoms[0].fractional), [0.9, 0.5, 0.5]);
  });

  it("names no species in the error for a VASP 4 blank title", async () => {
    // A VASP 4 file's title is its species, so a blank one has none: the error says that, and names no placeholder.
    const text = `\n1.0\n  4.0 0.0 0.0\n  0.0 4.0 0.0\n  0.0 0.0 4.0\n1 1\n${FRAME_1}`;
    const error = await readError(text, OPTIONS);
    expect(error).toContain("the VASP 4 comment line is blank, so it names no species");
    expect(error).not.toContain("untitled");
  });
});

// One VASP 4 frame of a one-atom Fe or O at x, in the variable-cell form (the header repeated, no atom counts line).
function vasp4Frame(comment: string, x: number): string {
  return (
    `${comment}\n1.0\n  4.0 0.0 0.0\n  0.0 4.0 0.0\n  0.0 0.0 4.0\n` +
    `${comment}\n1\nDirect configuration=     1\n${x} 0.5 0.5\n`
  );
}

describe("the XDATCAR pool", () => {
  // Each such frame is about 94 bytes, so a 200-byte batch holds frames 2 and 3 together (frame 1 is read first, alone),
  // and a 100000-byte batch holds all three. The pool refuses at frame 3 at each size, and the scrambled reply order does
  // not change it.
  for (const batchBytes of [200, 100000]) {
    for (const scrambled of [false, true]) {
      it(`refuses the same batch at the same frame (batch ${batchBytes}, scrambled ${scrambled})`, async () => {
        const text = vasp4Frame("Fe", 0.9) + vasp4Frame("Fe", 0.05) + vasp4Frame("O", 0.1) + vasp4Frame("Fe", 0.2);
        await expect(settle(poolReadOfText(text, OPTIONS, batchBytes, scrambled))).rejects.toThrow(
          "frame 3: atom 0 changed its name from Fe to O",
        );
      });
    }
  }
});
