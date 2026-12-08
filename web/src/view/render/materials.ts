// The viewer's rules for a scene material. Pure: no DOM.
import { type Material } from "@/core/model/scene-shapes";

// A see-through material (alpha below 1): its polyhedra are drawn as ghosts, with no outline shell.
export const isGhost = (material: Material): boolean => material.alpha < 1;
