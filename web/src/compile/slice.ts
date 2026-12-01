// The scans that read every atom on every frame of a trajectory are written as generators that yield between frames (Steps).
// runNow runs one to its end at once (the compile, the tests); the page runs them in slices (ui/sliced-run.ts).

// A computation that yields between its steps and returns its result.
export type Steps<T> = Generator<void, T, void>;

// Runs the steps to their end.
export function runNow<T>(steps: Steps<T>): T {
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}
