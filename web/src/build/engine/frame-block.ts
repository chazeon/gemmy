// The block phase is stable across new dense tables and spreads neighboring centers across the window.
export function hullBlockPhase(center: number, rule: number, window: number): number {
  const hash = (Math.imul(center, 0x9e3779b1) ^ Math.imul(rule, 0x85ebca77)) >>> 0;
  return hash % window;
}

export function blockStart(frame: number, window: number, phase: number): number {
  return window === Infinity ? 0 : phase + window * Math.floor((frame - phase) / window);
}
