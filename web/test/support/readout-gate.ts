// Test-only (the frame readout): the displayed frames of a sequence of samples, each sample {frame, playing, at}, run through
// the gate (view/playback/readout-gate.ts gateFrame) in order, on the test's fake clock.
import { gateFrame, type ReadoutGate } from "@/view/playback/readout-gate";

export function replayGate(samples: readonly { frame: number; playing: boolean; at: number }[]): number[] {
  const shown: number[] = [];
  let gate: ReadoutGate | null = null;
  for (const sample of samples) {
    gate = gateFrame(gate, sample.frame, sample.playing, sample.at);
    shown.push(gate.frame);
  }
  return shown;
}
