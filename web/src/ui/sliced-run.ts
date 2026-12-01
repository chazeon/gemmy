// Runs a stepped computation (compile/slice.ts Steps) on the page in slices, giving the browser back every SLICE_MS so that a
// long scan never blocks the main thread.
import type { Steps } from "../compile/slice";

// How long the page runs a scan before it gives the browser back.
export const SLICE_MS = 8;

// Gives the browser back, once: a message to ourselves, which the browser delivers after the timers, input and rendering that
// are already waiting. (scheduler.yield() continues first among the tasks of its priority and so starves the page's timers.)
export function yieldToBrowser(): Promise<void> {
  return new Promise((resume) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resume();
    };
    channel.port2.postMessage(null);
  });
}

// Runs the steps in slices of SLICE_MS. After each yield to the browser `wanted` says whether the result is still wanted: a
// newer run has replaced this one, or its session ended. When it is not, the run stops there and the result is null.
export async function runSliced<T>(steps: Steps<T>, wanted: () => boolean): Promise<T | null> {
  let sliceStart = performance.now();
  let step = steps.next();
  while (!step.done) {
    if (performance.now() - sliceStart >= SLICE_MS) {
      await yieldToBrowser();
      if (!wanted()) return null;
      sliceStart = performance.now();
    }
    step = steps.next();
  }
  return step.value;
}
