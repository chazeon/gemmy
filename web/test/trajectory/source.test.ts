// The trajectory source (web/src/build/trajectory/frame-source.ts: TextFrameSource, the scanner's refs cut into batches) with the
// decoder and the normalizer gives the same frames however the frames are cut into batches: one frame to a batch, a few, or
// all of them in one.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { initStructureReader } from "@/read/structure/fastatoms";
import { readTrajectoryFrames } from "../support/trajectory-read";
import { DUMP_OPTIONS, DUMP_SHUFFLED, EXTXYZ_CROSSING, EXTXYZ_OPTIONS } from "../support/trajectory-text";

const CASES = resolve(dirname(fileURLToPath(import.meta.url)), "../../..", "tests", "fixtures", "reader-contract");
const XDATCAR_OPTIONS = { fileName: "XDATCAR" };

beforeAll(async () => {
  await initStructureReader();
});

// The read of the same text cut `perBatch` frames to a batch, and in one batch.
async function cutAndWhole(text: string, options: { fileName: string }, perBatch: number) {
  const cut = await readTrajectoryFrames(text, options as never, perBatch);
  const whole = await readTrajectoryFrames(text, options as never, 2 ** 20);
  return { cut, whole };
}

type Frames = {
  frames: { lattice: unknown; timestep: unknown; fractional: ArrayLike<number> }[];
  failure: string | null;
};

function expectSameFrames(next: Frames, old: Frames): void {
  expect(next.failure).toBe(old.failure);
  expect(next.frames.length).toBe(old.frames.length);
  next.frames.forEach((got, k) => {
    const want = old.frames[k];
    expect(got.lattice, `frame ${k}`).toEqual(want.lattice);
    expect(got.timestep, `frame ${k}`).toEqual(want.timestep);
    expect(got.fractional.length, `frame ${k}`).toBe(want.fractional.length);
    Array.from(got.fractional).forEach((value, p) => {
      expect(Math.abs(value - want.fractional[p]), `frame ${k} value ${p}`).toBeLessThanOrEqual(1e-12);
    });
  });
}

describe("the trajectory source cut into batches", () => {
  for (const perBatch of [1, 2, 64]) {
    for (const [kind, text, options] of [
      ["extxyz", EXTXYZ_CROSSING, EXTXYZ_OPTIONS],
      ["dump", DUMP_SHUFFLED, DUMP_OPTIONS],
    ] as const) {
      it(`gives the whole read's frames for ${kind}, ${perBatch} per batch`, async () => {
        const { cut, whole } = await cutAndWhole(text, options, perBatch);
        expectSameFrames(cut, whole);
        expect(cut.frames.length).toBeGreaterThan(1);
      });
    }
  }
});

const XDATCAR_CASES = [
  "R19-xdatcar-fixed-cell",
  "R19-xdatcar-variable-cell",
  "R20-xdatcar-cartesian",
  "R21-xdatcar-vasp4-comment",
  "R22-xdatcar-cut-last-frame",
];

describe("the trajectory source on XDATCAR fixtures", () => {
  for (const folder of XDATCAR_CASES) {
    for (const perBatch of [1, 3]) {
      it(`gives the whole read's frames for ${folder}, ${perBatch} per batch`, async () => {
        const text = readFileSync(join(CASES, folder, "XDATCAR"), "utf8");
        const { cut, whole } = await cutAndWhole(text, XDATCAR_OPTIONS, perBatch);
        expectSameFrames(cut, whole);
      });
    }
  }
});
