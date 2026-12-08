import { expect, it, vi } from "vitest";
import { outlineMaterials, renderer } from "@/view/render/draw";
import { impostorOutline } from "@/view/render/impostor";
import { applyQuality } from "@/view/render/quality-apply";

vi.mock("@/view/render/draw", () => ({
  MAX_PIXEL_RATIO: 2,
  outlineMaterial: { uniforms: { outlineScale: { value: 1.5 } } },
  outlineMaterials: [{ visible: true }],
  renderer: { getPixelRatio: () => 2, setPixelRatio: vi.fn() },
}));

it("applies the scrub pixel-ratio and outline levels", () => {
  vi.stubGlobal("window", { devicePixelRatio: 2 });
  const dataset: { quality?: string } = {};
  vi.stubGlobal("document", { documentElement: { dataset } });
  try {
    applyQuality("moving", true);
    expect(outlineMaterials[0].visible).toBe(false);
    expect(impostorOutline.gemWidth.value).toBe(0);
    applyQuality("moving-low", true);
    expect(renderer.setPixelRatio).toHaveBeenCalledWith(1);
    expect(dataset.quality).toBe("moving-low");
    applyQuality("full", true);
    expect(outlineMaterials[0].visible).toBe(true);
    expect(impostorOutline.gemWidth.value).toBe(1.5);
  } finally {
    vi.unstubAllGlobals();
  }
});
