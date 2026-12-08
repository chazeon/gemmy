// A typed array that grew: the same values in an array at least `needed` long (doubling, so growth by one is cheap).

type Typed = Int32Array | Float32Array | Float64Array | Uint8Array | Uint32Array;

export function grown<T extends Typed>(array: T, needed: number): T {
  const bigger = new (array.constructor as new (length: number) => T)(Math.max(needed, 2 * array.length));
  bigger.set(array);
  return bigger;
}
