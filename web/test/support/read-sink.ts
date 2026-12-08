// Test-only: a read's run sink (NativeSink, read-job.ts) that records what a read gives in the shape the read's tests count:
// frame 1 and each batch's frames as one "frames" message (each frame in its consumers' form, trajectoryFrame), a failure as an
// "error" message. The read's own messages ("index" and "done") go to the test's `post` as they always did.

import { type NativeSink } from "../../src/build/trajectory/read-job";
import { type TrajectoryFrame, trajectoryFrame } from "../../src/core/model/frames";

export type ReadMessage =
  | { kind: "index"; frames: number }
  | { kind: "frames"; frames: TrajectoryFrame[] }
  | { kind: "error"; message: string }
  | { kind: "done"; note: string | null };

// The sink that records into `post`. `onEnded` (optional) runs when the run's terminal reply is given, with the failure, so a
// test can count what was read up to it.
export function recordingSink(
  post: (message: ReadMessage) => void,
  onEnded?: (failure: string | null) => void,
): NativeSink {
  return {
    opened: (head) => post({ kind: "frames", frames: [trajectoryFrame(head)] }),
    frames: ({ frames }) => post({ kind: "frames", frames: frames.map(trajectoryFrame) }),
    installed: () => Promise.resolve(),
    ended: (failure) => {
      onEnded?.(failure);
      if (failure !== null) post({ kind: "error", message: failure });
      return Promise.resolve();
    },
  };
}
