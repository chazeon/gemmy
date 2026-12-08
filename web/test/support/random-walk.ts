// Test-only: a seeded generator, so every walk is the same on every run (mulberry32 for the uniforms, Box-Muller for the
// Gaussians). Its sequence differs from the pytest files' Python random.Random, so the walks differ; the assertions do not.
export interface Rng {
  uniform(low: number, high: number): number;
  gauss(sd: number): number;
}

export function seededRandom(seed: number): Rng {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    uniform: (low, high) => low + (high - low) * next(),
    gauss(sd) {
      const u = Math.max(next(), Number.EPSILON);
      return sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * next());
    },
  };
}

// Test-only: the unwrapped fractional coordinates of a random walk of `atoms` atoms in a cell, `frames` frames, each step a
// Gaussian of `step` cells per axis. `lattice` gives each frame's lattice (a function of the frame index).
export function fractionalWalk(
  seed: number,
  atoms: number,
  frames: number,
  step: number,
  lattice: (frame: number) => number[][],
  start: [number, number] = [0.0, 1.0],
): { lattice: number[][]; fractional: number[] }[] {
  const rng = seededRandom(seed);
  let position = Array.from({ length: 3 * atoms }, () => rng.uniform(start[0], start[1]));
  const out: { lattice: number[][]; fractional: number[] }[] = [];
  for (let f = 0; f < frames; f++) {
    out.push({ lattice: lattice(f), fractional: [...position] });
    position = position.map((x) => x + rng.gauss(step));
  }
  return out;
}
