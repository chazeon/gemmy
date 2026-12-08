// The frame the Blender render uses (gemmy.render.runner.scene_bounds). No DOM.
import { Box3, Vector3 } from "three";
import { type Vec3 } from "@/core/model/ids";
import { type Scene } from "@/core/model/scene";

export interface Bounds {
  center: Vec3;
  extent: number;
}

// A scene smaller than this still gets a frame this big, in angstrom (the floor of geom.bounds).
const MIN_EXTENT = 1;

// The box over every point and over both ends of each arrow, centered, with its diagonal as the extent. This is the same rule as
// gemmy.render.runner.scene_bounds, so the page frames what the render frames.
export function sceneBounds(scene: Scene): Bounds {
  const positions = new Map(scene.points.map((point) => [point.key, point.position]));
  const corners = [...positions.values(), ...arrowEnds(scene, positions)];
  if (corners.length === 0) return { center: [0, 0, 0], extent: MIN_EXTENT };
  const box = new Box3().setFromPoints(corners.map((corner) => new Vector3(...corner)));
  const center = box.getCenter(new Vector3());
  return { center: [center.x, center.y, center.z], extent: Math.max(box.getSize(new Vector3()).length(), MIN_EXTENT) };
}

// Both ends of each arrow. The tail sits on its atom and the tip is `vector` away; anchor "tip" flips that, so the arrow ends on
// the atom.
function arrowEnds(scene: Scene, positions: Map<string, Vec3>): Vec3[] {
  return scene.arrows.flatMap((arrow) => {
    const atom = positions.get(arrow.point) as Vec3;
    const far = atom.map((x, axis) => x + arrow.vector[axis]) as Vec3;
    const near = atom.map((x, axis) => x - arrow.vector[axis]) as Vec3;
    return arrow.anchor === "tip" ? [near, atom] : [atom, far];
  });
}
