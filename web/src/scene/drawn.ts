// The scene's points as the views draw them (docs/plans/motion.md §10.7d). With no trajectory on show a point is the scene's
// own. With one, a point is where its displayed position puts it: the positions the meshes show (ui/trajectory-motion.ts,
// COORDS numbers per point in scene.points order), and its fractional position is that position in the frame's own cell at
// the shown time (compile/motion.ts cellAt), not in the scene's display box. This file is pure: the views pass the drawn
// frame in, and the readout and the SVG trace both read a point's drawn position through drawnPosition.
import * as THREE from "three";
import { pointIndexOf } from "../compile/point-index";
import { vec3At } from "../geom/axes";
import type { Point, Scene, Vec3 } from "../types";

// The displayed frame: the positions the meshes show, and the cell they are in (the trajectory's lattice at the shown time).
export interface Drawn {
  readonly positions: Float32Array;
  readonly cell: Float64Array;
}

// The position of scene point `index` as drawn: the displayed one, or the scene's own when drawn is null.
export function drawnPosition(scene: Scene, drawn: Drawn | null, index: number): Vec3 {
  if (drawn === null) return scene.points[index].position;
  return vec3At(drawn.positions, index);
}

// The point as drawn: the same object when drawn is null, else its position and its fractional position in the drawn cell.
export function drawnPoint(scene: Scene, drawn: Drawn | null, point: Point): Point {
  if (drawn === null) return point;
  const index = pointIndexOf(scene).get(point.id)!;
  const position = drawnPosition(scene, drawn, index);
  if (point.fractional === null) return { ...point, position };
  const fractional = fractionIn(drawn.cell, position);
  return { ...point, position, fractional };
}

// The fractional coordinates of a Cartesian position in a cell whose rows (row-major, Cartesian) are its lattice vectors.
// The cell matrix has the vectors as its columns, so the row-major rows transpose into it.
function fractionIn(cell: Float64Array, position: Vec3): Vec3 {
  const matrix = new THREE.Matrix3().set(
    cell[0],
    cell[3],
    cell[6],
    cell[1],
    cell[4],
    cell[7],
    cell[2],
    cell[5],
    cell[8],
  );
  const fraction = new THREE.Vector3(...position).applyMatrix3(matrix.invert());
  return [fraction.x, fraction.y, fraction.z];
}
