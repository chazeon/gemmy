// View-space ray casting over two triangles. Only the vertex shader reads placement textures.
import { Color, GLSL3, type MeshToonMaterial, PlaneGeometry, RawShaderMaterial, ShaderLib, UniformsUtils } from "three";
import { LOOK } from "@/core/config";
import { placementUniforms } from "./placement";
import { COMMON, INSTANCE } from "./placement-glsl";

export type ImpostorShape = "sphere" | "cylinder";

export const OUTLINE_THICKNESS = 0.0035;
export const OUTLINE_SIZE_FRACTION = 0.12;
export const impostorOutline = {
  gemWidth: { value: 1 },
  gemTile: { value: 1 },
  gemInk: { value: new Color().fromArray(LOOK.outline) },
};
export const impostorQuad = () => new PlaneGeometry(2, 2);

type Cast = { placed?: boolean; shape: ImpostorShape; objectId?: boolean; outlineMask?: boolean; highlight?: boolean };

const VARYINGS = /* glsl */ `
flat varying vec3 gemViewCenter;
flat varying float gemViewRadius;
flat varying vec4 gemAxis; // view-space unit direction and half length
varying vec2 gemRay;
uniform float gemWidth;
`;

export function impostorVertex({ placed, shape, objectId, outlineMask }: Cast): string {
  const cylinder = shape === "cylinder";
  return `
    ${VARYINGS}
    ${placed ? COMMON + INSTANCE : ""}
    ${objectId ? "attribute float objectId; flat varying float vObject;" : ""}
    ${outlineMask ? "attribute float gemOutlined; flat varying float gemMask;" : ""}
    // The perspective near plane's distance, read from the projection matrix.
    float gemNear() { return projectionMatrix[3][2] / (projectionMatrix[2][2] - 1.0); }

    vec4 gemBounds(vec3 c, float r) {
      float d = -c.z;
      if (isOrthographic) return vec4(c.xy - r, c.xy + r);
      if (d <= r) return vec4(-1e20, -1e20, 1e20, 1e20);
      // The axis extrema are the slopes of the tangents in the XZ and YZ planes.
      vec2 span = r * sqrt(c.xy * c.xy + d * d - r * r);
      return vec4(c.xy * d - span, c.xy * d + span) / (d * d - r * r);
    }

    void main() {
      ${objectId ? "vObject = objectId;" : ""}
      ${outlineMask ? "gemMask = gemOutlined;" : ""}
      ${
        placed
          ? `
        gemPlaceInstance();
        if (gemHidden) { gl_Position = GEM_CULLED; return; }
        vec3 center = gemCenter;
        float radius = gemRadius;
        ${cylinder ? "vec3 span = gemRotation[1] * gemScale.y;" : ""}
      `
          : `
        vec3 center = instanceMatrix[3].xyz;
        float radius = length(instanceMatrix[0].xyz);
        // The sampled CPU layout uses a zero matrix for inactive slots.
        if (radius == 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        ${cylinder ? "vec3 span = instanceMatrix[1].xyz;" : ""}
      `
      }
      vec3 c = (modelViewMatrix * vec4(center, 1.0)).xyz;
      gemViewCenter = c;
      gemViewRadius = radius;
      vec2 scale = vec2(projectionMatrix[0][0], projectionMatrix[1][1]);
      vec2 offset = isOrthographic ? projectionMatrix[3].xy : -projectionMatrix[2].xy;
      float r = radius * (1.0 + ${OUTLINE_SIZE_FRACTION} * gemWidth);
      // A shape wholly nearer than the near plane is never drawn, and its bounds (behind the eye) would cover the screen.
      float near = isOrthographic ? -1e20 : gemNear();
      ${
        cylinder
          ? `
        vec3 axis = mat3(modelViewMatrix) * span * 0.5;
        float halfLength = length(axis);
        gemAxis = vec4(axis / halfLength, halfLength);
        float padding = (r - radius) * length(gemAxis.xy);
        axis += gemAxis.xyz * padding;
        vec3 from = c - axis, to = c + axis;
        if (max(-from.z, -to.z) + r <= near) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        // Only the part of the axis past the near plane is seen: an end before it moves onto it.
        float fromDepth = -from.z, toDepth = -to.z;
        if (fromDepth < near && toDepth >= near) from = mix(from, to, (near - fromDepth) / (toDepth - fromDepth));
        if (toDepth < near && fromDepth >= near) to = mix(to, from, (near - toDepth) / (fromDepth - toDepth));
        vec4 a = gemBounds(from, r);
        vec4 b = gemBounds(to, r);
        vec4 bounds = vec4(min(a.xy, b.xy), max(a.zw, b.zw));
      `
          : `
        if (-c.z + r <= near) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        vec4 bounds = gemBounds(c, r);
      `
      }
      // Extend the quad past the silhouette for the antialiasing fringe.
      vec2 lo = clamp(bounds.xy * scale + offset - 0.005, -1.0, 1.0);
      vec2 hi = clamp(bounds.zw * scale + offset + 0.005, -1.0, 1.0);
      vec2 ndc = mix(lo, hi, position.xy * 0.5 + 0.5);
      gemRay = (ndc - offset) / scale;
      gl_Position = vec4(ndc, 0.0, 1.0);
    }
  `;
}

const SPHERE_HIT = /* glsl */ `
    vec3 closest = relative + along * ray;
    float gap = length(closest) - r;
    float edge = aa ? max(0.5 * fwidth(gap), 1e-8) : 0.0;
    float width = gemStroke(along, ray, r, ink);
    float outer = gap - width;
    gemBorder = gap > 0.0 && width > 0.0;
    float grazing = r + gap - (gemBorder ? width : 0.0);
    float chord = sqrt(max(0.0, (r - grazing) * (r + grazing)));
    float travel = along + (gemBorder ? chord : -chord);
    gemNormal = normalize(closest - chord * ray);
`;

// The intersection of the infinite cylinder's radial interval and its axial slab.
const CYLINDER_HIT = /* glsl */ `
  vec2 gemTube(vec3 origin, vec3 ray, float r, float h, out vec3 n, out float gap) {
    vec3 axis = gemAxis.xyz;
    float axial = dot(origin, axis), speed = dot(ray, axis);
    vec3 p = origin - axial * axis, d = ray - speed * axis;
    float a = dot(d, d);
    float mid = -dot(p, d) / max(a, 1e-12);
    vec2 slab = vec2(-1e20, 1e20);
    if (abs(speed) > 1e-6) {
      float center = -axial / speed, span = h / abs(speed);
      slab = vec2(center - span, center + span);
    }

    // Measure the gap at the nearest point within the end planes, including cap silhouettes.
    float nearest = clamp(mid, slab.x, slab.y);
    gap = length(p + nearest * d) - r;
    if (abs(speed) <= 1e-6) gap = max(gap, abs(axial) - h);
    vec3 radial = p + mid * d;
    float chord = sqrt(max(0.0, r * r - dot(radial, radial)) / max(a, 1e-12));
    vec2 side = a > 1e-12 ? vec2(mid - chord, mid + chord) : vec2(-1e20, 1e20);
    float entry = max(side.x, slab.x);
    n = side.x >= slab.x ? normalize(p + side.x * d) : -sign(speed) * axis;
    return gap > 0.0 ? vec2(nearest) : vec2(entry, min(side.y, slab.y));
  }

`;

export function impostorFragment(shape: ImpostorShape, { aa = false, outlineMask = false } = {}): string {
  return /* glsl */ `
  ${VARYINGS}
  ${outlineMask ? "flat varying float gemMask;" : ""}
  uniform mat4 projectionMatrix;
  uniform vec3 gemInk;
  uniform float gemTile;
  vec3 gemHit, gemNormal;
  float gemCoverage = 1.0, gemInkShare = 0.0;
  bool gemBorder;

  void gemEdge(float gap, float outer, float edge) {
    #ifdef GEM_SAMPLE_MASK
      vec2 g = vec2(dFdx(gap), dFdy(gap));
      // Four rotated-grid coverage tests. Covered samples retain alpha one.
      vec4 dx = vec4(-1.0, 3.0, -3.0, 1.0);
      vec4 dy = vec4(-3.0, -1.0, 1.0, 3.0);
      ivec4 hit = ivec4(lessThanEqual(outer + (dx * g.x + dy * g.y) * 0.125, vec4(0.0)));
      gl_SampleMask[0] = hit.x | (hit.y << 1) | (hit.z << 2) | (hit.w << 3);
    #else
      gemCoverage = 1.0 - smoothstep(-edge, edge, outer);
    #endif
  }

  float gemStroke(float travel, vec3 ray, float r, float ink) {
    float w = isOrthographic ? 1.0 : max(0.0, -travel * ray.z);
    return ink * min(${OUTLINE_SIZE_FRACTION} * r, ${OUTLINE_THICKNESS} * w / (projectionMatrix[1][1] * gemTile));
  }

  ${shape === "cylinder" ? CYLINDER_HIT : ""}

  void gemCast() {
    const bool aa = ${aa};
    float ink = gemWidth ${outlineMask ? "* gemMask" : ""};
    vec3 origin = isOrthographic ? vec3(gemRay, 0.0) : vec3(0.0);
    vec3 ray = isOrthographic ? vec3(0.0, 0.0, -1.0) : normalize(vec3(gemRay, -1.0));
    vec3 relative = origin - gemViewCenter;
    float along = -dot(relative, ray), r = gemViewRadius;
    ${
      shape === "sphere"
        ? SPHERE_HIT
        : `
    float gap;
    vec2 t = gemTube(relative, ray, r, gemAxis.w, gemNormal, gap);
    float edge = aa ? max(0.5 * fwidth(gap), 1e-8) : 0.0;
    gemBorder = gap > 0.0 && ink > 0.0;
    float travel = t.x, outer = gap;
    if (gemBorder) {
      float w = gemStroke(along, ray, r, ink);
      vec3 unusedNormal;
      t = gemTube(relative, ray, r + w, gemAxis.w + w * length(gemAxis.xy), unusedNormal, outer);
      travel = t.y;
    }
    `
    }
    if (aa) gemEdge(gap, outer, edge);
    if (outer > edge) discard;
    if (aa && ink > 0.0) gemInkShare = smoothstep(-edge, edge, gap);
    gemHit = origin + travel * ray;
    vec4 clip = projectionMatrix * vec4(gemHit, 1.0);
    if (clip.w <= 0.0 || abs(clip.z) > clip.w) discard;
    gl_FragDepth = 0.5 * (clip.z / clip.w + 1.0);
  }
`;
}

// The viewer configures its single renderer before creating any impostor materials.
let sampleMask = false;

export function configureImpostorSamples(gl: WebGLRenderingContext | WebGL2RenderingContext): void {
  sampleMask = gl.getParameter(gl.SAMPLES) === 4 && gl.getExtension("OES_sample_variables") !== null;
}

type ToonStyle = Pick<MeshToonMaterial, "color" | "emissive" | "gradientMap">;

// A raw program lets the sample-mask directive precede the GLSL declarations.
export class ImpostorMaterial extends RawShaderMaterial {
  constructor(
    readonly style: ToonStyle,
    cast: Cast,
  ) {
    const masked = sampleMask && !cast.highlight;
    const uniforms = Object.assign(UniformsUtils.clone(ShaderLib.toon.uniforms), impostorOutline);
    if (cast.placed) Object.assign(uniforms, placementUniforms);
    uniforms.diffuse.value = style.color;
    uniforms.emissive.value = style.emissive;
    uniforms.gradientMap.value = style.gradientMap;
    if (cast.highlight) uniforms.gemWidth = { value: 0 };
    // Keep the pinned Three.js toon lighting. Supply the ray hit to main and the normal chunks,
    // then write outline color and sample coverage through opaque_fragment.
    super({
      uniforms,
      glslVersion: GLSL3,
      lights: true,
      alphaToCoverage: !masked && !cast.highlight,
      premultipliedAlpha: !masked && !cast.highlight,
      vertexShader: `
        precision highp float;
        #define attribute in
        #define varying out
        uniform mat4 projectionMatrix, modelViewMatrix;
        uniform bool isOrthographic;
        in vec3 position;
        ${cast.placed ? "" : "in mat4 instanceMatrix;"}
        ${impostorVertex(cast)}
      `,
      fragmentShader: `
        ${masked ? "#extension GL_OES_sample_variables : require\n#define GEM_SAMPLE_MASK" : ""}
        precision highp float;
        precision highp int;
        #define varying in
        #define texture2D texture
        #define USE_GRADIENTMAP
        ${!masked && !cast.highlight ? "#define PREMULTIPLIED_ALPHA" : ""}
        out vec4 pc_fragColor;
        #define gl_FragColor pc_fragColor
        uniform mat4 viewMatrix;
        uniform bool isOrthographic;
        #include <colorspace_pars_fragment>
        vec4 linearToOutputTexel(vec4 color) { return sRGBTransferOETF(color); }
        ${impostorFragment(cast.shape, { aa: !cast.highlight })}
        ${ShaderLib.toon.fragmentShader
          .replace(
            "void main() {",
            `void main() { gemCast(); ${cast.highlight ? "gl_FragDepth -= 0.00000012;" : ""} vec3 vViewPosition = -gemHit;`,
          )
          .replace("#include <normal_fragment_begin>", "vec3 normal = gemNormal;")
          .replace("#include <normal_fragment_maps>", "")
          .replace(
            "#include <opaque_fragment>",
            "gl_FragColor = vec4(mix(outgoingLight, gemInk, gemInkShare), gemCoverage);",
          )}
      `,
    });
  }

  get color() {
    return this.style.color;
  }
}
