import { MAX_PIXEL_RATIO, outlineMaterial, outlineMaterials, renderer } from "./draw";
import { impostorOutline } from "./impostor";
import { type Quality } from "./moving-quality";

export function applyQuality(level: Quality, outlinesOn: boolean): void {
  const ratio = level === "moving-low" ? 1 : Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO);
  if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
  const visible = outlinesOn && level === "full";
  for (const material of outlineMaterials) material.visible = visible;
  impostorOutline.gemWidth.value = visible ? outlineMaterial.uniforms.outlineScale.value : 0;
  document.documentElement.dataset.quality = level;
}
