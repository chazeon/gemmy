import { expect, it } from "vitest";
import { tuneWorkerCount } from "@/build/motion/worker-rate";

it("keeps growing as throughput rises and stops at the memory ceiling", () => {
  const sizes: number[] = [];
  const sample = tuneWorkerCount({ initial: 5, limit: 7 }, (lanes) => sizes.push(lanes));
  sample(64, 0);
  sample(100, 1000);
  sample(112, 2000);
  sample(125, 3000);
  sample(140, 4000);
  expect(sizes).toEqual([6, 7]);
});

it("keeps the last useful width when the next lane does not improve throughput", () => {
  const sizes: number[] = [];
  const sample = tuneWorkerCount({ initial: 5, limit: 7 }, (lanes) => sizes.push(lanes));
  sample(64, 0);
  sample(100, 1000);
  sample(112, 2000);
  sample(113, 3000);
  sample(140, 4000);
  expect(sizes).toEqual([6, 7, 6]);
});

it("waits for a full sample before starting a trial", () => {
  const sizes: number[] = [];
  const sample = tuneWorkerCount({ initial: 5, limit: 6, windowMs: 500 }, (lanes) => sizes.push(lanes));
  sample(64, 0);
  sample(20, 450);
  sample(10, 525);
  expect(sizes).toEqual([]);
  sample(60, 550);
  expect(sizes).toEqual([6]);
});
