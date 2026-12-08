// The materials of a compile: the config's materials, the color variants made on demand, and the color of a material
// (compile/materials.py).

import { defaultMaterialStyle, type MaterialStyle, type SceneConfig } from "@/build/config/config";
import { type Color } from "@/core/model/ids";

// Two alphas closer than this are the same alpha: a base material keeps its id when only rounding differs.
const ALPHA_MATCH_TOLERANCE = 1e-8;

// The color of a material (a bond rule's `material`), or the built-in material's when the config has none of that name.
export function materialColor(config: SceneConfig, name: string): Color {
  return Object.hasOwn(config.materials, name) ? config.materials[name].base_color : defaultMaterialStyle().base_color;
}

// Python's f"{x:.4f}": exact decimal rounding with ties to even, and "-" kept for -0.0 and tiny negatives.
export function formatFixed4(x: number): string {
  if (Number.isNaN(x)) return "nan";
  if (!Number.isFinite(x)) return x < 0 ? "-inf" : "inf";
  const sign = x < 0 || Object.is(x, -0) ? "-" : "";
  const a = Math.abs(x);
  if (a >= 1e21) return `${sign}${BigInt(a).toString()}.0000`;
  // toFixed(100) is the exact expansion for every value that can sit on a 4-decimal tie.
  const digits = a.toFixed(100);
  const cut = digits.indexOf(".") + 5;
  const tail = digits.slice(cut);
  if (/^50*$/.test(tail)) {
    const kept = digits.slice(0, cut);
    if (Number(kept[kept.length - 1]) % 2 === 0) return `${sign}${kept}`;
  }
  // toFixed rounds an exact tie up, so the odd-digit tie and every non-tie come out as Python rounds them.
  return `${sign}${a.toFixed(4)}`;
}

// materials._variant_id. -0 is written as 0 (JSON's -0 reads as the integer 0 in Python), so both sides give one id.
function variantId(baseMaterial: string, color: Color): string {
  const parts = color.map((c) => formatFixed4(c === 0 ? 0 : c)).join("_");
  return `${baseMaterial}_${parts}`.replaceAll("-", "m").replaceAll(".", "p");
}

// Config materials plus color variants created on demand. `materials` keeps insertion order, as Python's dict does.
export class MaterialTable {
  readonly materials: Map<string, MaterialStyle>;
  private readonly variants = new Map<string, string>();

  constructor(base: Readonly<Record<string, MaterialStyle>>) {
    this.materials = new Map(Object.entries(base));
  }

  resolve(baseMaterial: string, color: Color): string {
    const key = JSON.stringify([baseMaterial, color]);
    const known = this.variants.get(key);
    if (known !== undefined) return known;
    let base = this.materials.get(baseMaterial);
    if (base === undefined) {
      base = defaultMaterialStyle();
      this.materials.set(baseMaterial, base);
    }
    let materialId: string;
    if (
      base.base_color.every((c, index) => c === color[index]) &&
      Math.abs(base.alpha - color[3]) <= ALPHA_MATCH_TOLERANCE
    ) {
      materialId = baseMaterial;
    } else {
      let candidate = variantId(baseMaterial, color);
      let suffix = 1;
      while (this.materials.has(candidate)) {
        candidate = `${variantId(baseMaterial, color)}_${suffix}`;
        suffix += 1;
      }
      this.materials.set(candidate, {
        type: base.type,
        base_color: color,
        roughness: base.roughness,
        metallic: base.metallic,
        alpha: color[3],
      });
      materialId = candidate;
    }
    this.variants.set(key, materialId);
    return materialId;
  }

  // A material drawn as it is (a bond in the material's own gray): its id, made when the config has no such material.
  base(baseMaterial: string): string {
    if (!this.materials.has(baseMaterial)) this.materials.set(baseMaterial, defaultMaterialStyle());
    return baseMaterial;
  }
}
