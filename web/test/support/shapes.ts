import { type Color } from "../../src/core/model/ids";
import { type Scene } from "../../src/core/model/scene";

// The color each compiled polyhedron and cluster (a ring or a molecule hull) is drawn in: a polyhedron by name, a cluster by key.
export function shapeColorsOf(scene: Scene): Record<string, Color> {
  const colorOf = (material: string) => scene.materials[material].base_color;
  return Object.fromEntries([
    ...scene.polyhedra.map((shape) => [shape.name, colorOf(shape.material)] as const),
    ...scene.clusters.map((cluster) => [cluster.key, colorOf(cluster.material)] as const),
  ]);
}
