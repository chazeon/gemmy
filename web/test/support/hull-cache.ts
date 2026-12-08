// The polyhedron topology cache (docs/plans/motion.md §5.3). The hull faces of a polyhedron are kept from frame to frame
// while its ligands stay the same and the old triangles still hold for the moved points. Quickhull is the costly part of
// a bake, so a polyhedron whose faces still hold keeps them, and only its vertices move. Not wired into the app yet
// (docs/plans/motion.md §8, step 7).

import { type Triangle } from "@/build/rules/canonical-faces";
import { convexHullFaces } from "@/build/rules/hull";
import { FLAT_TOLERANCE, shapeOf } from "@/core/geom/flatness";
import { meanOf, type Vec, vcross, vdot, vsub } from "@/core/geom/vector";
import { type Vec3 } from "@/core/model/ids";

// The length of a vector: the square root of its dot product with itself.
const vlength = (a: Vec): number => Math.sqrt(vdot(a, a));

// A solid needs four corners that are not in one plane (fewer, or all in a plane, has no solid hull to keep).
const MIN_SOLID_CORNERS = 4;

// A face whose cross product is no longer than this, relative to the radius squared, has no plane to test: it is not
// kept. The same relative scale as the flatness test (FLAT_TOLERANCE).
const DEGENERATE_FACE_AREA = FLAT_TOLERANCE;

// How far a point may sit outside a cached face's plane, relative to the mean radius (see faceHolds). The value is the
// flatness scale, and it is kept as it is: it is a visual choice, not a correctness one, to loosen it.
const FACE_TOLERANCE = FLAT_TOLERANCE;

// The mean distance of the points from their centroid: the scale that FACE_TOLERANCE and DEGENERATE_FACE_AREA are
// relative to.
function meanRadius(points: readonly Vec3[]): number {
  const centroid = meanOf(points);
  return points.reduce((sum, p) => sum + vlength(vsub(p, centroid)), 0) / points.length;
}

// Does the face keep every point on its inner side? convexHullFaces winds each triangle outwards, so the cross product
// of its edges points away from the solid: a point beyond the face is positive along that normal. A face that indexes
// past the points was built for other points, so it does not hold.
// The tolerance is tight on purpose. Rounding in the positions sits far below it, and a looser value would keep a face
// that a point has pushed slightly past, so the cached faces would stop being the convex hull of the moved points.
function faceHolds(points: readonly Vec3[], face: Triangle, radius: number): boolean {
  if (face.some((index) => index >= points.length)) return false;
  const [a, b, c] = face.map((index) => points[index]);
  const normal = vcross(vsub(b, a), vsub(c, a));
  const normalLength = vlength(normal);
  if (normalLength <= DEGENERATE_FACE_AREA * radius * radius) return false;
  const tolerance = FACE_TOLERANCE * radius * normalLength;
  return points.every((p) => vdot(normal, vsub(p, a)) <= tolerance);
}

// Are these faces still the convex hull of these points? Every face must keep every point on its inner side, within the
// tolerance of its plane. A flat cloud (one plane or one line) is never kept: its faces come from convexHullFaces' flat
// rule, which is cheap, and a plane's polygon has no inner side to test, so it is always rebuilt.
export function facesStillValid(points: readonly Vec3[], faces: readonly Triangle[]): boolean {
  return shapeOf(points).kind === "space" && facesHold(points, faces);
}

// The faces hold on these points, with no shape check: the caller has found the cloud solid.
function facesHold(points: readonly Vec3[], faces: readonly Triangle[]): boolean {
  if (points.length < MIN_SOLID_CORNERS || faces.length === 0) return false;
  const radius = meanRadius(points);
  return faces.every((face) => faceHolds(points, face, radius));
}

// The faces of each polyhedron, by an id the caller assigns: one id per (center, ligand set) lifetime, so a ligand
// joining or leaving is a new id. The caller keeps the ligand order fixed for that lifetime, since the faces index the
// points by position. A change in the point count makes the cached faces fail faceHolds, so they are built again. A
// polyhedron asked for in a frame keeps its faces; sweep() forgets the rest, so the cache does not grow without end. The
// faces it returns are shared with the cache: the caller must not change them.
export class HullCache {
  // Each polyhedron's faces, and whether they were built from a solid hull: a planar polygon never serves a solid.
  private readonly entries = new Map<number, { faces: Triangle[]; solid: boolean }>();
  private readonly asked = new Set<number>();
  // Per call: built (the id was not cached), invalidated (cached, but its faces no longer hold for these points) or
  // reused (the cached faces were used). Counted since construction.
  readonly stats = { built: 0, invalidated: 0, reused: 0 };

  // The hull faces of `points` for the polyhedron `id`.
  faces(id: number, points: readonly Vec3[]): Triangle[] {
    this.asked.add(id);
    const solid = shapeOf(points).kind === "space";
    const cached = this.entries.get(id);
    if (cached === undefined) return this.build(id, points, solid, "built");
    if (cached.solid && solid && facesHold(points, cached.faces)) {
      this.stats.reused += 1;
      return cached.faces;
    }
    return this.build(id, points, solid, "invalidated");
  }

  // Forgets the polyhedra not asked for since the last sweep. Call it once per frame, after asking for all of them.
  sweep(): void {
    for (const id of this.entries.keys()) {
      if (!this.asked.has(id)) this.entries.delete(id);
    }
    this.asked.clear();
  }

  private build(id: number, points: readonly Vec3[], solid: boolean, reason: "built" | "invalidated"): Triangle[] {
    // convexHullFaces takes a mutable Vec3[] (its helpers are typed so), so the points are copied. The copy runs only
    // when faces are built, beside quickhull, not on the reuse path.
    const faces = convexHullFaces([...points]);
    this.entries.set(id, { faces, solid });
    this.stats[reason] += 1;
    return faces;
  }
}
