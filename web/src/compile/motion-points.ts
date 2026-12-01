// Which scene points follow which trajectory atoms (docs/plans/motion.md §2 and §10.7a). The scene was compiled from frame 0
// of the trajectory with `config`; pointPositions then moves each mapped point with its atom.
//
// A scene point's ref is its unit-cell atom index ("5", or "5+1_0_0" for an image: the index is the part before the "+"),
// which is the trajectory's atom. A point's fractional coordinates are in the trajectory's cell. Snapping and wrapping
// are already in the point's fraction (and its position), and an image's shift is too, so the map needs no separate shift.
import type { Scene } from "../types";
import type { MotionCentroid, MotionMap, MotionPoint } from "./motion";
import { pointIndexOf } from "./point-index";
import { isAtomPoint } from "./pipeline";
import { parseSiteRef } from "./selection";

// The map of the scene's atom points to trajectory atoms. `atomCount` is the trajectory's atoms per frame. Points that are
// not atoms are left out (they keep their frame-0 position). Throws when an atom point's reference is outside the
// trajectory's atoms, or it has no fractional coordinates.
export function motionMap(scene: Scene, atomCount: number): MotionMap {
  const points: MotionPoint[] = [];
  const scenePoint: number[] = [];
  scene.points.forEach((point, k) => {
    if (!isAtomPoint(point)) return;
    if (point.ref === null) throw new Error(`motion: atom point ${point.id} has no reference`);
    if (point.fractional === null) throw new Error(`motion: atom point ${point.id} has no fractional coordinates`);
    // The shift in the reference is unused: the point's fractional coordinates already hold it.
    const [atom] = parseSiteRef(point.ref);
    if (atom < 0 || atom >= atomCount) {
      throw new Error(`motion: point ${point.id} refers to atom ${atom}, outside its ${atomCount} atoms`);
    }
    points.push({ atom, fractional: [point.fractional[0], point.fractional[1], point.fractional[2]] });
    scenePoint.push(k);
  });
  return { points, scenePoint: Int32Array.from(scenePoint), centroids: centroidsOf(scene) };
}

// The cluster centroids of the scene. A cluster is a polyhedron whose center is not an atom: its center is the centroid,
// the mean of its members. The members are its ligands other than the center (a ring's ligands end with its centroid
// too), so the scene carries them and nothing is searched.
function centroidsOf(scene: Scene): MotionCentroid[] {
  const indexOf = pointIndexOf(scene);
  const at = (id: string): number => indexOf.get(id) as number;
  const centroids: MotionCentroid[] = [];
  for (const polyhedron of scene.primitives.polyhedra) {
    const center = at(polyhedron.center_point_id);
    if (isAtomPoint(scene.points[center])) continue;
    const members = polyhedron.ligand_point_ids.filter((id) => id !== polyhedron.center_point_id).map(at);
    centroids.push({ point: center, members: Int32Array.from(members) });
  }
  return centroids;
}
