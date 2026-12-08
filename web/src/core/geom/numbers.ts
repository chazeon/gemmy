// Small numeric helpers the viewer shares.

// `value` kept within [low, high].
export function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}
