// Random access to a text trajectory's frames (web/src/build/trajectory/frame-replay.ts): a frame decoded alone, from its own bytes
// and the image events, equals the sequential normalization bit for bit. Checked over extended XYZ (wrapped and unwrapped), LAMMPS
// dumps with and without image flags, and XDATCAR files with a changing cell. The molecules cross the cell faces between
// checkpoints and the cell deforms, so the events carry real changes. A binary trajectory is in frame-replay-binary.test.ts.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { DrawingBatch, packFrames } from "@/build/trajectory/drawing-frames";
import { decodeIndexedBatches } from "@/build/trajectory/frame-replay";
import { TextFrameSource } from "@/build/trajectory/frame-source";
import { ImageEvents, ImageEventsBuilder } from "@/build/trajectory/image-events";
import { nativeReplay, ReadReplay } from "@/build/trajectory/read-replay";
import { type Ref } from "@/build/trajectory/refs";
import { createStop } from "@/build/trajectory/stop";
import { type Frame } from "@/core/model/frames";
import { openSource } from "@/read/gzip/source";
import { createDecoder } from "@/read/structure/decode";
import { initStructureReader } from "@/read/structure/fastatoms";
import { handoffOf } from "@/read/structure/head";
import { neighborSource } from "@/read/structure/neighbors";
import { normalizationChoices, normalizeHead } from "@/read/structure/normalize/normalize";
import { checkRandomAccess, expectSameFrame, generator, type OpenRun, sequential } from "../support/random-access";
import { CheckpointTable } from "../support/replay-oracle";
import { pageHead } from "../support/trajectory-read";
import { DUMP_OPTIONS, EXTXYZ_OPTIONS } from "../support/trajectory-text";

vi.mock("@/read/gzip/module", async (importOriginal) => {
  const module = await importOriginal<typeof import("@/read/gzip/module")>();
  const address = new URL("../../vendor/gzindex/gzindex.mjs", import.meta.url).href;
  return { ...module, gzipModule: () => module.gzipModule(address) };
});

const FIXTURES = resolve(dirname(fileURLToPath(import.meta.url)), "../../..", "tests", "fixtures", "reader-contract");
const FRAMES = 150;
const XDATCAR_OPTIONS = { fileName: "XDATCAR" };

beforeAll(async () => {
  await initStructureReader();
});

// A snapshot of the synthetic system: a cell (rows, deforming with the frame), and five atoms in a fixed order (Fe, O bonded
// pairs, and a lone O), each with its Cartesian position unwrapped (it is not inside the cell). The pairs drift across the faces
// and rotate, so their bonds cross the cell boundary between frames.
interface Atom {
  element: "Fe" | "O";
  cart: number[];
}
interface Snapshot {
  lattice: number[][];
  atoms: Atom[];
}

function systemOf(frames: number, tilt: boolean): Snapshot[] {
  const snapshots: Snapshot[] = [];
  for (let t = 0; t < frames; t++) {
    const a = 6 + 0.6 * Math.sin(t / 9);
    const b = 6 + 0.4 * Math.cos(t / 13);
    const c = 6 + 0.2 * Math.sin(t / 21);
    const xy = tilt ? 0.3 * Math.sin(t / 17) : 0;
    const angle = 0.03 * t;
    const pair = (center: number[], drift: number[]) => {
      const at = center.map((x, k) => x + drift[k] * t);
      return [
        { element: "Fe" as const, cart: at },
        {
          element: "O" as const,
          cart: at.map((x, k) => x + (k === 0 ? 1.2 * Math.cos(angle) : k === 1 ? 1.2 * Math.sin(angle) : 0)),
        },
      ];
    };
    const lone = { element: "O" as const, cart: [3 + 0.25 * t, 3, 3 + 0.15 * t] };
    snapshots.push({
      lattice: [
        [a, 0, 0],
        [xy, b, 0],
        [0, 0, c],
      ],
      atoms: [...pair([1, 2, 2], [0.35, 0.05, -0.02]), ...pair([4, 1, 3], [-0.2, 0.3, 0.1]), lone],
    });
  }
  return snapshots;
}

// A Cartesian point moved into the cell: its fractions wrapped to [0, 1), back in Cartesian. The lattice is the synthetic
// system's (rows a = (a, 0, 0), b = (xy, b, 0), c = (0, 0, c)), so the fractions come from the rows in turn.
function wrapCartesian(cart: number[], lattice: number[][]): number[] {
  const [ra, rb, rc] = lattice;
  const fb = cart[1] / rb[1];
  const fa = (cart[0] - fb * rb[0]) / ra[0];
  const fc = cart[2] / rc[2];
  const f = [fa, fb, fc].map((x) => x - Math.floor(x));
  return [0, 1, 2].map((k) => f[0] * ra[k] + f[1] * rb[k] + f[2] * rc[k]);
}

// Extended XYZ: Cartesian positions. Wrapped, each atom is moved into the cell on its own, so a molecule's two atoms can lie on
// opposite sides of a face; unwrapped, they are as the trajectory moved them (outside the cell where they are).
function extxyzOf(snapshots: Snapshot[], wrapped: boolean): string {
  return snapshots
    .map(({ lattice, atoms }) => {
      const cell = lattice.flat().join(" ");
      const rows = atoms.map(({ element, cart }) => {
        const at = wrapped ? wrapCartesian(cart, lattice) : cart;
        return `${element} ${at.map((x) => x.toPrecision(17)).join(" ")}`;
      });
      return `${atoms.length}\nLattice="${cell}" Properties=species:S:1:pos:R:3 pbc="T T T"\n${rows.join("\n")}\n`;
    })
    .join("");
}

// Fisher-Yates, in place, with the generator.
function shuffle<T>(items: T[], rng: () => number): void {
  for (let k = items.length - 1; k > 0; k--) {
    const j = Math.floor(rng() * (k + 1));
    [items[k], items[j]] = [items[j], items[k]];
  }
}

// A LAMMPS dump in scaled coordinates, with the rows in a different order in some frames. With `flags`, the file wraps the
// coordinates and gives the image flags; without, the coordinates are wrapped and the flags are left to the unwrap.
function dumpOf(snapshots: Snapshot[], flags: boolean): string {
  const rng = generator(5);
  return snapshots
    .map((snapshot, t) => {
      const lengths = [snapshot.lattice[0][0], snapshot.lattice[1][1], snapshot.lattice[2][2]];
      const rows = snapshot.atoms.map((atom, i) => {
        const scaled = atom.cart.map((x, k) => x / lengths[k]);
        const wrapped = scaled.map((x) => x - Math.floor(x));
        const image = scaled.map((x) => Math.floor(x));
        const columns = wrapped.map((x) => x.toPrecision(17));
        if (flags) columns.push(...image.map(String));
        return { line: `${i + 1} ${atom.element === "Fe" ? 1 : 2} ${columns.join(" ")}` };
      });
      if (t % 3 === 1) rows.reverse();
      if (t % 3 === 2) shuffle(rows, rng);
      const columns = flags ? "id type xs ys zs ix iy iz" : "id type xs ys zs";
      const box = lengths.map((length) => `0 ${length.toPrecision(17)}`).join("\n");
      return `ITEM: TIMESTEP\n${t * 10}\nITEM: NUMBER OF ATOMS\n${rows.length}\nITEM: BOX BOUNDS pp pp pp\n${box}\nITEM: ATOMS ${columns}\n${rows.map((row) => row.line).join("\n")}\n`;
    })
    .join("");
}

// A VASP XDATCAR with a cell for each frame (variable cell): Fe rows first, then O, the same order in every frame.
function xdatcarOf(snapshots: Snapshot[]): string {
  return snapshots
    .map(({ lattice, atoms }, t) => {
      const lengths = [lattice[0][0], lattice[1][1], lattice[2][2]];
      const fe = atoms.filter((atom) => atom.element === "Fe");
      const o = atoms.filter((atom) => atom.element === "O");
      const rows = [...fe, ...o].map((atom) =>
        atom.cart
          .map((x, k) => {
            const scaled = x / lengths[k];
            return (scaled - Math.floor(scaled)).toPrecision(17);
          })
          .join(" "),
      );
      const cell = lattice.map((row) => row.join(" ")).join("\n");
      return `Fe O\n1.0\n${cell}\nFe O\n${fe.length} ${o.length}\nDirect configuration=     ${t + 1}\n${rows.join("\n")}\n`;
    })
    .join("");
}

// A text file opened the way the page reads it: its head, its source and every frame's ref (frame k at refs[k]).
async function openRun(
  text: string,
  options: object,
  name: string,
  gzip = false,
): Promise<OpenRun & { decode: Parameters<typeof createDecoder>[0] }> {
  const bytes = new TextEncoder().encode(text);
  const file = new Blob([gzip ? gzipSync(bytes) : bytes]);
  const head = await pageHead(file, { fileName: name, ...options } as never);
  const source = new TextFrameSource(name, file, await openSource(file), handoffOf(head));
  const opened = await source.open();
  const refs: Ref[] = opened.ref === null ? [] : [opened.ref];
  for await (const found of source.index(createStop())) refs.push(...found);
  const decoder = await createDecoder(head.setup);
  const choices = normalizationChoices({ cell: {}, input: { convention: null }, bonds: [] });
  const normal = normalizeHead(head.first, choices, name, neighborSource);
  if ("failure" in normal) throw new Error(normal.failure.text);
  return {
    source,
    decoder,
    refs,
    context: normal.context,
    head: normal.frame,
    state: normal.state,
    decode: head.setup,
  };
}

interface Case {
  name: string;
  text: string;
  options: object;
  // Whether the case's positions are exact as read (so it has no events), or it has events. Set per case.
  exact: boolean;
}

const CASES: Case[] = [
  {
    name: "extended XYZ, wrapped, deforming tilted cell, molecules crossing",
    text: extxyzOf(systemOf(FRAMES, true), true),
    options: EXTXYZ_OPTIONS,
    exact: false,
  },
  {
    name: "extended XYZ, unwrapped positions (continuous, no events)",
    text: extxyzOf(systemOf(FRAMES, true), false),
    options: EXTXYZ_OPTIONS,
    exact: true,
  },
  {
    name: "LAMMPS dump without image flags, shuffled rows",
    text: dumpOf(systemOf(FRAMES, false), false),
    options: DUMP_OPTIONS,
    exact: false,
  },
  {
    name: "LAMMPS dump with image flags",
    text: dumpOf(systemOf(FRAMES, false), true),
    options: DUMP_OPTIONS,
    exact: true,
  },
  {
    name: "XDATCAR with a cell per frame",
    text: xdatcarOf(systemOf(FRAMES, false)),
    options: XDATCAR_OPTIONS,
    exact: false,
  },
  {
    name: "XDATCAR fixture R19 (variable cell)",
    text: readFileSync(join(FIXTURES, "R19-xdatcar-variable-cell", "XDATCAR"), "utf8"),
    options: XDATCAR_OPTIONS,
    exact: false,
  },
];

describe("random access to a text trajectory's frames", () => {
  for (const { name, text, options, exact } of CASES) {
    it(`decodes every checkpoint and random ranges bit for bit: ${name}`, async () => {
      const run = await openRun(text, options, "traj");
      await checkRandomAccess(run, exact);
    });
  }

  it("sends a late fragment as Blob ranges and enough image events to decode it independently", async () => {
    const run = await openRun(dumpOf(systemOf(FRAMES, false), false), DUMP_OPTIONS, "traj.dump");
    const reference = await sequential(run, 1);
    const replay = new ReadReplay({ ...run, openDecoder: () => createDecoder(run.decode) });
    for (const ref of run.refs) replay.index(ref);
    replay.add(reference.slice(1), { last: reference.at(-1)!, lastExact: run.head }, { independent: false, bytes: 0 });
    const first = 75;
    const last = 98;
    for (const finished of [false, true]) {
      if (finished) replay.finish();
      const resident = await nativeReplay(structuredClone(replay.normalized(first, last)!));
      expect(resident).toHaveLength(last - first);
      for (const [k, frame] of resident.entries())
        expectSameFrame(frame, reference[first + k], `resident ${first + k}`);
      const drawing = new DrawingBatch(packFrames(resident, { images: replay.imagesFor(first, last) }));
      for (const frame of resident) {
        const drawn = drawing.decode(frame.index, new Float32Array(drawing.width), new Int32Array(drawing.width));
        expect(drawn.positions.imageFlags).toEqual(frame.positions.imageFlags);
      }
      const indexed = structuredClone(await replay.indexed(first, last));
      if (!("batches" in indexed)) throw new Error("the plain file did not return byte ranges");
      const { startsAtHead, batches, images } = indexed;
      const { decode, context } = structuredClone(replay.reader);
      expect(startsAtHead).toBe(false);
      expect(batches.every(({ payload }) => "file" in payload && payload.file instanceof Blob)).toBe(true);
      expect(images.frames.some((frame) => frame < first)).toBe(true);
      expect(images.frames.every((frame) => frame < last)).toBe(true);
      const decoder = await createDecoder(decode);
      try {
        const events = new ImageEvents(images.offsets, images.frames, images.cells);
        const got: Frame[] = [];
        for await (const batch of decodeIndexedBatches(batches, { decoder, context, events, absoluteFlags: true })) {
          got.push(...batch);
        }
        expect(got).toHaveLength(last - first);
        for (const [k, frame] of got.entries()) expectSameFrame(frame, reference[first + k], `fragment ${first + k}`);
      } finally {
        decoder.close();
      }
    }
  });

  it("decodes gzip byte ranges after the live scanner has released them", async () => {
    const text = extxyzOf(systemOf(8, true), true);
    const plain = await openRun(text, EXTXYZ_OPTIONS, "traj.xyz");
    const gzip = await openRun(text, EXTXYZ_OPTIONS, "traj.xyz", true);
    const expected = await sequential(plain, 1);
    const actual = await sequential(gzip, 1);
    for (const [k, frame] of actual.entries()) expectSameFrame(frame, expected[k], `gzip ${k}`);
  });
});

describe("the checkpoint table", () => {
  const ref = (k: number): Ref => ({ number: k + 1, bytes: 1 });

  it("finds the last checkpoint at or before a frame, and the cadence counts from the last one", () => {
    const table = new CheckpointTable(4);
    expect(table.nearestAtOrBefore(0)).toBeNull();
    for (let k = 0; k < 10; k++) if (table.isDue(k)) table.add({ frame: k, ref: ref(k) });
    expect(table.size).toBe(3);
    expect(table.nearestAtOrBefore(3)?.frame).toBe(0);
    expect(table.nearestAtOrBefore(4)?.frame).toBe(4);
    expect(table.nearestAtOrBefore(9)?.frame).toBe(8);
    table.addAdaptive({ frame: 6, ref: ref(6) });
    expect(table.nearestAtOrBefore(7)?.frame).toBe(6);
    expect(table.nearestAtOrBefore(9)?.frame).toBe(8);
    expect(table.isDue(11)).toBe(false);
    expect(table.isDue(12)).toBe(true);
  });
});

describe("the image events", () => {
  it("answers each atom's counts at a frame by a search, zero before its first event", () => {
    const builder = new ImageEventsBuilder(2);
    builder.record(0, Int32Array.from([0, 0, 0, 0, 0, 0]));
    builder.record(3, Int32Array.from([1, 0, 0, 0, 0, 0]));
    builder.record(7, Int32Array.from([1, 0, 0, 0, -2, 0]));
    builder.record(9, Int32Array.from([0, 0, 0, 0, -2, 0]));
    const events = builder.finish();
    expect(events.table.frames.length).toBe(3);
    const out = new Int32Array(6);
    const at = (frame: number) => Array.from(events.cellsAt(frame, out));
    expect(at(2)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(at(3)).toEqual([1, 0, 0, 0, 0, 0]);
    expect(at(8)).toEqual([1, 0, 0, 0, -2, 0]);
    expect(at(9)).toEqual([0, 0, 0, 0, -2, 0]);
    expect(at(100)).toEqual([0, 0, 0, 0, -2, 0]);
  });
});
