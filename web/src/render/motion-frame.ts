// The motion frame's pure core (docs/plans/motion.md §8 step 5): the instance matrices and the polyhedron vertices, written
// from one array of point positions. No DOM and no three.js meshes: animate.ts copies these buffers into the meshes
// scene/load.ts built.
import { type AliveTable, aliveOn } from "../compile/baked";
import type { Interval } from "../compile/connectivity";
import { type MotionCentroid, type MotionMap, pointPositions } from "../compile/motion";
import { pointIndexOf } from "../compile/point-index";
import { COORDS, X, Y, Z } from "../geom/axes";
import type { FrameArrays } from "../trajectory/coordinator";
import type { Scene } from "../types";
import { MATRIX_SIZE, unitLength, writeForm } from "./forms";
import { type GroupLayout, type Placement, layoutGroups, placementsOf, restingPositions } from "./placements";
import { type PolyhedronGroup, polyhedronGroups } from "./polyhedra";
import { TRIANGLE_CORNERS } from "./outward-faces";

// The scene's positions at rest, as the frame's float32 buffer, read once per scene and cached. scenePositions starts
// from it on every call, so it is never written to.
const restCache = new WeakMap<Scene, Float32Array>();
// The moved points of a motion map, before they are copied into the frame. It grows once to the map's size.
let movedScratch = new Float32Array(0);

// The matrices of one instanced group, as the mesh holds them (MATRIX_SIZE numbers per instance).
export interface GroupBuffer {
  count: number;
  matrices: Float32Array;
}

// A polyhedron with alive runs, as its ranges in one group's buffers: its vertices from firstVertex on, and its edge ends
// from firstEdgeEnd on. A polyhedron with no runs is always alive and has no entry here.
export interface GatedPolyhedron {
  runs: Interval[];
  firstVertex: number;
  vertexCount: number;
  firstEdgeEnd: number;
  edgeEndCount: number;
}

// One polyhedron group's vertices: the triangle soup's positions and normals, and the edges' ends. corners[v] and
// edgeCorners[e] are the scene points the vertices sit at, fixed at the rest positions. gated lists the polyhedra that
// have alive runs, in the group's order.
export interface PolyhedronBuffer {
  corners: Int32Array;
  edgeCorners: Int32Array;
  positions: Float32Array;
  normals: Float32Array;
  edges: Float32Array;
  gated: GatedPolyhedron[];
}

// Built once from the scene: it lists the placements (which points each instance follows and how), the instance groups and
// the polyhedra. update() then writes every buffer from one array of point positions, allocating nothing: the buffers are
// made here, and writeForm and the vertex loops only write into them.
export class MotionFrame {
  readonly instances: readonly Placement[];
  readonly groups: GroupBuffer[];
  readonly polyhedra: PolyhedronBuffer[];
  // The alive runs of each instance's owning atom or bond, in instances order; null for an always-alive instance (and
  // every instance when no alive table is given). Arrows have no owner and are always alive.
  private readonly instanceRuns: (Interval[] | null)[];
  // The length past which each instance's bond is hidden, in instances order (Infinity for an atom, an arrow, or a bond
  // with no limit). Only the page's frame-0 topology has limits (before its bake): there a bond to a diffusing atom
  // would otherwise stretch across the cell.
  private readonly breakLength: Float64Array;

  // The frame at rest: the buffers hold the scene's own positions, as the first draw shows them, with what is alive on
  // frame 0 drawn and the rest hidden. Without an alive table everything is always alive. `bondBreak` is each scene
  // bond's break length (compile/motion-rules.ts bondBreakLengths), or null for no limit. `polyhedra` is the scene's
  // polyhedronGroups, which the page has already made for the scene it shows; it is made here only when none is passed.
  constructor(
    scene: Scene,
    alive: AliveTable | null = null,
    bondBreak: Float64Array | null = null,
    polyhedra: PolyhedronGroup[] = polyhedronGroups(scene),
  ) {
    const placed = placementsOf(scene);
    this.instances = placed;
    this.instanceRuns = alive === null ? placed.map(() => null) : instanceRunsOf(scene, alive, placed);
    this.breakLength = breakLengthsOf(scene, bondBreak, placed);
    this.groups = layoutGroups(placed).map((g: GroupLayout) => ({
      count: g.count,
      matrices: new Float32Array(g.count * MATRIX_SIZE),
    }));
    this.polyhedra = polyhedra.map((g) => ({
      corners: Int32Array.from(g.corners),
      edgeCorners: Int32Array.from(g.edgeCorners),
      positions: new Float32Array(g.corners.length * COORDS),
      normals: new Float32Array(g.corners.length * COORDS),
      edges: new Float32Array(g.edgeCorners.length * COORDS),
      gated: gatedPolyhedra(g, alive),
    }));
    this.update(restingFrame(scene), 0);
  }

  // Whether instance i (an index into instances) is hidden on play head frame `frame` at `positions`: the rule update
  // writes by, and the SVG export's drawnScene applies to the same pieces.
  hidden(i: number, positions: Float32Array, frame: number): boolean {
    const p = this.instances[i];
    return pieceHidden(this.instanceRuns[i], frame, positions, p.points[0], p.points[1], this.breakLength[i]);
  }

  // Writes every buffer for the given positions (COORDS numbers per scene point, in scene.points order) on play head frame
  // `frame`. An instance whose owner is not alive on that frame gets a zero matrix; a polyhedron that is not alive has its
  // vertices and edge ends at its first corner and zero normals, so it draws nothing. Allocates nothing.
  update(positions: Float32Array, frame = 0): void {
    for (let i = 0; i < this.instances.length; i++) {
      const p = this.instances[i];
      const matrices = this.groups[p.group].matrices;
      if (this.hidden(i, positions, frame)) hideInstance(matrices, p.slot * MATRIX_SIZE);
      else writeForm(p.form, positions, matrices, p.slot * MATRIX_SIZE);
    }
    for (const poly of this.polyhedra) {
      writeCorners(poly.corners, positions, poly.positions);
      writeFaceNormals(poly.positions, poly.normals);
      writeCorners(poly.edgeCorners, positions, poly.edges);
      for (const gated of poly.gated) {
        if (!aliveOn(gated.runs, frame)) collapsePolyhedron(poly, gated, positions);
      }
    }
  }
}

// The break length of each placement's bond, Infinity for the rest (and for every placement without limits).
function breakLengthsOf(scene: Scene, bondBreak: Float64Array | null, placed: Placement[]): Float64Array {
  if (bondBreak === null) return new Float64Array(placed.length).fill(Number.POSITIVE_INFINITY);
  const bondIndex = new Map<object, number>(scene.primitives.bonds.map((bond, i) => [bond, i]));
  return Float64Array.from(placed, (p) =>
    p.bond === undefined ? Number.POSITIVE_INFINITY : bondBreak[bondIndex.get(p.bond)!],
  );
}

// Whether a piece is hidden on play head frame `frame`: its alive runs say it is not alive there (null runs: always alive),
// or it is a bond whose ends, scene points a and b, are farther apart than its break length (Infinity: no limit, and a and b
// are not read). MotionFrame.update and the SVG export's drawnScene both hide a piece with this, so they show the same pieces.
export function pieceHidden(
  runs: Interval[] | null,
  frame: number,
  positions: Float32Array,
  a: number,
  b: number,
  breakLength: number,
): boolean {
  if (runsHide(runs, frame)) return true;
  if (breakLength === Number.POSITIVE_INFINITY) return false;
  const pa = a * COORDS;
  const pb = b * COORDS;
  const dx = positions[pa] - positions[pb];
  const dy = positions[pa + 1] - positions[pb + 1];
  const dz = positions[pa + 2] - positions[pb + 2];
  return dx * dx + dy * dy + dz * dz > breakLength * breakLength;
}

// Whether alive runs hide a piece on frame `frame`: null runs are always alive.
export function runsHide(runs: Interval[] | null, frame: number): boolean {
  return runs !== null && !aliveOn(runs, frame);
}

// The alive runs of the atom or bond each placement belongs to, in placement order. An arrow has no owner and is always
// alive, so its entry is null, as is an atom or bond whose table entry is null. The primitives are found by identity (a
// placement holds the primitive itself), through maps built once.
function instanceRunsOf(scene: Scene, alive: AliveTable, placed: Placement[]): (Interval[] | null)[] {
  const atomIndex = new Map<object, number>(scene.primitives.atoms.map((atom, i) => [atom, i]));
  const bondIndex = new Map<object, number>(scene.primitives.bonds.map((bond, i) => [bond, i]));
  return placed.map((p) => {
    if (p.ref !== null) return alive.atoms[atomIndex.get(p.ref)!];
    if (p.bond !== undefined) return alive.bonds[bondIndex.get(p.bond)!];
    return null;
  });
}

// The polyhedra of one group that have alive runs, with their ranges in the group's buffers. The group's ranges and edge
// ranges list the polyhedra in the same order, one entry each.
function gatedPolyhedra(group: PolyhedronGroup, alive: AliveTable | null): GatedPolyhedron[] {
  if (alive === null) return [];
  const gated: GatedPolyhedron[] = [];
  group.ranges.forEach(([polyIndex, firstTriangle, triangleCount], k) => {
    const runs = alive.polyhedra[polyIndex];
    if (runs === null) return;
    const [, firstEdge, edgeCount] = group.edgeRanges[k];
    gated.push({
      runs,
      firstVertex: firstTriangle * TRIANGLE_CORNERS,
      vertexCount: triangleCount * TRIANGLE_CORNERS,
      firstEdgeEnd: firstEdge * EDGE_ENDS,
      edgeEndCount: edgeCount * EDGE_ENDS,
    });
  });
  return gated;
}

// Zeroes one instance's matrix: it draws nothing (a zero scale collapses it), and picking skips it.
function hideInstance(matrices: Float32Array, at: number): void {
  matrices.fill(0, at, at + MATRIX_SIZE);
}

// Puts a dead polyhedron's vertices and edge ends at its first corner's scene point, and zeroes its normals. The point is the
// first corner's position on this frame, so every vertex sits at one point and the polyhedron has no area to draw.
function collapsePolyhedron(poly: PolyhedronBuffer, gated: GatedPolyhedron, positions: Float32Array): void {
  const from = poly.corners[gated.firstVertex] * COORDS;
  for (let vertex = gated.firstVertex; vertex < gated.firstVertex + gated.vertexCount; vertex++) {
    for (let axis = 0; axis < COORDS; axis++) {
      poly.positions[vertex * COORDS + axis] = positions[from + axis];
      poly.normals[vertex * COORDS + axis] = 0;
    }
  }
  for (let end = gated.firstEdgeEnd; end < gated.firstEdgeEnd + gated.edgeEndCount; end++) {
    for (let axis = 0; axis < COORDS; axis++) poly.edges[end * COORDS + axis] = positions[from + axis];
  }
}

// An edge has two ends: two entries of edgeCorners and two vertices of edges.
const EDGE_ENDS = 2;

// The scene's positions at rest, as the float32 buffer the frame writes from. Cached per scene.
function restingFrame(scene: Scene): Float32Array {
  const cached = restCache.get(scene);
  if (cached) return cached;
  const rest = Float32Array.from(restingPositions(scene));
  restCache.set(scene, rest);
  return rest;
}

// Copies the positions of the corners' scene points into out, in corner order.
function writeCorners(corners: Int32Array, positions: Float32Array, out: Float32Array): void {
  for (let corner = 0; corner < corners.length; corner++) {
    const from = corners[corner] * COORDS;
    for (let axis = 0; axis < COORDS; axis++) out[corner * COORDS + axis] = positions[from + axis];
  }
}

// Gives every vertex of each triangle the triangle's unit normal: cross(B - A, C - A) for the corners A, B, C. This is the
// normal three.js computes for a non-indexed triangle, so a face keeps its own normal. Allocation-free: the cross product
// is written out, since geom/vector returns new arrays.
function writeFaceNormals(positions: Float32Array, normals: Float32Array): void {
  const triangleSize = TRIANGLE_CORNERS * COORDS;
  for (let first = 0; first < positions.length; first += triangleSize) {
    // Corner A is the triangle's first vertex, B the second and C the third: u = B - A and v = C - A.
    const b = first + COORDS;
    const c = first + 2 * COORDS;
    const ux = positions[b + X] - positions[first + X];
    const uy = positions[b + Y] - positions[first + Y];
    const uz = positions[b + Z] - positions[first + Z];
    const vx = positions[c + X] - positions[first + X];
    const vy = positions[c + Y] - positions[first + Y];
    const vz = positions[c + Z] - positions[first + Z];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const length = unitLength(Math.hypot(nx, ny, nz)); // a degenerate triangle keeps a zero normal
    for (let corner = 0; corner < TRIANGLE_CORNERS; corner++) {
      const at = first + corner * COORDS;
      normals[at + X] = nx / length;
      normals[at + Y] = ny / length;
      normals[at + Z] = nz / length;
    }
  }
}

// The scene as drawn on play head frame `frame` at `positions`: the atoms, bonds and polyhedra that pieceHidden and runsHide
// do not hide are kept, and every point is kept, so point indices still match positions. `alive` is the bake's table, or null
// before the bake (then every atom and polyhedron is alive, and a bond is hidden past its break length: `bondBreak`, each
// bond's, as the canvas's frame-0 topology has it). Read it, do not write it: the SVG export traces this scene.
export function drawnScene(
  scene: Scene,
  alive: AliveTable | null,
  frame: number,
  positions: Float32Array,
  bondBreak: Float64Array | null,
): Scene {
  const indexOf = pointIndexOf(scene);
  const { atoms, bonds, polyhedra, displacements } = scene.primitives;
  return {
    ...scene,
    primitives: {
      atoms: atoms.filter((_, k) => !runsHide(alive?.atoms[k] ?? null, frame)),
      bonds: bonds.filter(
        (bond, n) =>
          !pieceHidden(
            alive?.bonds[n] ?? null,
            frame,
            positions,
            indexOf.get(bond.a_point_id) as number,
            indexOf.get(bond.b_point_id) as number,
            bondBreak === null ? Number.POSITIVE_INFINITY : bondBreak[n],
          ),
      ),
      polyhedra: polyhedra.filter((_, n) => !runsHide(alive?.polyhedra[n] ?? null, frame)),
      displacements,
    },
  };
}

// The positions of every scene point at play head time t, written into out (COORDS numbers per point, scene.points order):
// the scene's own positions, with the points of the motion map overwritten by pointPositions, and each centroid placed at
// the mean of its members. Allocates nothing once the scratch has grown.
export function scenePositions(
  scene: Scene,
  map: MotionMap,
  frames: readonly FrameArrays[],
  t: number,
  out: Float32Array,
): void {
  out.set(restingFrame(scene));
  placeMovedPoints(out, map, frames, t);
  for (const centroid of map.centroids) placeCentroid(out, centroid);
}

// Overwrites the points of the motion map in out with their positions at time t.
function placeMovedPoints(out: Float32Array, map: MotionMap, frames: readonly FrameArrays[], t: number): void {
  const movedSize = map.points.length * COORDS;
  if (movedScratch.length < movedSize) movedScratch = new Float32Array(movedSize);
  pointPositions(map.points, frames, t, movedScratch);
  for (let k = 0; k < map.points.length; k++) {
    for (let axis = 0; axis < COORDS; axis++) {
      out[map.scenePoint[k] * COORDS + axis] = movedScratch[k * COORDS + axis];
    }
  }
}

// Sets a centroid to the mean of its members' positions in out, so it moves with them.
function placeCentroid(out: Float32Array, centroid: MotionCentroid): void {
  const at = centroid.point * COORDS;
  for (let axis = 0; axis < COORDS; axis++) {
    let sum = 0;
    for (const member of centroid.members) sum += out[member * COORDS + axis];
    out[at + axis] = sum / centroid.members.length;
  }
}
