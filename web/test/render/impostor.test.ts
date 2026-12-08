import { MeshToonMaterial } from "three";
import { expect, it } from "vitest";
import {
  configureImpostorSamples,
  ImpostorMaterial,
  impostorFragment,
  impostorQuad,
  impostorVertex,
} from "@/view/render/impostor";

it("replaces mesh position and normal with a ray hit while retaining Three's toon lights", () => {
  const quad = impostorQuad();
  expect(quad.index!.count).toBe(6);
  expect(quad.getAttribute("position").count).toBe(4);
  const shader = new ImpostorMaterial(new MeshToonMaterial(), { placed: true, shape: "sphere" });
  expect(shader.uniforms).toHaveProperty("gemFrameA");
  expect(shader.vertexShader).toContain("gemPlaceInstance();");
  expect(shader.fragmentShader).toContain("gl_FragDepth =");
  expect(shader.fragmentShader).toContain("vec3 normal = gemNormal;");
  expect(shader.fragmentShader).toContain("#include <lights_fragment_begin>");
});

it("uses a finite cylinder for placed bonds and CPU-sampled export matrices", () => {
  const placed = impostorVertex({ placed: true, shape: "cylinder" });
  expect(placed).toContain("gemRotation[1] * gemScale.y");
  expect(impostorVertex({ shape: "cylinder", objectId: true })).toContain("instanceMatrix[1].xyz");
  expect(impostorFragment("cylinder")).toContain("vec2 slab");
});

it("uses signed finite-cylinder coverage for the live canvas and keeps the SVG edge binary", () => {
  const live = impostorFragment("cylinder", { aa: true });
  expect(live).toContain("fwidth(gap)");
  expect(live).toContain("clamp(mid, slab.x, slab.y)");
  expect(live).toContain("gl_FragDepth =");
  expect(impostorFragment("cylinder")).toContain("const bool aa = false");
});

it("keeps alpha one for covered samples when a four-sample mask is available", () => {
  const context = (supported: boolean) =>
    ({
      SAMPLES: 0x80a9,
      getParameter: () => 4,
      getExtension: (name: string) => (supported && name === "OES_sample_variables" ? {} : null),
    }) as unknown as WebGL2RenderingContext;
  const style = new MeshToonMaterial();
  try {
    configureImpostorSamples(context(true));
    const masked = new ImpostorMaterial(style, { shape: "sphere" });
    expect(masked.fragmentShader).toContain("#extension GL_OES_sample_variables : require");
    expect(masked.fragmentShader).toContain("gl_SampleMask[0]");
    expect(masked.alphaToCoverage).toBe(false);
    expect(masked.premultipliedAlpha).toBe(false);
  } finally {
    configureImpostorSamples(context(false));
  }
  const fallback = new ImpostorMaterial(style, { shape: "sphere" });
  expect(fallback.fragmentShader).not.toContain("#extension GL_OES_sample_variables : require");
  expect(fallback.alphaToCoverage).toBe(true);
  expect(fallback.premultipliedAlpha).toBe(true);
});
