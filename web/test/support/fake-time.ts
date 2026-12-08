import { vi } from "vitest";

// Test-only: runs a promise whose code waits on fake timers. The timers fire as the promise is settled: each step moves
// the fake clock 1 ms and lets the microtasks run, so the order of the waits is the order of the clock, with no real wait.
export async function settle<T>(promise: Promise<T>, limit = 10000): Promise<T> {
  let done = false;
  promise.then(
    () => {
      done = true;
    },
    () => {
      done = true;
    },
  );
  for (let step = 0; step < limit && !done; step++) {
    await vi.advanceTimersByTimeAsync(1);
  }
  return promise;
}
