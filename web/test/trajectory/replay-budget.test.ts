import { expect, it } from "vitest";
import { residentFrameBytes } from "@/build/trajectory/gzip-resident";
import { REPLAY_BYTES, ReplayBudget, replayBytes } from "@/build/trajectory/replay-budget";

const MiB = 1024 * 1024;

it("lets a pending replay pass only when both a lane and its bytes are available", async () => {
  const gzipReplayBudget = new ReplayBudget(0);
  const take = (bytes: number) => gzipReplayBudget.reserve(bytes);
  const first = await take(900 * MiB);
  const second = await take(64 * MiB);
  const admitted: string[] = [];
  const pending = take(900 * MiB).then((release) => {
    admitted.push("large");
    return release;
  });
  await Promise.resolve();
  expect(admitted).toEqual([]);
  second();
  await Promise.resolve();
  expect(admitted).toEqual([]);
  first();
  (await pending)();
  expect(admitted).toEqual(["large"]);
});

it("shares two replay lanes and removes a canceled request from their queue", async () => {
  const gzipReplayBudget = new ReplayBudget(0);
  const bytes = replayBytes(100_000, 1, MiB);
  const first = await gzipReplayBudget.reserve(bytes);
  const second = await gzipReplayBudget.reserve(bytes);
  const cancel = new AbortController();
  const pending = gzipReplayBudget.reserve(bytes, cancel.signal);
  const queued = gzipReplayBudget.reserve(bytes);
  cancel.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  second();
  (await queued)();
  first();
});

it("evicts the farthest native frames when replay borrows the shared bytes", async () => {
  const frames = Array.from({ length: 7 }, (_, index) => ({
    index,
    cell: { lattice: new Float64Array(9), origin: new Float64Array(3) },
    rawPbc: [true, true, true] as const,
    positions: { fractions: new Float32Array(3), imageFlags: new Int32Array(3) },
    timestep: null,
  }));
  const budget = new ReplayBudget(residentFrameBytes(frames[0]));
  budget.resident.head = 4;
  budget.keep(frames);
  const threeFrames = (3 * budget.resident.bytes) / frames.length;
  const release = await budget.reserve(REPLAY_BYTES - threeFrames);
  try {
    expect(budget.resident.bytes).toBe(threeFrames);
    expect(budget.resident.has(3, 6)).toBe(true);
    expect(budget.resident.has(2, 3)).toBe(false);
    expect(budget.resident.has(6, 7)).toBe(false);
    budget.keep(frames);
    expect(budget.resident.read(3, 6)).toEqual(frames.slice(3, 6));
  } finally {
    release();
  }
  const allReplayBytes = await budget.reserve(budget.workLimit);
  try {
    expect(budget.resident.bytes).toBe(residentFrameBytes(frames[4]));
    expect(budget.resident.read(4, 5)).toEqual([frames[4]]);
  } finally {
    allReplayBytes();
  }
});

it("lets resident frames reach search while both cold replay lanes are busy", async () => {
  const budget = new ReplayBudget(0);
  const first = await budget.reserve(64 * MiB);
  const second = await budget.reserve(64 * MiB);
  let reached = false;
  const resident = budget.reserve(() => ({
    bytes: 4 * MiB,
    cold: false,
    start() {
      reached = true;
    },
  }));
  try {
    expect(reached).toBe(true);
  } finally {
    first();
    second();
    (await resident)();
  }
});
