// The three Cartesian axes, by name, and how a flat array of 3-vectors is read. Every flat buffer of points in the viewer
// (positions, fractional coordinates, cell rows, shifts) holds COORDS numbers per entry, x then y then z.
import type { Vec3 } from "../types";

export const COORDS = 3;
export const X = 0;
export const Y = 1;
export const Z = 2;

// Entry `index` of a flat array of 3-vectors, as a Vec3.
export function vec3At(flat: ArrayLike<number>, index: number): Vec3 {
  const at = index * COORDS;
  return [flat[at + X], flat[at + Y], flat[at + Z]];
}
