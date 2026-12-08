// A deep copy of plain data (objects, arrays, numbers, strings, booleans, null): the defaults a style or a rule starts from. It is
// several times faster than structuredClone, which the paint pass called for every record it resolved.
export function cloneJson<T>(value: T): T {
  if (typeof value !== "object" || value === null) return value;
  if (Array.isArray(value)) return value.map(cloneJson) as T;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) out[key] = cloneJson((value as Record<string, unknown>)[key]);
  return out as T;
}
