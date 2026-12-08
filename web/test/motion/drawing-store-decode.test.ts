// Every frame the drawing store decodes holds its own frame's positions, whatever order the frames are asked in and whichever
// path gave the packet: the add of a read's batches (keep-all), the add with a window, and a window reply. Frames differ in
// range and cell, as a run's do, so a frame decoded with another's range, scale or cell is off by far more than the 16-bit step.
import { describe, expect, it } from "vitest";
import { FrameWindow } from "@/build/engine/frame-window";
import { type DrawingPacket, packFrames } from "@/build/trajectory/drawing-frames";
import { type Frame } from "@/core/model/frames";
import { DecodedCoordinates } from "@/view/draw-data/decoded-coordinates";
import { DrawingStore } from "../support/drawing-store";

const ATOMS = 30;
const FRAMES = 140;

function frameAt(index: number): Frame {
  const fractions = new Float32Array(3 * ATOMS);
  const imageFlags = new Int32Array(3 * ATOMS);
  for (let i = 0; i < 3 * ATOMS; i++) {
    // The range of each frame moves: one atom wanders further each frame.
    fractions[i] = ((i * 0.137 + index * 0.003 * (1 + (i % 5))) % 1) + (i === 7 ? index * 0.05 : 0);
    imageFlags[i] = (i + index) % 11 === 0 ? 1 : 0;
  }
  const lattice = new Float64Array([10 + 0.01 * index, 0, 0, 0, 10, 0, 0, 0, 10 - 0.02 * index]);
  return {
    index,
    rawPbc: [true, true, true],
    timestep: index * 10,
    cell: { lattice, origin: new Float64Array(3) },
    positions: { fractions, imageFlags },
  };
}

const NATIVE = Array.from({ length: FRAMES }, (_, k) => frameAt(k));

function packets(size: number): DrawingPacket[] {
  const out: DrawingPacket[] = [];
  for (let first = 1; first < FRAMES; first += size)
    out.push(packFrames(NATIVE.slice(first, Math.min(FRAMES, first + size))));
  return out;
}

function step(k: number, axis: number): number {
  const f = NATIVE[k].positions.fractions.filter((_, i) => i % 3 === axis);
  return (Math.max(...f) - Math.min(...f)) / 65535;
}

function expectSame(got: Frame, k: number): void {
  const want = NATIVE[k];
  expect(got.cell.lattice, `frame ${k} lattice`).toEqual(want.cell.lattice);
  expect(Array.from(got.positions.imageFlags), `frame ${k} images`).toEqual(Array.from(want.positions.imageFlags));
  const bounds = [0, 1, 2].map((axis) => step(k, axis) / 2 + 1e-6);
  for (let i = 0; i < want.positions.fractions.length; i++)
    expect(Math.abs(got.positions.fractions[i] - want.positions.fractions[i]), `frame ${k} atom ${i}`).toBeLessThan(
      bounds[i % 3],
    );
}

function orders(): number[][] {
  const forward = Array.from({ length: FRAMES - 1 }, (_, i) => i + 1);
  const shuffled = [...forward].sort((a, b) => ((a * 7919) % 31) - ((b * 7919) % 31));
  const pairs = forward.flatMap((k) => (k + 1 < FRAMES ? [k, k + 1, k, k + 1, k + 2 < FRAMES ? k + 2 : k] : [k]));
  return [forward, [...forward].reverse(), shuffled, pairs];
}

describe.each([
  {
    name: "reference store",
    open: (requests: number[], keepAll = false) => {
      if (keepAll) return DrawingStore.fromFrame(NATIVE[0]);
      const store = new DrawingStore({ request: (center) => requests.push(center), changed: () => {} });
      store.head = NATIVE[0];
      return store;
    },
  },
  {
    name: "page coordinates",
    open: (requests: number[], _keepAll?: boolean) =>
      new DecodedCoordinates(
        NATIVE[0],
        new FrameWindow({ request: (center) => requests.push(center), changed: () => {} }),
      ),
  },
])("$name decodes drawing frames", ({ open }) => {
  for (const size of [1, 6, 7, 39]) {
    it(`hold their own frame's numbers in any order, keep-all, batches of ${size}`, () => {
      for (const order of orders()) {
        const store = open([], true);
        for (const packet of packets(size)) store.add(packet);
        for (const k of order) expectSame(store.at(k), k);
      }
    });
  }

  it("hold their own frame's numbers through a window reply and the nearest fallback", () => {
    for (const order of orders()) {
      const asked: number[] = [];
      const store = open(asked);
      store.add(packFrames(NATIVE.slice(0, 1)));
      store.count(1 << 30);
      for (const packet of packets(5)) store.add(packet);
      let replies = 0;
      for (const k of order) {
        store.follow(k, true);
        const near = store.nearest(k);
        if (store.has(near) && near > 0) expectSame(store.at(near), near);
        const center = asked.pop();
        if (center !== undefined) {
          const first = Math.max(1, center - 8);
          replies++;
          store.accept(center, packFrames(NATIVE.slice(first, Math.min(FRAMES, center + 9))));
        }
        const settled = store.nearest(k);
        if (store.has(settled) && settled > 0) expectSame(store.at(settled), settled);
      }
      expect(replies).toBeGreaterThan(0);
    }
  });
});
