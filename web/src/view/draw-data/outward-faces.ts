// The faces of a polyhedron wound outwards: each triangle's corners in the order whose normal points away from the
// polyhedron's center. The live view's soup and the hard edges both read them. Pure: no DOM.
import { shapeOf } from "@/core/geom/flatness";
import { meanOf, vcross, vdot, vsub, vunit } from "@/core/geom/vector";
import { type Vec3 } from "@/core/model/ids";

export const TRIANGLE_CORNERS = 3;

export interface Face {
  idx: [number, number, number]; // corner indices into the polyhedron's points, wound outwards
  normal: number[]; // the outward unit normal
}

// Does every face come with its reverse? src/gemmy/compile/polyhedra.py draws a flat polygon from both sides, so a
// two-sided topology says the compiler found it flat.
function isTwoSided(triangles: [number, number, number][]): boolean {
  const keys = new Set(triangles.map((f) => f.join(",")));
  return triangles.every(([i, j, k]) => keys.has([i, k, j].join(",")));
}

// The face with its corners in the given winding: the compiled one, or its reverse, whose normal is flipped with it.
function windFace(corners: [number, number, number], normal: number[], keepWinding: boolean): Face {
  if (keepWinding) return { idx: corners, normal };
  const [i, j, k] = corners;
  return { idx: [i, k, j], normal: normal.map((x) => -x) };
}

// Each triangle of a polyhedron, wound so its normal points away from the polyhedron's center. A flat polygon (see
// core/geom/flatness.ts) has no inside, so its compiled winding is kept, as is a two-sided topology's.
export function outwardFaces(vertices: Vec3[], triangles: [number, number, number][]): Face[] {
  const keepWinding = isTwoSided(triangles) || shapeOf(vertices).kind !== "space";
  const mid = meanOf(vertices);
  return triangles.map(([i, j, k]): Face => {
    const normal: number[] = vunit(vcross(vsub(vertices[j], vertices[i]), vsub(vertices[k], vertices[i])));
    const outwardness = vdot(normal, vsub(meanOf([vertices[i], vertices[j], vertices[k]]), mid));
    return windFace([i, j, k], normal, keepWinding || outwardness >= 0);
  });
}
