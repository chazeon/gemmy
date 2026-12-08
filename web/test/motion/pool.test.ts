// The parse pool's coordinator (web/src/build/motion/pool-read.ts, motion.md §11.9) against the stream's read, on every text the
// suite has: the stream's cases and each file under tests/fixtures. Each text is read whole by readTrajectoryPlain, and by
// the pool at four batch sizes (one frame, a few, the whole file), with the parses answered in order and scrambled (later
// batches first). The structure, frames and note must be equal, and a read error must be the same message. A text with no
// frame index is the pool's "none", and the reference must fail there too. The workers are fakes that run in this
// process; their turns are fake timers.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readExecutor } from "@/build/motion/pool";
import { workerBudget } from "@/build/motion/worker-budget";
import { BATCH_BYTES as FULL_BATCH_BYTES } from "@/build/trajectory/batch-size";
import { initStructureReader } from "@/read/structure/fastatoms";
import { settle } from "../support/fake-time";
import { poolReadOfText, poolReadWithWorkers, poolWhileWorkersAnswer } from "../support/pool-harness";
import { readTrajectoryPlain } from "../support/trajectory-read";
import {
  DUMP_BOX,
  DUMP_OPTIONS,
  DUMP_SHUFFLED,
  EXTXYZ_CROSSING,
  EXTXYZ_OPTIONS,
  extxyzCartesian,
  LATTICE_4A,
} from "../support/trajectory-text";

const FIXTURES = resolve(dirname(fileURLToPath(import.meta.url)), "../../..", "tests", "fixtures");
const quoted = `"${LATTICE_4A}"`;

const CUT_LAST_EXTXYZ = `${EXTXYZ_CROSSING}2\nLattice=${quoted} Properties=species:S:1:pos:R:3 pbc="T T T"\nFe 0.4 2.0 2.0\n`;
const ELEMENT_CHANGE_EXTXYZ =
  extxyzCartesian(quoted, "T T T", [
    ["Fe", 3.8, 2.0, 2.0],
    ["O", 2.0, 2.0, 2.0],
  ]) +
  extxyzCartesian(quoted, "T T T", [
    ["Fe", 0.2, 2.0, 2.0],
    ["O", 2.0, 2.0, 2.0],
  ]) +
  extxyzCartesian(quoted, "T T T", [
    ["Fe", 0.4, 2.0, 2.0],
    ["N", 2.0, 2.0, 2.0],
  ]);
const CUT_LAST_DUMP = `${DUMP_SHUFFLED}ITEM: TIMESTEP\n400\nITEM: NUMBER OF ATOMS\n3\nITEM: BOX BOUNDS pp pp pp\n${DUMP_BOX}\n`;
const CUT_IN_MIDDLE_DUMP = DUMP_SHUFFLED.replace(
  "ITEM: TIMESTEP\n200",
  `ITEM: TIMESTEP\n200\nITEM: NUMBER OF ATOMS\n3\nITEM: BOX BOUNDS pp pp pp\n${DUMP_BOX}\nITEM: ATOMS id type xs ys zs\n1 1 0.1 0.5 0.5\nITEM: TIMESTEP\n201`,
);

const STREAM_CASES: [string, string, Record<string, unknown>][] = [
  ["extxyz crossing", EXTXYZ_CROSSING, EXTXYZ_OPTIONS],
  ["extxyz crossing crlf", EXTXYZ_CROSSING.replaceAll("\n", "\r\n"), EXTXYZ_OPTIONS],
  ["extxyz cut last", CUT_LAST_EXTXYZ, EXTXYZ_OPTIONS],
  ["extxyz element change", ELEMENT_CHANGE_EXTXYZ, EXTXYZ_OPTIONS],
  ["dump shuffled", DUMP_SHUFFLED, DUMP_OPTIONS],
  ["dump shuffled crlf", DUMP_SHUFFLED.replaceAll("\n", "\r\n"), DUMP_OPTIONS],
  ["dump cut last", CUT_LAST_DUMP, DUMP_OPTIONS],
  ["dump cut in middle", CUT_IN_MIDDLE_DUMP, DUMP_OPTIONS],
];

// Files that are not trajectory texts, or are binary.
const SKIPPED_SUFFIXES = new Set([
  ".json",
  ".toml",
  ".md",
  ".py",
  ".gz",
  ".png",
  ".jpg",
  ".pdf",
  ".zip",
  ".npz",
  ".h5",
]);
const BATCH_BYTES = [1, 40, 300, 2 ** 40];
// Fixture texts where the pool and the reference read differ on this base (the reference keeps the first XDATCAR header;
// the pool takes the latest, which U-A5 names). The rule is met on reader-fix5-ts; the case is excluded here.
const POOL_DIVERGES_ON_BASE = new Set(["U-A5-R-g-xdatcar-latest-header"]);

// Every file under the fixtures folder that holds a trajectory text (read as UTF-8, the others skipped), sorted by path.
function fixtureCases(): [string, string, Record<string, unknown>][] {
  const found: string[] = [];
  const walk = (folder: string) => {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name);
      if (statSync(path).isDirectory()) walk(path);
      else found.push(path);
    }
  };
  walk(FIXTURES);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const cases: [string, string, Record<string, unknown>][] = [];
  for (const path of found.sort()) {
    if (SKIPPED_SUFFIXES.has(extname(path).toLowerCase())) continue;
    if (POOL_DIVERGES_ON_BASE.has(basename(dirname(path)))) continue;
    let text: string;
    try {
      text = decoder.decode(readFileSync(path));
    } catch {
      continue;
    }
    const name = relative(FIXTURES, path);
    cases.push([`fixture ${name}`, text, { fileName: basename(path) }]);
  }
  return cases;
}

// A job's value or its error, as the page's read gives it: a thrown error keeps its message and class.
type Outcome<T> = { ok: T } | { error: string; type: string };

async function outcomeOf<T>(run: () => T | Promise<T>): Promise<Outcome<T>> {
  try {
    return { ok: await run() };
  } catch (error) {
    const named = error as { message?: string; constructor?: { name?: string } };
    return { error: named.message ?? String(error), type: named.constructor?.name ?? "unknown" };
  }
}

// The pool's read and the stream's are the same read: the structure and the note exactly, the frames' cells and timesteps
// exactly, and their fractional coordinates to single precision (the page keeps Float32 copies, so the pool's frames are
// those; the reference is Float64).
function expectSameRead(
  actual: {
    atomCount: unknown;
    note: unknown;
    frames: { lattice: unknown; timestep: unknown; fractional: number[] }[];
  },
  expected: typeof actual,
  where: string,
): void {
  expect(actual.atomCount, where).toEqual(expected.atomCount);
  expect(actual.note, where).toEqual(expected.note);
  expect(actual.frames.length, where).toBe(expected.frames.length);
  actual.frames.forEach((got, k) => {
    const want = expected.frames[k];
    expect(got.lattice, `${where} frame ${k}`).toEqual(want.lattice);
    expect(got.timestep, `${where} frame ${k}`).toEqual(want.timestep);
    expect(got.fractional.length, `${where} frame ${k}`).toBe(want.fractional.length);
    got.fractional.forEach((value, p) => {
      expect(Math.abs(value - want.fractional[p]), `${where} frame ${k} value ${p}`).toBeLessThanOrEqual(1e-6);
    });
  });
}

// A reference read with the atom count the pool's frames message carries in place of frame 1's structure.
function withAtomCount<T extends { structure: { atoms: unknown[] } }>(read: T): T & { atomCount: number } {
  return { ...read, atomCount: read.structure.atoms.length };
}

// The SYNTHETIC text: `frames` frames of `atoms` atoms in a cubic cell, the atoms drifting.
function extxyzFrames(frames: number, atoms = 4): string {
  const lines: string[] = [];
  for (let frame = 0; frame < frames; frame++) {
    lines.push(String(atoms));
    lines.push('Lattice="5 0 0 0 5 0 0 0 5" Properties=species:S:1:pos:R:3');
    for (let atom = 0; atom < atoms; atom++) {
      const x = (atom * 1.1 + frame * 0.37) % 5.0;
      lines.push(`C ${x.toFixed(4)} ${((atom * 0.9) % 5).toFixed(4)} ${((frame * 0.21 + atom) % 5).toFixed(4)}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

const SYNTHETIC = extxyzFrames(30);
const OPTIONS = { fileName: "synthetic.xyz" };

beforeAll(async () => {
  await initStructureReader();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the parse pool's read", () => {
  // About 0.6 s alone; a full parallel run on a busy machine slows it past the 5 s default.
  it("gives the readTrajectory result for every text", { timeout: 30_000 }, async () => {
    const cases = [...STREAM_CASES, ...fixtureCases()];
    let checked = 0;
    for (const [name, text, options] of cases) {
      const reference = await outcomeOf(() => readTrajectoryPlain(text, options as never));
      for (const batch of BATCH_BYTES) {
        for (const scrambled of [false, true]) {
          const where = `${name} (batch ${batch} bytes, scrambled ${scrambled})`;
          const result = await settle(outcomeOf(() => poolReadOfText(text, options as never, batch, scrambled)));
          if ("error" in reference) {
            // The pool repeats the reference's error (its message; the class is the same error's).
            expect("error" in result && result.error, where).toBe(reference.error);
            checked += 1;
            continue;
          }
          expect(result, where).toHaveProperty("ok");
          expectSameRead((result as { ok: never }).ok, withAtomCount(reference.ok as never) as never, where);
          checked += 1;
        }
      }
    }
    // Every text is either a read or an error the pool repeats; a silent run of nothing is a failure.
    expect(checked).toBeGreaterThan(100);
  });
});

describe("the parse pool's workers", () => {
  it("redispatches a worker that stops mid-run", async () => {
    // A worker that stops after its second request (no reply): its held requests go again to the others, and the read is
    // the stream's. Few workers start, and no more than the lanes.
    const reference = await readTrajectoryPlain(SYNTHETIC, OPTIONS);
    const pooled = await settle(poolReadWithWorkers(SYNTHETIC, OPTIONS, 100, 3, 2));
    expectSameRead(pooled, withAtomCount(reference) as never, "redispatch");
    expect(pooled.spawned).toBeGreaterThanOrEqual(1);
    expect(pooled.spawned).toBeLessThanOrEqual(3);
    expect(pooled.given.reduce((sum, n) => sum + n, 0)).toBeGreaterThan(pooled.spawned);
  });

  it("starts workers as batches need them", async () => {
    // Six lanes, but the file cuts into two batches: at most two workers start.
    const batch = Math.floor(new TextEncoder().encode(SYNTHETIC).length / 2);
    const pooled = await settle(poolReadWithWorkers(SYNTHETIC, OPTIONS, batch, 6, 0));
    expect(pooled.spawned).toBeLessThanOrEqual(2);
  });

  it("gives ready workers the next batches in file order while the rest wait to start", async () => {
    // Five batches, three workers. The first goes to one worker alone. When it answers, the next batches go to it and two
    // more, one each, in file order. A worker that answers takes the next batch in the queue, whichever it is.
    const snapshots = await poolWhileWorkersAnswer(3, 5, [0, 2, 1, 3]);
    const given = (snapshot: (typeof snapshots)[number]) => snapshot.given.map((g) => [g.worker, g.batch]);
    const [start, first, second, third, fourth] = snapshots;
    expect(given(start)).toEqual([[0, 0]]);
    expect(start.started).toBe(1);
    expect(given(first)).toEqual([
      [0, 0],
      [0, 1],
      [1, 2],
      [2, 3],
    ]);
    expect(first.resolved).toEqual([0]);
    expect(given(second)).toEqual([...given(first), [1, 4]]);
    expect(second.resolved).toEqual([0, 2]);
    expect(given(third)).toEqual(given(second));
    expect(third.resolved).toEqual([0, 2, 1]);
    expect(third.started).toBe(3);
    expect(fourth.started).toBe(3);
    expect(fourth.resolved).toEqual([0, 2, 1, 3]);
  });
});

describe("the parse pool's batches", () => {
  it("refuses a batch frame whose species change under a type column", async () => {
    // Audit item 1: frame 2 changes atom 1 from Fe to O with the same id and type. The read's normalizer fails the frame,
    // naming it.
    const typed = (species: string) =>
      `2\nLattice="4 0 0 0 4 0 0 0 4" Properties=species:S:1:pos:R:3:id:I:1:type:I:1 pbc="T T T"\n` +
      `${species} 1.0 2.0 2.0 1 1\nO 2.0 2.0 2.0 2 2\n`;
    const text = typed("Fe") + typed("O") + typed("Fe");
    await expect(settle(poolReadOfText(text, { fileName: "traj.xyz" }, 2 ** 40, false))).rejects.toThrow(
      "frame 2: atom 0 (id 1) changed its name from Fe to O",
    );
  });

  it("keeps the frames before a partial XDATCAR header", async () => {
    // Audit item 6: two complete variable-cell frames and a partial header at the end (xdatcar.test.ts). The pool's read is
    // the stream's: the two frames and the note, at every batch size and order.
    const lines = readFileSync(join(FIXTURES, "reader-contract", "R19-xdatcar-variable-cell", "XDATCAR"), "utf8").match(
      /[^\n]*\n|[^\n]+$/g,
    )!;
    const text = `${lines.slice(0, 20).join("")}run\n1\n10 0 0\n`;
    const options = { fileName: "XDATCAR" };
    const reference = await readTrajectoryPlain(text, options);
    expect(reference.frames.length).toBe(2);
    for (const batch of BATCH_BYTES) {
      for (const scrambled of [false, true]) {
        const pooled = await settle(poolReadOfText(text, options, batch, scrambled));
        expectSameRead(pooled, withAtomCount(reference) as never, `batch ${batch} scrambled ${scrambled}`);
      }
    }
  });
});

// Audit A3.1 and A4.1: a far atom stays. The middle atom (file index 1) has no site (a far atom of frame 1), and it is in every
// frame. Atom 2 is 1.5 A from atom 0, a bond inside the 2.2 A rule; the far atom is 2.0 A from atom 0 across the cell face.
const FAR_TEXT = Array.from({ length: 6 }, (_, k) =>
  extxyzCartesian(quoted, "T T T", [
    ["Fe", 1.0 + 0.01 * k, 2.0, 2.0],
    ["N", 3.0, 2.0, 2.0],
    ["O", 2.5, 2.0, 2.0],
  ]),
).join("");

describe("the parse pool with a far atom", () => {
  it("has every atom in every frame", async () => {
    const read = await settle(poolReadOfText(FAR_TEXT, { fileName: "far.xyz" }, 2 ** 40, false));
    expect(read.frames.map((frame) => frame.fractional.length)).toEqual(Array.from({ length: 6 }, () => 3 * 3));
  });

  it("names a changed atom by its place in the file", async () => {
    // Frame 3 changes the third atom from O to C: the error names it by its place in the file (atom 2, counted from 0).
    const frame = (last: string) =>
      extxyzCartesian(quoted, "T T T", [
        ["Fe", 1.0, 2.0, 2.0],
        ["N", 3.0, 2.0, 2.0],
        [last, 2.5, 2.0, 2.0],
      ]);
    const text = frame("O") + frame("O") + frame("C");
    await expect(settle(poolReadOfText(text, { fileName: "far.xyz" }, 2 ** 40, false))).rejects.toThrow(
      "frame 3: atom 2 changed its name from O to C",
    );
  });

  it("refuses a frame that loses an atom, even a far one (R16)", async () => {
    const first = extxyzCartesian(quoted, "T T T", [
      ["Fe", 1.0, 2.0, 2.0],
      ["O", 2.5, 2.0, 2.0],
      ["Ne", 3.5, 2.0, 2.0],
    ]);
    const second = extxyzCartesian(quoted, "T T T", [
      ["Fe", 1.0, 2.0, 2.0],
      ["O", 2.5, 2.0, 2.0],
    ]);
    await expect(settle(poolReadOfText(first + second, { fileName: "lost.xyz" }, 2 ** 40, false))).rejects.toThrow(
      "frame 2: it has 2 atoms, not frame 1's 3",
    );
  });
});

it("bounds parse and assembly pools by their budgets on large files", () => {
  vi.stubGlobal("Worker", class {});
  try {
    expect(readExecutor(1, 1024 ** 3).lanes).toBe(0);
    expect(readExecutor(2, 1024 ** 3).lanes).toBe(0);
    expect(readExecutor(12, FULL_BATCH_BYTES * 2).lanes).toBe(2);
    const six = readExecutor(6, 1024 ** 3);
    expect(six.lanes).toBe(5);
    expect(six.compilation.focusLanes).toBe(5);
    expect(six.compilation.drainAhead).toBe(2);
    expect(workerBudget(6, 1000)).toMatchObject({ parse: 5, parseLimit: 10, assembly: 5, drain: 5, drainLimit: 7 });
    expect(workerBudget(10, 1000)).toMatchObject({ parse: 9, parseLimit: 10, assembly: 5, drain: 5, drainLimit: 5 });
    expect(workerBudget(16, 1000)).toMatchObject({ parse: 10, parseLimit: 10, assembly: 5, drain: 4, drainLimit: 4 });
    for (const cores of [1, 2, 4, 6, 10, 16, 28]) {
      for (const batches of [1, 2, 1000]) {
        const budget = workerBudget(cores, batches);
        expect(budget.parse).toBe(cores < 3 ? 0 : Math.min(cores - 1, batches, 10));
        expect(budget.assembly).toBe(Math.min(cores - 1, 5));
        expect(budget.parseLimit).toBe(Math.min(batches, 10));
        expect(budget.drain).toBe(Math.min(cores - 1, budget.drainLimit));
        expect(budget.drainLimit).toBeLessThanOrEqual(7);
      }
    }
    // Page startup asks whether one incoming batch can use a separate parser.
    expect(workerBudget(2, 1).parse).toBe(0);
    expect(workerBudget(10, 1).parse).toBe(1);
    expect(workerBudget(16, 1).parse).toBe(1);
    const large = readExecutor(28, 1024 ** 3);
    expect(large.lanes).toBe(10);
    expect(large.compilation.lanes).toBe(5);
    expect(large.compilation.focusLanes).toBe(10);
    expect(large.compilation.replacementLanes).toBe(5);
    expect(large.compilation.drainAhead).toBeUndefined();
  } finally {
    vi.unstubAllGlobals();
  }
});
