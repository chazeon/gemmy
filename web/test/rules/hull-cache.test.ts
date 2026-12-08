// The polyhedron topology cache (web/src/build/compile/hull-cache.ts, docs/plans/motion.md §5.3): facesStillValid on hand-worked
// clouds, and HullCache over scripted frames. Faces the cache reuses must be a valid hull of the moved points; faces a
// moved vertex has pushed outside are invalidated and built again; a flat cloud is never reused; sweep forgets a
// polyhedron that was not asked for.
import { describe, expect, it } from "vitest";
import { type Triangle } from "@/build/rules/canonical-faces";
import { convexHullFaces } from "@/build/rules/hull";
import { type Vec3 } from "@/core/model/ids";
import { facesStillValid, HullCache } from "../support/hull-cache";
import { type Rng, seededRandom } from "../support/random-walk";

// Octahedron corners on the axes (+x, +y, -x, -y, +z, -z): eight triangular faces, one per sign triple of the axes.
const OCTAHEDRON: Vec3[] = [
  [1.0, 0.0, 0.0],
  [0.0, 1.0, 0.0],
  [-1.0, 0.0, 0.0],
  [0.0, -1.0, 0.0],
  [0.0, 0.0, 1.0],
  [0.0, 0.0, -1.0],
];
const OCTAHEDRON_FACES = 8;
// A square in the plane z = 0: flat, so its faces are never reused.
const SQUARE: Vec3[] = [
  [1.0, 0.0, 0.0],
  [0.0, 1.0, 0.0],
  [-1.0, 0.0, 0.0],
  [0.0, -1.0, 0.0],
];
// The octahedron with corner -y moved to (1, 1, 0.5). That corner is at x + y + z = 2.5 on the outer side of the face
// +x+y+z, whose plane is x + y + z = 1, so that face no longer holds and the cached faces are invalid.
const TWISTED: Vec3[] = [
  [1.0, 0.0, 0.0],
  [0.0, 1.0, 0.0],
  [-1.0, 0.0, 0.0],
  [1.0, 1.0, 0.5],
  [0.0, 0.0, 1.0],
  [0.0, 0.0, -1.0],
];
// Cube corners: 0 to 3 are the top square (z = 1) in order, 4 to 7 the bottom square below them.
const CUBE: Vec3[] = [
  [1.0, 1.0, 1.0],
  [-1.0, 1.0, 1.0],
  [-1.0, -1.0, 1.0],
  [1.0, -1.0, 1.0],
  [1.0, 1.0, -1.0],
  [-1.0, 1.0, -1.0],
  [-1.0, -1.0, -1.0],
  [1.0, -1.0, -1.0],
];
// The cube with top corner 0 dipped to z = 0.8. Its top quad is now folded: the diagonal 0-2 (faces [0,1,2], [0,2,3])
// has corner 3 outside its face [0,1,2], so it is reflex; the diagonal 1-3 (faces [1,2,3], [1,3,0]) is the valid one.
const CUBE_DIPPED: Vec3[] = [[1.0, 1.0, 0.8], ...CUBE.slice(1)];
const JITTER = 1e-3; // far below the octahedron's size and below the distance that moves a vertex past a face

// Four points in the plane z = 0: the triangle (0, 0), (2, 0), (0, 2) with (0.5, 0.5) inside it, a flat hull. Its last
// point moves to z = -1, and the cloud is a tetrahedron: a solid with four faces.
const FLAT_CLOUD: Vec3[] = [
  [0.0, 0.0, 0.0],
  [2.0, 0.0, 0.0],
  [0.0, 2.0, 0.0],
  [0.5, 0.5, 0.0],
];
const SOLID_CLOUD: Vec3[] = [
  [0.0, 0.0, 0.0],
  [2.0, 0.0, 0.0],
  [0.0, 2.0, 0.0],
  [0.5, 0.5, -1.0],
];

const DIAGONAL_02: Triangle[] = [
  [0, 1, 2],
  [0, 2, 3],
];
const DIAGONAL_13: Triangle[] = [
  [1, 2, 3],
  [1, 3, 0],
];

// One polyhedron of one frame: its id (one per center and ligand set) and its points, in the order the faces index them.
interface CachedPolyhedron {
  key: number;
  points: Vec3[];
}

interface FrameTrace {
  faces: Triangle[][];
  built: number;
  invalidated: number;
  reused: number;
}

// Runs one cache over scripted frames: each frame asks for its polyhedra in order, then sweeps. Returns, per frame, the
// faces of each polyhedron and how its calls were built, invalidated and reused.
function traceHullCache(frames: CachedPolyhedron[][]): FrameTrace[] {
  const cache = new HullCache();
  return frames.map((polyhedra) => {
    const before = { ...cache.stats };
    const faces = polyhedra.map(({ key, points }) => cache.faces(key, points));
    cache.sweep();
    return {
      faces,
      built: cache.stats.built - before.built,
      invalidated: cache.stats.invalidated - before.invalidated,
      reused: cache.stats.reused - before.reused,
    };
  });
}

function jittered(points: Vec3[], rng: Rng, amount: number): Vec3[] {
  return points.map((point) => point.map((coordinate) => coordinate + rng.uniform(-amount, amount)) as Vec3);
}

// The triangles in a fixed order. A triangle is rotated to start at its lowest index, which keeps its winding (a
// rotation is the same triangle, the same way round); the order of the list does not matter.
function canonical(faces: Triangle[]): Triangle[] {
  const rotated = faces.map((face) => {
    const start = face.indexOf(Math.min(...face));
    return [...face.slice(start), ...face.slice(0, start)] as Triangle;
  });
  return rotated.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
}

// The cube's hull faces with the top quad split along the given diagonal. The side faces come from the hull; the two
// top triangles are replaced. Both top triangles wind outwards (+z), as convexHullFaces does.
function cubeWithDiagonal(corners: Triangle[]): Triangle[] {
  const top = new Set([0, 1, 2, 3]);
  const sides = convexHullFaces(CUBE).filter((face) => !face.every((index) => top.has(index)));
  expect(sides).toHaveLength(10); // a cube has twelve triangles: two per face, and two of them top
  return [...sides, ...corners];
}

const setOf = (face: Triangle) => [...new Set(face)].sort((a, b) => a - b).join(",");

describe("hull cache", () => {
  it("a jittered octahedron reuses its faces", () => {
    const rng = seededRandom(7);
    const clouds = [OCTAHEDRON, ...Array.from({ length: 4 }, () => jittered(OCTAHEDRON, rng, JITTER))];
    const trace = traceHullCache(clouds.map((cloud) => [{ key: 0, points: cloud }]));
    expect([trace[0].built, trace[0].reused]).toEqual([1, 0]);
    for (const frame of trace.slice(1)) {
      expect([frame.reused, frame.built, frame.invalidated]).toEqual([1, 0, 0]);
    }
    // The octahedron's points are not coplanar within any face's tolerance, so the reused faces equal convexHullFaces'
    // faces for the same points, triangle for triangle.
    clouds.forEach((cloud, index) => {
      const faces = trace[index].faces[0];
      expect(faces).toHaveLength(OCTAHEDRON_FACES);
      expect(canonical(faces)).toEqual(canonical(convexHullFaces(cloud)));
    });
  });

  it("a twisted octahedron is invalidated and built again", () => {
    const faces = traceHullCache([[{ key: 0, points: OCTAHEDRON }]])[0].faces[0];
    expect(facesStillValid(TWISTED, faces)).toBe(false);
    const trace = traceHullCache([[{ key: 0, points: OCTAHEDRON }], [{ key: 0, points: TWISTED }]]);
    expect([trace[1].reused, trace[1].built, trace[1].invalidated]).toEqual([0, 0, 1]);
    expect(facesStillValid(TWISTED, trace[1].faces[0])).toBe(true);
  });

  it("a new key is built", () => {
    // A ligand joining or leaving gives a new id, so the same points under a new id are built again.
    const trace = traceHullCache([[{ key: 0, points: OCTAHEDRON }], [{ key: 1, points: OCTAHEDRON }]]);
    expect([trace[1].reused, trace[1].built, trace[1].invalidated]).toEqual([0, 1, 0]);
  });

  it("a points length mismatch is invalidated", () => {
    // The cached faces index up to 5; a cloud of five points cannot be indexed by them, so it is built again.
    const five = OCTAHEDRON.slice(0, 5);
    const trace = traceHullCache([[{ key: 0, points: OCTAHEDRON }], [{ key: 0, points: five }]]);
    expect([trace[1].reused, trace[1].built, trace[1].invalidated]).toEqual([0, 0, 1]);
    expect(facesStillValid(five, trace[1].faces[0])).toBe(true);
  });

  it("a flat square is never reused", () => {
    const trace = traceHullCache([[{ key: 0, points: SQUARE }], [{ key: 0, points: SQUARE }]]);
    expect([trace[0].built, trace[0].invalidated, trace[0].reused]).toEqual([1, 0, 0]);
    expect([trace[1].built, trace[1].invalidated, trace[1].reused]).toEqual([0, 1, 0]);
    const faces = trace[0].faces[0];
    expect(faces.length).toBeGreaterThan(0); // a square has a polygon's triangles
    expect(facesStillValid(SQUARE, faces)).toBe(false);
  });

  it("sweep forgets polyhedra not asked for", () => {
    // Without the empty frame the second frame reuses the faces; the sweep in between forgets them, so they are built.
    const kept = traceHullCache([[{ key: 0, points: OCTAHEDRON }], [{ key: 0, points: OCTAHEDRON }]]);
    expect([kept[1].reused, kept[1].built]).toEqual([1, 0]);
    const forgotten = traceHullCache([[{ key: 0, points: OCTAHEDRON }], [], [{ key: 0, points: OCTAHEDRON }]]);
    expect([forgotten[1].reused, forgotten[1].built, forgotten[1].invalidated]).toEqual([0, 0, 0]);
    expect([forgotten[2].reused, forgotten[2].built, forgotten[2].invalidated]).toEqual([0, 1, 0]);
  });

  it("a cube keeps the diagonal that still holds", () => {
    // The cube's top quad split along 1-3 is valid for the dipped cube; split along 0-2 it is not (corner 3 lies outside
    // face 0,1,2). So the reused faces are the 1-3 split, and the 0-2 split must be built again.
    const along02 = cubeWithDiagonal(DIAGONAL_02);
    const along13 = cubeWithDiagonal(DIAGONAL_13);
    expect(facesStillValid(CUBE_DIPPED, along13)).toBe(true);
    expect(facesStillValid(CUBE_DIPPED, along02)).toBe(false);
    // A fresh hull of the dipped cube takes the 1-3 split on its top quad (its side faces may differ from the unmoved
    // cube's, so only the top is compared).
    const fresh = new Set(convexHullFaces(CUBE_DIPPED).map(setOf));
    expect(fresh.has("1,2,3")).toBe(true);
    expect(fresh.has("0,1,3")).toBe(true);
    expect(fresh.has("0,1,2")).toBe(false);
  });

  it("facesStillValid on hand-worked clouds", () => {
    const faces = convexHullFaces(OCTAHEDRON);
    expect(facesStillValid(OCTAHEDRON, faces)).toBe(true);
    expect(facesStillValid(jittered(OCTAHEDRON, seededRandom(3), JITTER), faces)).toBe(true);
    expect(facesStillValid(TWISTED, faces)).toBe(false);
    // Faces of a flat cloud, and too few points, are never kept.
    expect(facesStillValid(SQUARE, convexHullFaces(SQUARE))).toBe(false);
    expect(facesStillValid(OCTAHEDRON.slice(0, 3), faces)).toBe(false);
    expect(facesStillValid(OCTAHEDRON, [])).toBe(false);
  });

  it("a planar polygon is not reused once the cloud is solid", () => {
    // The cached planar triangle holds for the moved point (on the inner side of its plane): it must not be reused.
    const trace = traceHullCache([[{ key: 0, points: FLAT_CLOUD }], [{ key: 0, points: SOLID_CLOUD }]]);
    expect([trace[1].reused, trace[1].built, trace[1].invalidated]).toEqual([0, 0, 1]);
    expect(trace[1].faces[0]).toHaveLength(4);
    expect(canonical(trace[1].faces[0])).toEqual(canonical(convexHullFaces(SOLID_CLOUD)));
  });
});
