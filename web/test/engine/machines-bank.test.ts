// The machine bank's publication (machines/bank.ts, R50) against its whole-run answer: on random distances, the events a
// publishing bank gives, in the order it gives them, make the same runs as a bank made for the whole run; no event is given for a
// frame the bank has said is final; and a frame is final within 2m - 2 frames of the frames stepped (at once for m <= 1).
import { describe, expect, it } from "vitest";
import { MachineBank } from "@/build/engine/machines/bank";
import { type MachineOptions } from "@/build/engine/machines/hysteresis";

function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const WINDOW = { min: 1, max: 2 };

// A machine's distances per frame (NaN when its pair is not listed): a walk that wanders in and out of the window.
function distancesOf(seed: number, machines: number, frames: number): Float32Array[] {
  const next = random(seed);
  return Array.from({ length: machines }, () => {
    let d = 3 * next();
    return Float32Array.from({ length: frames }, () => {
      d = Math.min(3.5, Math.max(0.2, d + 1.2 * (next() - 0.5)));
      return next() < 0.15 ? Number.NaN : d;
    });
  });
}

function step(bank: MachineBank, distances: Float32Array[], k: number): void {
  distances.forEach((own, id) => {
    if (!Number.isNaN(own[k])) bank.step(k, id, own[k]);
  });
  bank.endFrame(k);
}

function wholeRuns(distances: Float32Array[], frames: number, options: MachineOptions) {
  const bank = new MachineBank(options, frames);
  for (const _ of distances) bank.add(WINDOW);
  for (let k = 0; k < frames; k++) step(bank, distances, k);
  const { first, starts, ends } = bank.finish();
  return distances.map((_, id) =>
    Array.from({ length: first[id + 1] - first[id] }, (_, i) => [starts[first[id] + i], ends[first[id] + i]]),
  );
}

describe("the machine bank publishes as it goes (R50)", () => {
  for (const options of [
    { hysteresis: 0, debounce: 0, window: 4 },
    { hysteresis: 0.1, debounce: 1, window: 4 },
    { hysteresis: 0.1, debounce: 2, window: 4 },
    { hysteresis: 0.2, debounce: 3, window: 4 },
    { hysteresis: 0.05, debounce: 5, window: 4 },
    { hysteresis: 0.05, debounce: 5, window: Infinity },
  ]) {
    it(`h ${options.hysteresis}, m ${options.debounce}, W ${options.window}: the events make the whole run's runs, soundly and in bound`, () => {
      const frames = 80;
      for (let seed = 1; seed <= 12; seed++) {
        const distances = distancesOf(seed, 12, frames);
        const bank = new MachineBank(options, Infinity, { publish: true });
        for (const _ of distances) bank.add(WINDOW);
        const starts: number[][] = distances.map(() => []);
        const ends: number[][] = distances.map(() => []);
        let announced = 0;
        const take = (): void => {
          for (let e = 0; e < bank.eventCount; e++) {
            const [id, frame] = [bank.eventMachine[e], bank.eventFrame[e]];
            expect(frame, `an event on frame ${frame} after frame ${announced} was final`).toBeGreaterThanOrEqual(
              announced,
            );
            (bank.eventOn[e] === 1 ? starts : ends)[id].push(frame);
          }
          bank.clearEvents();
        };
        for (let k = 0; k < frames; k++) {
          step(bank, distances, k);
          take();
          announced = bank.finalThrough;
          const bound = options.debounce <= 1 ? 0 : 2 * options.debounce - 2;
          expect(announced).toBeGreaterThanOrEqual(k + 1 - bound);
        }
        bank.finish(frames);
        take();
        const whole = wholeRuns(distances, frames, options);
        distances.forEach((_, id) => {
          const runs = starts[id].map((start, i) => [start, ends[id][i] ?? frames]);
          expect(runs, `machine ${id} (seed ${seed})`).toEqual(whole[id]);
        });
      }
    });
  }
});

describe("R54 windowed hysteresis", () => {
  it.each([
    {
      name: "expires at k + W without reopening in the band",
      distances: [1.5, 2.2, 2.2, 2.2, 2.2],
      debounce: 0,
      runs: [[0, 3]],
    },
    {
      name: "holds below min until leaving the lower band",
      distances: [1.5, 0.9, 0.7, 0.9],
      debounce: 0,
      runs: [[0, 2]],
    },
    {
      name: "treats absence as a new off decision",
      distances: [1.5, Number.NaN, 2.2, 1.5],
      debounce: 0,
      runs: [
        [0, 1],
        [3, 4],
      ],
    },
    {
      name: "fills a one-frame gap after the hold expires",
      distances: [1.5, 2.2, 2.2, 2.2, 1.5, 2.2],
      debounce: 2,
      runs: [[0, 6]],
    },
  ])("$name", ({ distances, debounce, runs }) => {
    const options = { hysteresis: 0.2, debounce, window: 3 };
    expect(wholeRuns([Float32Array.from(distances)], distances.length, options)).toEqual([runs]);
  });
});
