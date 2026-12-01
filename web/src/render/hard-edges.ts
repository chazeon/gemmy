// The hard edges of a polyhedron: the edges the live view and the SVG trace draw as lines. An edge is hard when one face
// meets it alone (a boundary), or when its two faces meet at more than HARD_EDGE_ANGLE_DEG. Pure: no DOM.
import { MathUtils } from "three";
import { vdot } from "../geom/vector";
import type { Topology, Vec3 } from "../types";
import { type Face, TRIANGLE_CORNERS, outwardFaces } from "./outward-faces";

// Polyhedron edges are drawn where the two faces on either side meet at more than this angle (degrees).
const HARD_EDGE_ANGLE_DEG = 1;

// One copy of each reversed pair of faces (the same three corners in either winding), so a two-sided polygon's fan is
// counted once: its diagonals then have two faces meeting flat, and its outline has one face each.
function oneCopyPerPair(faces: Face[]): Face[] {
  const seen = new Set<string>();
  return faces.filter((f) => {
    const key = [...f.idx].sort((a, b) => a - b).join(",");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// The hard edges of a polyhedron, each once, as pairs of its local corner indices. `faces` are its outward faces.
export function hardEdgeIndices(faces: Face[]): [number, number][] {
  const sides = new Map<string, { i: number; j: number; faces: Face[] }>();
  for (const f of oneCopyPerPair(faces)) {
    for (let e = 0; e < TRIANGLE_CORNERS; e++) {
      const i = f.idx[e];
      const j = f.idx[(e + 1) % TRIANGLE_CORNERS];
      const key = i < j ? `${i}-${j}` : `${j}-${i}`;
      if (!sides.has(key)) sides.set(key, { i, j, faces: [] });
      sides.get(key)!.faces.push(f);
    }
  }
  const sharpAngle = Math.cos(MathUtils.degToRad(HARD_EDGE_ANGLE_DEG));
  const edges: [number, number][] = [];
  for (const side of sides.values()) {
    const boundary = side.faces.length === 1;
    const sharp = !boundary && vdot(side.faces[0].normal, side.faces[1].normal) < sharpAngle;
    if (boundary || sharp) edges.push([side.i, side.j]);
  }
  return edges;
}

// The hard edges of a polyhedron, as pairs of points. `points` maps each of the topology's point ids to its position.
export function hardEdges(topology: Topology, points: Map<string, Vec3>): [Vec3, Vec3][] {
  const vertices = topology.point_ids.map((id) => points.get(id)!);
  const faces = outwardFaces(vertices, topology.faces);
  return hardEdgeIndices(faces).map(([i, j]): [Vec3, Vec3] => [vertices[i], vertices[j]]);
}
