// The head of a trajectory file and its frame starts (web/src/read/structure/frame-head.ts), and the page's read of a dropped
// file: the kind of a head, growing the head for a large first frame, the cap's note, and
// gzip. Moved from tests/test_ts_frame_heads.py; the texts are built inline (tests/trajectory_text.py has the same ones
// for the Python tests).
import { gzipSync } from "node:zlib";
import { beforeAll, describe, expect, it } from "vitest";
import { type ByteSource } from "@/core/bytes/source";
import { openSource } from "@/read/gzip/source";
import { initStructureReader } from "@/read/structure/fastatoms";
import { fastatomsReaders } from "@/read/structure/fastatoms-readers";
import { headText } from "@/read/structure/format-guess";
import { type HeadResult, readHead } from "@/read/structure/head";
import { firstFrameBytes } from "../support/first-frame";
import { readTrajectoryPlain } from "../support/trajectory-read";

beforeAll(async () => {
  await initStructureReader();
});

const LATTICE_4A = '"4 0 0 0 4 0 0 0 4"';
const EXTXYZ_OPTIONS = { fileName: "traj.xyz" };
const encoder = new TextEncoder();
const decoder = new TextDecoder();

// Python's repr of a number as the texts were written: a whole number keeps its ".0".
const num = (x: number): string => (Number.isInteger(x) ? x.toFixed(1) : String(x));

// One extended XYZ frame; the positions are Cartesian (Å).
function extxyzCartesian(lattice: string, pbc: string, rows: [string, number, number, number][]): string {
  const body = rows.map(([element, x, y, z]) => `${element} ${num(x)} ${num(y)} ${num(z)}`).join("\n");
  return `${rows.length}\nLattice=${lattice} Properties=species:S:1:pos:R:3 pbc="${pbc}"\n${body}\n`;
}

// One LAMMPS dump frame with scaled columns; each row is [id, type, xs, ys, zs].
function dumpFrame(timestep: number, rows: [number, number, number, number, number][]): string {
  const atoms = rows.map(([id, type, xs, ys, zs]) => `${id} ${type} ${num(xs)} ${num(ys)} ${num(zs)}`).join("\n");
  return (
    `ITEM: TIMESTEP\n${timestep}\nITEM: NUMBER OF ATOMS\n${rows.length}\n` +
    `ITEM: BOX BOUNDS pp pp pp\n0.0 4.0\n0.0 4.0\n0.0 4.0\nITEM: ATOMS id type xs ys zs\n${atoms}\n`
  );
}

// Two frames of extended XYZ, Fe crossing the x = 1 face: the head's first frame is the first one.
const EXTXYZ_CROSSING = [
  extxyzCartesian(LATTICE_4A, "T T T", [
    ["Fe", 3.8, 2.0, 2.0],
    ["O", 2.0, 2.0, 2.0],
  ]),
  extxyzCartesian(LATTICE_4A, "T T T", [
    ["Fe", 0.2, 2.0, 2.0],
    ["O", 2.0, 2.0, 2.0],
  ]),
  extxyzCartesian(LATTICE_4A, "T T T", [
    ["Fe", 0.4, 2.0, 2.0],
    ["O", 2.0, 2.0, 2.0],
  ]),
].join("");

const POSCAR_TEXT =
  "stishovite\n1.0\n4.0 0.0 0.0\n0.0 4.0 0.0\n0.0 0.0 4.0\nFe O\n1 1\nDirect\n0.5 0.5 0.5\n0.1 0.1 0.1\n";

// The page's read of a dropped file (read/structure/head.ts readHead), with optional limits. A head is a structure or a trajectory
// here: the files are formats the names give, so no prompt is asked.
async function bytesOf(bytes: Uint8Array, name: string, head?: number, cap?: number): Promise<HeadResult> {
  const read = await readHead(await openSource(new File([bytes], name)), name, { format: null }, fastatomsReaders, {
    ...(head === undefined ? {} : { head }),
    ...(cap === undefined ? {} : { cap }),
  });
  if (read.kind === "format" || read.kind === "types") throw new Error(`${name}: the read asks for a prompt`);
  return read;
}

describe("the head of a file (tab/trajectory-load.ts decides from it)", () => {
  // The frame starts of a head are the frames the splitters find in it: a count line (extended XYZ) or an
  // ITEM: TIMESTEP block (dump). A head is cut anywhere, so its last piece counts only once its line break is in it.
  // A cut frame that starts in the head is still a start (the head's last frame), and a first frame cut short with a
  // later frame after it is an error.

  it("the first frame of a head is frame one's bytes", () => {
    // The bytes the head reads for one frame: its span.
    const first = extxyzCartesian(LATTICE_4A, "T T T", [
      ["Fe", 3.8, 2.0, 2.0],
      ["O", 2.0, 2.0, 2.0],
    ]);
    expect(decoder.decode(firstFrameBytes(EXTXYZ_CROSSING, "traj.xyz"))).toBe(first);
  });

  it("the first frame of a dump head keeps its header blocks", () => {
    const text = dumpFrame(0, [[1, 1, 0.5, 0.5, 0.5]]);
    expect(decoder.decode(firstFrameBytes(text + dumpFrame(1, [[1, 1, 0.6, 0.5, 0.5]]), "traj.dump"))).toBe(text);
  });
});

describe("the page's read of a dropped file", () => {
  it("a large first frame is found by reading a longer head", async () => {
    // The first frame's comment is 3000 bytes. A 1000-byte head cuts it, so the page reads 2000, then 4000 bytes,
    // where the second frame starts. The bytes are the first frame, and there is no note.
    const comment = "x".repeat(3000);
    const first = `1\nLattice=${LATTICE_4A} ${comment}\nFe 3.8 2.0 2.0\n`;
    const text = first + extxyzCartesian(LATTICE_4A, "T T T", [["Fe", 0.2, 2.0, 2.0]]);
    const result = await bytesOf(encoder.encode(text), "big.xyz", 1000, 10000);
    expect(result.kind).toBe("trajectory");
    expect(result.note).toBeNull();
    expect(result.structure.atoms.map((atom) => atom.element)).toEqual(["Fe"]);
  });

  it("a first frame past the cap is read as one frame, with a note", async () => {
    const comment = "x".repeat(3000);
    const text =
      `1\nLattice=${LATTICE_4A} ${comment}\nFe 3.8 2.0 2.0\n` +
      extxyzCartesian(LATTICE_4A, "T T T", [["Fe", 0.2, 2.0, 2.0]]);
    const result = await bytesOf(encoder.encode(text), "big.xyz", 1000, 2000);
    // Read whole, as one frame: the file's last frame.
    expect(result.kind).toBe("structure");
    expect(result.structure.atoms.map((atom) => atom.element)).toEqual(["Fe"]);
    expect(result.note).toBe("big.xyz was read as one frame: its frames are larger than 0.0019073486328125 MB.");
  });

  it("a small plain file is its own text and not a trajectory", async () => {
    const result = await bytesOf(encoder.encode(POSCAR_TEXT), "POSCAR");
    expect(result.kind).toBe("structure");
    expect(result.note).toBeNull();
    expect(result.structure.comment).toBe("POSCAR");
  });

  it("a gzip trajectory gives its first frame", async () => {
    const result = await bytesOf(new Uint8Array(gzipSync(encoder.encode(EXTXYZ_CROSSING))), "traj.xyz.gz");
    expect(result.kind).toBe("trajectory");
    expect(result.structure.atoms.map((atom) => atom.element)).toEqual(["Fe", "O"]);
  });

  it("a gzip head is a prefix of the text", async () => {
    const text = EXTXYZ_CROSSING;
    const head = await headText(new File([gzipSync(encoder.encode(text))], "traj.xyz.gz"), text.length);
    expect(text.startsWith(head)).toBe(true);
    expect(head.length).toBeGreaterThan(0);
  });

  // Audit 3 item 5: a truncated gzip file is an error, as the page's gzip read names it (view/scene/read.ts: "The gzip data
  // could not be read"). The cut is 80 per cent of a three-frame file: its head decodes the first frames and then meets
  // the cut, which must not open the file as one static frame (docs/plans/motion.md §10.2: a truncated .gz is an error).
  it("a truncated gzip trajectory is the gzip error, not a static frame", async () => {
    const compressed = gzipSync(encoder.encode(EXTXYZ_CROSSING.repeat(3)));
    const cut = new Uint8Array(compressed.subarray(0, Math.floor(compressed.length * 0.8)));
    await expect(bytesOf(cut, "traj.xyz.gz")).rejects.toThrow("The gzip data could not be read");
  });

  it("a gzip trajectory whose first frame is larger than the file is a trajectory", async () => {
    // The first frame's comment is 200 KB of one letter, which gzip shrinks to a few hundred bytes: the file is far
    // smaller than its first frame. The head counts decoded bytes, so the second frame start is found.
    const comment = "x".repeat(200_000);
    const first = `1\nLattice=${LATTICE_4A} ${comment}\nFe 3.8 2.0 2.0\n`;
    const text = first + extxyzCartesian(LATTICE_4A, "T T T", [["Fe", 0.2, 2.0, 2.0]]);
    const compressed = gzipSync(encoder.encode(text));
    expect(compressed.length).toBeLessThan(first.length);
    const result = await bytesOf(new Uint8Array(compressed), "traj.xyz.gz");
    expect(result.kind).toBe("trajectory");
    expect(result.note).toBeNull();
    expect(result.structure.atoms.map((atom) => atom.element)).toEqual(["Fe"]);
  });

  // Audit item 5: a complete frame, then a count line `1` with no line break after it, at the file's end. The `1` is a
  // cut tail (Decided 24): the scanner completes one frame and drops the tail, so the file is one frame, not a trajectory.
  const EXTXYZ_ONE_THEN_COUNT = `${extxyzCartesian(LATTICE_4A, "T T T", [["Fe", 3.8, 2.0, 2.0]])}1`;

  it("a complete frame then a lone count at the end is one frame, not a trajectory", async () => {
    // The unterminated count opens no frame (Decided 24): the file is read whole, as one frame.
    const result = await bytesOf(encoder.encode(EXTXYZ_ONE_THEN_COUNT), "traj.xyz");
    expect(result.kind).toBe("structure");
    expect(result.note).toBeNull();
  });

  it("a lone count at the end of a trajectory reads its complete frame and drops the tail", async () => {
    const { frames, note } = await readTrajectoryPlain(EXTXYZ_ONE_THEN_COUNT, EXTXYZ_OPTIONS);
    expect(frames).toHaveLength(1);
    expect(note).not.toBeNull();
    expect(note).toContain("cut short");
    expect(note).toContain("1 frame kept");
  });
});

// A source of the bytes that delivers them in chunks of `size` (a streamed file, as the browser reads one).
function streamedSource(bytes: Uint8Array, size: number): ByteSource {
  return {
    seekable: false,
    size: bytes.length,
    consumed: 0,
    stream: async function* () {
      for (let at = 0; at < bytes.length; at += size) yield bytes.slice(at, at + size);
    },
  } as unknown as ByteSource;
}

describe("a two-frame file is a trajectory however its head arrives", () => {
  const dump = dumpFrame(0, [[1, 1, 0.5, 0.5, 0.5]]) + dumpFrame(1, [[1, 1, 0.6, 0.5, 0.5]]);
  const cases: [string, string][] = [
    ["extxyz", EXTXYZ_CROSSING],
    ["dump", dump],
  ];
  const endings: [string, (text: string) => string][] = [
    ["LF", (text) => text],
    ["CRLF", (text) => text.split("\n").join("\r\n")],
    ["CR", (text) => text.split("\n").join("\r")],
  ];
  for (const [format, text] of cases) {
    for (const [ending, to] of endings) {
      for (const size of [1024, 65536]) {
        it(`${format} ${ending} in ${size}-byte chunks is a trajectory`, async () => {
          const bytes = encoder.encode(to(text));
          const name = format === "dump" ? "traj.dump" : "traj.xyz";
          const read = await readHead(streamedSource(bytes, size), name, { format: null }, fastatomsReaders);
          // A dump's types have no element here, so the read pauses for them: the head behind the prompt is the one judged.
          if (read.kind === "format") throw new Error("the read asks for a format");
          expect((read.kind === "types" ? read.head : read).kind).toBe("trajectory");
        });
      }
    }
  }
});
