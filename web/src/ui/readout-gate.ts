// The frame readout's pure rules (playback/presenter.ts holds the shown frame; react/player-bar.tsx draws it): while the
// head plays, the displayed frame changes at most every READOUT_INTERVAL_MS, so a number that changes thirty times a second
// can be read; paused, stepped, seeked or dragged, it shows the exact frame at once. While playing, the fast digits are
// muted (the last one at 1×, the last two at 2× and faster; none for a run of fewer than ten frames), and a digit that
// changed shows its old glyph fading in its slot.

export const READOUT_INTERVAL_MS = 160;

// The frame shown and the time it was last shown (ms). The time is stamped in place while the head is paused on the frame,
// so the presenter keeps one gate object for as long as the frame stays.
export interface ReadoutGate {
  readonly frame: number;
  at: number;
}

// The frame to show now: the head's frame when not playing (at once), else the last shown frame unless the interval has
// passed since it was shown. Paused on the frame already shown, the gate is the same object.
export function gateFrame(gate: ReadoutGate | null, frame: number, playing: boolean, now: number): ReadoutGate {
  if (!playing && gate !== null && gate.frame === frame) {
    gate.at = now;
    return gate;
  }
  if (!playing || gate === null || now - gate.at >= READOUT_INTERVAL_MS || now < gate.at) {
    return { frame, at: now };
  }
  return gate;
}

// The displayed frames of a sequence of samples, each sample {frame, playing, at}: the test's fake clock.
export function replayGate(samples: readonly { frame: number; playing: boolean; at: number }[]): number[] {
  const shown: number[] = [];
  let gate: ReadoutGate | null = null;
  for (const sample of samples) {
    gate = gateFrame(gate, sample.frame, sample.playing, sample.at);
    shown.push(gate.frame);
  }
  return shown;
}

// How many of the frame's last digits are muted: none when not playing or for a run under ten frames; one at 1×, two
// at 2× and faster.
export function mutedDigits(frameCount: number, speed: number, playing: boolean): number {
  if (!playing || frameCount < 10) return 0;
  return speed >= 2 ? 2 : 1;
}

// For each digit of the displayed frame, the glyph it replaced, when it changed while playing and the frame keeps its
// digit count; null where nothing changed (or not playing). The afterglow fades that old glyph in its slot.
export function replacedDigits(prev: string, next: string, playing: boolean): (string | null)[] {
  const changed = playing && prev.length === next.length;
  return [...next].map((digit, i) => (changed && prev[i] !== digit ? prev[i] : null));
}

// The frame zero-padded to the digits of the run's count (the estimate while reading), and how many of its leading digits
// are zeros: "0972" for frame 972 of 4001; the zeros are dim, so the number reads as 972. A fixed width keeps the stepper
// still while the frame changes.
export function padFrame(frame: number, frameCount: number): { text: string; zeros: number } {
  const digits = String(frameCount).length;
  const text = String(frame).padStart(digits, "0");
  return { text, zeros: text.length - String(frame).length };
}
