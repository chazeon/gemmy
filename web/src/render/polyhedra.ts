// The polyhedra of a scene as one triangle soup per material: the flat faces wound outwards, their hard edges, and the scene
// points each vertex and edge end sits at, so render/motion-frame.ts can move them with the points. Pure: no DOM.
import { pointIndexOf } from "../compile/point-index";
import { vec3At } from "../geom/axes";
import type { Scene, Topology, Vec3 } from "../types";
import { hardEdgeIndices } from "./hard-edges";
import { type Face, outwardFaces } from "./outward-faces";

// All polyhedra of one material as one triangle soup. `owner` gives, per triangle, the index of its polyhedron, and
// `ranges` lists [polyhedron index, first triangle, triangle count] for each polyhedron, in order, and `edgeRanges` the same
// for its edges: [polyhedron index, first edge, edge count]. `corners` gives, per vertex of `positions`, the scene point it
// is at, and `edgeCorners` the same for the two ends of each edge (edge e has its ends at 2e and 2e + 1).
export interface PolyhedronGroup {
  material: string;
  positions: number[];
  edges: number[];
  owner: number[];
  ranges: [number, number, number][];
  edgeRanges: [number, number, number][];
  corners: number[];
  edgeCorners: number[];
}

// All polyhedra of one material as one triangle soup: flat faces wound outwards, plus their hard edges as line
// segments. The vertices are at `positions` (COORDS numbers per point, scene.points order), or at the scene's own positions
// when it is null.
export function polyhedronGroups(data: Scene, positions: ArrayLike<number> | null = null): PolyhedronGroup[] {
  const indexOf = pointIndexOf(data);
  const topologies = new Map<string, Topology>(data.topologies.map((t) => [t.id, t]));
  const groups = new Map<string, PolyhedronGroup>();
  data.primitives.polyhedra.forEach((poly, polyIndex) => {
    const topology = topologies.get(poly.topology_id)!;
    const vertices = topology.point_ids.map((id) => positionAt(data, positions, indexOf.get(id)!));
    const group = polyhedronGroupFor(groups, poly.material_id);
    const first = group.owner.length;
    const faces = outwardFaces(vertices, topology.faces);
    addFaces(group, faces, vertices, polyIndex, topology.point_ids, indexOf);
    const firstEdge = group.edgeCorners.length / 2;
    const edges = hardEdgeIndices(faces);
    for (const [i, j] of edges) {
      group.edges.push(...vertices[i], ...vertices[j]);
      group.edgeCorners.push(indexOf.get(topology.point_ids[i])!, indexOf.get(topology.point_ids[j])!);
    }
    group.ranges.push([polyIndex, first, faces.length]);
    group.edgeRanges.push([polyIndex, firstEdge, edges.length]);
  });
  return [...groups.values()];
}

// The position of scene point p: at `positions` (COORDS numbers per point), or the scene's own when that is null.
export function positionAt(data: Scene, positions: ArrayLike<number> | null, p: number): Vec3 {
  return positions === null ? data.points[p].position : vec3At(positions, p);
}

function polyhedronGroupFor(groups: Map<string, PolyhedronGroup>, material: string): PolyhedronGroup {
  let group = groups.get(material);
  if (!group) {
    group = {
      material,
      positions: [],
      edges: [],
      owner: [],
      ranges: [],
      edgeRanges: [],
      corners: [],
      edgeCorners: [],
    };
    groups.set(material, group);
  }
  return group;
}

// Adds the triangles of a polyhedron: their corners, their scene points and the polyhedron they belong to.
function addFaces(
  group: PolyhedronGroup,
  faces: Face[],
  vertices: Vec3[],
  polyIndex: number,
  ids: string[],
  indexOf: Map<string, number>,
): void {
  for (const f of faces) {
    const [i, j, k] = f.idx;
    group.positions.push(...vertices[i], ...vertices[j], ...vertices[k]);
    group.corners.push(indexOf.get(ids[i])!, indexOf.get(ids[j])!, indexOf.get(ids[k])!);
    group.owner.push(polyIndex);
  }
}
