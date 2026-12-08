import * as THREE from "three";
import { ARROW } from "@/core/config";
import { type Material } from "@/core/model/scene-shapes";
import { ImpostorMaterial, type ImpostorShape } from "./impostor";
import { INSTANCE_PLACEMENT, placedBy, SOLID_PLACEMENT } from "./placement";
import { makeToonGradient, polygonOffsetOf } from "./toon";

type Materials = Record<string, Material>;

const toonGradient = makeToonGradient();
let toonMaterials = new Map<string, THREE.MeshToonMaterial>();
let placedMaterials = new Map<string, THREE.MeshToonMaterial | ImpostorMaterial>();

// A page color from its sRGB components (the scene's colors are sRGB, as color pickers show them).
export function srgbColor(rgb: readonly number[]): THREE.Color {
  return new THREE.Color().setRGB(rgb[0], rgb[1], rgb[2], THREE.SRGBColorSpace);
}

export function toon(
  id: string | null,
  materials: Materials,
  { faces = false, ghost = false } = {},
): THREE.MeshToonMaterial {
  const cacheKey = `${id}|${faces}|${ghost}`;
  if (!toonMaterials.has(cacheKey)) toonMaterials.set(cacheKey, makeToon({ id, materials, faces, ghost }));
  return toonMaterials.get(cacheKey)!;
}

// Placed meshes and impostors share the toon gradient and renderer lighting.
export function placedToon(
  id: string | null,
  materials: Materials,
  { faces = false, ghost = false, impostor }: { faces?: boolean; ghost?: boolean; impostor?: ImpostorShape } = {},
): THREE.MeshToonMaterial | ImpostorMaterial {
  const key = `${id}|${faces}|${ghost}|${impostor}`;
  let material = placedMaterials.get(key);
  if (!material) {
    material = impostor
      ? new ImpostorMaterial(toon(id, materials), { placed: true, shape: impostor })
      : Object.assign(
          makeToon({ id, materials, faces, ghost }),
          placedBy(faces ? "solid" : "instance", faces ? SOLID_PLACEMENT : INSTANCE_PLACEMENT),
        );
    placedMaterials.set(key, material);
  }
  return material;
}

export function disposeToonMaterials(): void {
  for (const material of [...toonMaterials.values(), ...placedMaterials.values()]) material.dispose();
  toonMaterials = new Map();
  placedMaterials = new Map();
}

function baseColorOf(id: string | null, materials: Materials): readonly number[] {
  return id === null ? ARROW.color : materials[id].base_color;
}

function alphaOf(id: string | null, materials: Materials): number {
  return id === null ? 1 : (materials[id].alpha ?? 1);
}

interface ToonSpec {
  id: string | null;
  materials: Materials;
  faces: boolean;
  ghost: boolean;
}

function makeToon({ id, materials, faces, ghost }: ToonSpec): THREE.MeshToonMaterial {
  const material = new THREE.MeshToonMaterial({
    color: srgbColor(baseColorOf(id, materials)),
    gradientMap: toonGradient,
    ...polygonOffsetOf(faces),
  });
  if (ghost) {
    material.transparent = true;
    material.opacity = alphaOf(id, materials);
    material.depthWrite = false;
  }
  return material;
}
