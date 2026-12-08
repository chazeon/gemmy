// The distance bounds shared by the drawing and link machines (R54.1). Round the widened bounds after computing
// them from the original rule, so comparisons are between Float32 values.

export interface MachineOptions {
  hysteresis: number;
  debounce: number;
  window: number;
  beginsFile?: boolean;
}

// A machine's four bounds, each rounded to Float32 the way the distances are.
export interface Band {
  min: number;
  max: number;
  low: number;
  high: number;
}

export function bandOf(window: { min: number; max: number }, hysteresis: number): Band {
  return {
    min: Math.fround(window.min),
    max: Math.fround(window.max),
    low: Math.fround(window.min / (1 + hysteresis)),
    high: Math.fround(window.max * (1 + hysteresis)),
  };
}

// Off decisions and absent starts have infinite age. A band frame inherits an on decision only
// while that decision is within the inclusive W-frame window.
export function windowedHold(starts: boolean, onAge: number, window: number): boolean {
  return starts || onAge < window;
}
