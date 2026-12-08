// Fan the convex hull's nearly coplanar faces from their lowest atom index.
import { vcross, vdot, vsub, vunit } from "@/core/geom/vector";
import { type Vec3 } from "@/core/model/ids";

export type Triangle = [number, number, number];

// Same angle as the outline in view/draw-data/hard-edges.ts.
export const HARD_EDGE_ANGLE_DEG = 1;
export const HARD_EDGE_COS = Math.cos((HARD_EDGE_ANGLE_DEG * Math.PI) / 180);

export function canonicalFaces(points: Vec3[], faces: Triangle[], atoms?: readonly number[]): Triangle[] {
  if (faces.length < 2) return faces;
  const normals = faces.map(([a, b, c]) => vunit(vcross(vsub(points[b], points[a]), vsub(points[c], points[a]))));
  const owners = points.map(() => new Map<number, number>());
  faces.forEach((face, index) => {
    for (const [a, b] of sidesOf(face)) owners[a].set(b, index);
  });
  const adjacent: number[][] = faces.map(() => []);
  faces.forEach((face, first) => {
    for (const [a, b] of sidesOf(face)) {
      const second = owners[b].get(a);
      if (second !== undefined && second > first && vdot(normals[first], normals[second]) > HARD_EDGE_COS) {
        adjacent[first].push(second);
        adjacent[second].push(first);
      }
    }
  });
  return connectedFaces(adjacent).flatMap((group) => {
    if (group.size === 1) return [faces[group.values().next().value!]];
    const boundary = [...group].flatMap((face) =>
      sidesOf(faces[face]).filter(([a, b]) => {
        const neighbor = owners[b].get(a);
        return neighbor === undefined || !group.has(neighbor);
      }),
    );
    return fanOf(boundary, atoms) ?? [...group].map((face) => faces[face]);
  });
}

function sidesOf([a, b, c]: Triangle): [number, number][] {
  return [
    [a, b],
    [b, c],
    [c, a],
  ];
}

function connectedFaces(adjacent: number[][]): Set<number>[] {
  const seen = new Set<number>();
  const groups: Set<number>[] = [];
  for (let first = 0; first < adjacent.length; first++) {
    if (seen.has(first)) continue;
    const group = new Set([first]);
    seen.add(first);
    for (const face of group) {
      for (const neighbor of adjacent[face]) {
        if (seen.has(neighbor)) continue;
        group.add(neighbor);
        seen.add(neighbor);
      }
    }
    groups.push(group);
  }
  return groups;
}

function fanOf(sides: [number, number][], atoms?: readonly number[]): Triangle[] | undefined {
  // A soft-edge component can wrap around a finely faceted hull. A polygon needs one boundary.
  const next = new Map(sides);
  if (sides.length === 0 || next.size !== sides.length) return undefined;
  let first = sides[0][0];
  for (const corner of next.keys()) {
    const rank = atoms === undefined ? corner : atoms[corner];
    const lowest = atoms === undefined ? first : atoms[first];
    if (rank < lowest || (rank === lowest && corner < first)) first = corner;
  }
  const corners = [first];
  for (let corner = next.get(first)!; corner !== first; corner = next.get(corner)!) corners.push(corner);
  if (corners.length !== sides.length) return undefined;
  return corners.slice(1, -1).map((corner, i) => [first, corner, corners[i + 2]]);
}

// Whether two face lists are the same oriented set. The hull's order of its triangles is not part of the set: quickhull
// may list the same triangles in another order when the coordinates change by rounding.
export function sameFaces(a: readonly Triangle[], b: readonly Triangle[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  // The oriented triples have a unique rotation beginning at their smallest vertex.
  for (const face of a) {
    const [i, j, k] = face;
    if (
      !b.some(
        ([x, y, z]) =>
          (i === x && j === y && k === z) || (i === y && j === z && k === x) || (i === z && j === x && k === y),
      )
    )
      return false;
  }
  return true;
}
