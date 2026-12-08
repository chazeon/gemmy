import { type ReadHold } from "@/build/motion/protocol";
import { type NativeSink, type ReadInput } from "@/build/trajectory/read-job";

export function readCheckpoint(at: ReadHold, released: Promise<void>, sink: NativeSink): ReadInput["checkpoint"] {
  let held = false;
  return async (stage, frames, flush) => {
    if (held || stage !== at) return;
    held = true;
    if (stage === "after") {
      await flush();
      await sink.installed(frames);
    }
    await released;
  };
}

export function frameInstallGate() {
  let frames = 0;
  let waiting: { through: number; resolve: () => void }[] = [];
  return {
    advance(through: number): void {
      frames = Math.max(frames, through);
      waiting = waiting.filter(({ through: target, resolve }) => {
        if (target > frames) return true;
        resolve();
        return false;
      });
    },
    wait(through: number): Promise<void> {
      if (frames >= through) return Promise.resolve();
      return new Promise((resolve) => waiting.push({ through, resolve }));
    },
  };
}
