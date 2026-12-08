// The shapes of the scene document: a material's style and a box. scene.ts imports them from here, and each mirrors
// gemmy.model.wire in Python.
import { type Color, type Vec3 } from "./ids";

export interface Material {
  type: string;
  base_color: Color;
  roughness: number;
  metallic: number;
  alpha: number;
}

export interface CellBox {
  origin: Vec3;
  vectors: [Vec3, Vec3, Vec3];
}
