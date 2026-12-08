// A strictly supporting triangulation stays the convex hull while its oriented tetrahedra keep their signs.
// The certificate bounds the change of each determinant by expanding det(u + du, v + dv, w + dw).

import { HARD_EDGE_COS, type Triangle } from "@/build/rules/canonical-faces";
import { FLAT_TOLERANCE } from "@/core/geom/flatness";
import { vcross, vdot, vsub, vunit } from "@/core/geom/vector";
import { type Vec3 } from "@/core/model/ids";

export interface HullMotion {
  points: readonly Vec3[];
  radius: number;
}

export function certifiedMotion(points: Vec3[], faces: readonly Triangle[]): HullMotion {
  if (points.length < 4 || faces.length < 4) return { points, radius: 0 };
  let diameter = 0;
  let coordinateScale = 0;
  for (const p of points) {
    coordinateScale = Math.max(coordinateScale, Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2]));
    for (const q of points) {
      const delta = vsub(p, q);
      diameter = Math.max(diameter, Math.sqrt(vdot(delta, delta)));
    }
  }
  const normals: number[][] = [];
  let minimum = Infinity;
  let volume = 0;
  for (const [i, j, k] of faces) {
    const a = points[i];
    const normal = vcross(vsub(points[j], a), vsub(points[k], a));
    normals.push(normal);
    for (let l = 0; l < points.length; l++) {
      if (l === i || l === j || l === k) continue;
      const distance = -vdot(normal, vsub(points[l], a));
      minimum = Math.min(minimum, distance);
      volume = Math.max(volume, distance);
    }
  }
  // For movement r <= D/8, the determinant changes by less than 8rD². Leave room for QuickHull's
  // distance tolerance and require a tetrahedron too large for all four vertices to fit near one plane.
  const square = diameter * diameter;
  const roundoff = 128 * Number.EPSILON * coordinateScale * square;
  const flatness = 16 * FLAT_TOLERANCE * square * diameter;
  const radius = Math.max(
    0,
    Math.min(diameter / 8, (minimum - roundoff) / (8 * square), (volume - flatness) / (8 * square)),
  );
  return {
    points,
    radius: radius === 0 ? 0 : Math.min(radius, hardEdgeRadius(points.length, { faces, normals }, diameter)),
  };
}

function hardEdgeRadius(
  count: number,
  { faces, normals }: { faces: readonly Triangle[]; normals: number[][] },
  diameter: number,
): number {
  const owners = Array.from({ length: count }, () => new Map<number, number>());
  const units = normals.map(vunit);
  const areas = normals.map((normal) => Math.hypot(...normal));
  let radius = Infinity;
  for (const [face, corners] of faces.entries()) {
    for (let i = 0; i < corners.length; i++) {
      const a = corners[i];
      const b = corners[(i + 1) % corners.length];
      const neighbor = owners[b].get(a);
      if (neighbor !== undefined) {
        // A displacement r <= D/8 changes a unit normal by at most 9Dr / twice-area.
        // Certify only hard edges, leaving slack at the angle threshold.
        const margin = HARD_EDGE_COS - vdot(units[face], units[neighbor]);
        if (margin <= 0) return 0;
        const scale = 10 * diameter * (1 / areas[face] + 1 / areas[neighbor]);
        radius = Math.min(radius, margin / scale);
      }
      owners[a].set(b, face);
    }
  }
  return radius;
}

export function withinMotion(points: readonly Vec3[], motion: HullMotion | null): boolean {
  if (motion === null) return false;
  // Chebyshev bound on Euclidean movement. Identical positions also cover planar and degenerate hulls.
  const axis = motion.radius / 2;
  for (let i = 0; i < points.length; i++) {
    const [x, y, z] = points[i];
    const [a, b, c] = motion.points[i];
    if (!(Math.abs(x - a) <= axis && Math.abs(y - b) <= axis && Math.abs(z - c) <= axis)) return false;
  }
  return true;
}
