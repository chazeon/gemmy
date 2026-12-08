// The live renderer, shared mesh outlines, and structure root.
import * as THREE from "three";
import { LOOK } from "@/core/config";
import { ambientLight, CLIP_NEAR, canvas, orthoCamera, perspCamera, stage } from "@/view/camera/rig";
import { MATRIX_SIZE } from "@/view/draw-data/forms";
import { configureImpostorSamples, impostorOutline, OUTLINE_SIZE_FRACTION, OUTLINE_THICKNESS } from "./impostor";
import { EDGE_PLACEMENT, placedBy, placementUniforms } from "./placement";
import { COMMON, INSTANCE, SOLID } from "./placement-glsl";
import { disposeToonMaterials, srgbColor } from "./toon-materials";

export const MAX_PIXEL_RATIO = 2;
const TUBE_SEGMENTS = 24; // around a cylinder or a cone; Blender uses geom.CYLINDER_SIDES = 32

export const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, canvas });
configureImpostorSamples(renderer.getContext());
renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));
renderer.setClearColor(0x000000, 0); // transparent, so the page shows through
stage.appendChild(renderer.domElement);

export const scene = new THREE.Scene();
export const root = new THREE.Group(); // the structure: view/scene/load.ts adds the atoms, bonds and polyhedra here
scene.add(root, orthoCamera, perspCamera, ambientLight());

export const edgeMaterial = Object.assign(
  new THREE.LineBasicMaterial({ color: srgbColor(LOOK.outline) }),
  placedBy("edges", EDGE_PLACEMENT),
);
export const boxMaterial = new THREE.LineBasicMaterial(); // its color is set from the page theme (loop.ts)
export const DISPLAY_BOX_OPACITY = 0.55;
export const displayBoxMaterial = new THREE.LineBasicMaterial({ transparent: true, opacity: DISPLAY_BOX_OPACITY });

// Remaining meshes use back faces offset along their projected normal. Keep their original depth.
const OUTLINE_PREAMBLE = `
    uniform float outlineThickness;
    uniform float outlineScale;
    vec4 outlinePosition(vec4 clipPos, vec4 clipNormal, float radius) {
      if (clipPos.w <= ${CLIP_NEAR.toFixed(3)}) return clipPos;
      // Differentiate clip.xy/clip.w along the view-space normal.
      vec2 direction = clipPos.w * clipNormal.xy - clipNormal.w * clipPos.xy;
      float length2D = length(direction);
      if (!(length2D > 1e-6)) return clipPos;
      float cap = ${OUTLINE_SIZE_FRACTION} * radius * projectionMatrix[1][1];
      float width = min(outlineThickness * clipPos.w, cap) * outlineScale;
      return vec4(clipPos.xy + direction / length2D * width, clipPos.zw);
    }
`;
export const OUTLINE_VERTEX_SHADER = `${OUTLINE_PREAMBLE}    void main() {
      vec4 local = vec4(position, 1.0);
      vec3 normalLocal = normal;
      // An instance is capped at its cross-section radius.
      float radius = 1e9;
      #ifdef USE_INSTANCING
        mat3 instanceRotation = mat3(instanceMatrix);
        // dividing each column by its squared length gives the inverse transpose for a scaled instance
        vec3 columnSquared = vec3(
          dot(instanceRotation[0], instanceRotation[0]),
          dot(instanceRotation[1], instanceRotation[1]),
          dot(instanceRotation[2], instanceRotation[2]));
        normalLocal = instanceRotation * (normal / columnSquared);
        local = instanceMatrix * local;
        radius = min(length(instanceRotation[0]), length(instanceRotation[2]));
      #endif
      normalLocal = normalize(normalLocal);
      mat4 clipFromLocal = projectionMatrix * modelViewMatrix;
      gl_Position = outlinePosition(clipFromLocal * local, clipFromLocal * vec4(normalLocal, 0.0), radius);
    }`;
const OUTLINE_FRAGMENT_SHADER = `
    uniform vec3 outlineColor;
    void main() {
      gl_FragColor = vec4(outlineColor, 1.0);
      #include <colorspace_fragment>
    }`;
export const outlineMaterial = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  uniforms: {
    outlineThickness: { value: OUTLINE_THICKNESS },
    outlineScale: { value: 1 },
    // The mesh outline and Blender Freestyle both read LOOK.outline as linear color.
    outlineColor: { value: new THREE.Color().fromArray(LOOK.outline) },
  },
  vertexShader: OUTLINE_VERTEX_SHADER,
  fragmentShader: OUTLINE_FRAGMENT_SHADER,
});

function placedShell(declarations: string, form: { place: string; position: string; normal: string; radius: string }) {
  const { place, position, normal, radius } = form;
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: { ...outlineMaterial.uniforms, ...placementUniforms },
    vertexShader: `${OUTLINE_PREAMBLE}${COMMON}${declarations}
      void main() {
        ${place};
        mat4 clip = projectionMatrix * modelViewMatrix;
        gl_Position = gemHidden ? GEM_CULLED :
          outlinePosition(clip * vec4(${position}, 1.0), clip * vec4(${normal}, 0.0), ${radius});
      }`,
    fragmentShader: OUTLINE_FRAGMENT_SHADER,
  });
}
export const placedOutline = {
  instances: placedShell(INSTANCE, {
    place: "gemPlaceInstance()",
    position: "gemInstancePosition(position)",
    normal: "gemInstanceNormal(normal)",
    radius: "gemRadius",
  }),
  solids: placedShell(SOLID, {
    place: "gemPlaceSolid()",
    position: "gemSolidPosition()",
    normal: "gemSolidNormal()",
    radius: "1e9",
  }),
};
export const outlineMaterials = [outlineMaterial, placedOutline.instances, placedOutline.solids];

export const arrowShapes = {
  cylinder: () => new THREE.CylinderGeometry(1, 1, 1, TUBE_SEGMENTS, 1),
  cone: () => new THREE.ConeGeometry(1, 1, TUBE_SEGMENTS, 1),
};

export function instanced(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  matrices: readonly number[],
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, matrices.length / MATRIX_SIZE);
  mesh.instanceMatrix.array.set(matrices);
  mesh.frustumCulled = false; // the instances span the structure, so a bounding sphere would only cost time
  return mesh;
}

export function setOutlineScale(scale: number): void {
  outlineMaterial.uniforms.outlineScale.value = scale;
  impostorOutline.gemWidth.value = outlineMaterial.visible ? scale : 0;
}

export function disposeScene(lookChanged: boolean): void {
  root.traverse((object) => {
    (object as THREE.Mesh).geometry?.dispose();
    if (object instanceof THREE.InstancedMesh) object.dispose();
  });
  if (lookChanged) disposeToonMaterials();
  root.clear();
}

export function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name);
}

// Resolve CSS light-dark() and OKLCH colors to sRGB for Three and SVG.
const colorProbe = document.createElement("span");
colorProbe.hidden = true;
document.body.append(colorProbe);
const colorPixel = document
  .createElement("canvas")
  .getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;
colorPixel.canvas.width = colorPixel.canvas.height = 1;
export function colorVar(name: string): string {
  colorProbe.style.color = `var(${name})`;
  colorPixel.fillStyle = getComputedStyle(colorProbe).color;
  colorPixel.fillRect(0, 0, 1, 1);
  const [r, g, b] = colorPixel.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

// The triad moves by half the dock width. Exports use the full canvas.
export function dockInset(): number {
  return Number.parseFloat(getComputedStyle(document.body).getPropertyValue("--dock-reserved")) / 2;
}
