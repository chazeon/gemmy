// Whether two values are the same: primitives by identity, arrays and plain objects by their entries. Used for the
// Tweakpane commits (a value the node already holds is no commit) and the config history (a config equal to the current
// one is no revision). Plain data only: a Map or a Date compares as an object with no keys.
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && sameValue(left[key], right[key]))
  );
}
