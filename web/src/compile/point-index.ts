// Where each scene point sits in scene.points, by its id. Primitives name their points by id, and flat position buffers
// hold them by index, so this lookup is the bridge. Built once per scene and kept with it.
import type { Scene } from "../types";

const indexes = new WeakMap<Scene, Map<string, number>>();

export function pointIndexOf(scene: Scene): Map<string, number> {
  let index = indexes.get(scene);
  if (index === undefined) {
    index = new Map(scene.points.map((point, at) => [point.id, at] as const));
    indexes.set(scene, index);
  }
  return index;
}
