// GPU readbacks for traced IDs, toon bands, depth, outlines, and visible lines.
import * as THREE from "three";
import { LOOK } from "@/core/config";
import { OUTLINE_VERTEX_SHADER, renderer } from "@/view/render/draw";
import { type ImpostorShape, impostorFragment, impostorVertex, OUTLINE_THICKNESS } from "@/view/render/impostor";
import { LIT_CUT, polygonOffsetOf } from "@/view/render/toon";
import { BACKGROUND_DEPTH, darkKey, litKey, Passes } from "./buffers";
import { roleOf } from "./objects";

const DEPTH_SCALE = 16777215;
const CHANNEL_ON = 128;

type Pass = "id" | "band" | "depth" | "mask" | "zero" | "shell";
type Surface = ImpostorShape | "face" | "mesh";

const OBJECT_ID = "flat varying float vObject;";
const BAND_NORMAL = "varying vec3 vNormal;";
const meshVertex = (pass: Pass) => `
  ${pass === "id" ? `attribute float objectId; ${OBJECT_ID}` : ""}
  ${pass === "band" ? BAND_NORMAL : ""}
  void main() {
    vec4 local = vec4(position, 1.0);
    #ifdef USE_INSTANCING
      local = instanceMatrix * local;
    #endif
    ${pass === "id" ? "vObject = objectId;" : ""}
    ${
      pass === "band"
        ? `
      vec3 n = normal;
      #ifdef USE_INSTANCING
        mat3 m = mat3(instanceMatrix);
        n = m * (n / vec3(dot(m[0], m[0]), dot(m[1], m[1]), dot(m[2], m[2])));
      #endif
      vNormal = normalMatrix * n;
    `
        : ""
    }
    gl_Position = projectionMatrix * modelViewMatrix * local;
  }
`;

// All readbacks use byte colors. Geometry and impostors differ only in how they supply depth and normals.
function passMaterial(
  pass: Pass,
  surface: Surface,
  options: { outlineScale: number; gemTile: THREE.IUniform<number> },
) {
  const { outlineScale, gemTile } = options;
  const analytic = surface === "sphere" || surface === "cylinder";
  const uniforms: Record<string, THREE.IUniform> = analytic
    ? { gemTile, gemWidth: { value: pass === "mask" ? outlineScale : 0 } }
    : {};
  if (pass === "band") uniforms.lightDir = { value: new THREE.Vector3(...LOOK.key).normalize() };
  if (pass === "shell") {
    uniforms.outlineThickness = { value: OUTLINE_THICKNESS };
    uniforms.outlineScale = { value: outlineScale };
  }
  const color: Record<Pass, string> = {
    id: "pack24(vObject)",
    band: `vec4(float(dot(${analytic ? "gemNormal" : "normalize(vNormal)"}, lightDir) >= ${LIT_CUT}), 0.0, 0.0, 1.0)`,
    depth: `pack24(floor(${analytic ? "gl_FragDepth" : "gl_FragCoord.z"} * ${DEPTH_SCALE}.0 + 0.5))`,
    mask: analytic ? "vec4(float(gemBorder), 0.0, 0.0, 1.0)" : "vec4(0.0)",
    zero: "vec4(0.0)",
    shell: "vec4(1.0, 0.0, 0.0, 1.0)",
  };
  return new THREE.ShaderMaterial({
    vertexShader: analytic
      ? impostorVertex({ shape: surface, objectId: pass === "id", outlineMask: pass === "mask" })
      : pass === "shell"
        ? OUTLINE_VERTEX_SHADER
        : meshVertex(pass),
    fragmentShader: `
      ${analytic ? impostorFragment(surface, { outlineMask: pass === "mask" }) : ""}
      ${pass === "id" ? OBJECT_ID : ""}
      ${pass === "band" ? `uniform vec3 lightDir; ${analytic ? "" : BAND_NORMAL}` : ""}
      vec4 pack24(float v) {
        return vec4(mod(v, 256.0), mod(floor(v / 256.0), 256.0), floor(v / 65536.0), 255.0) / 255.0;
      }
      void main() {
        ${analytic ? "gemCast();" : ""}
        gl_FragColor = ${color[pass]};
      }
    `,
    uniforms,
    side: pass === "shell" ? THREE.BackSide : THREE.FrontSide,
    ...polygonOffsetOf(surface === "face" && pass !== "shell"),
  });
}

export interface PassView {
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  origin: THREE.Vector3;
}

function unpack24(bytes: Uint8Array, offset: number): number {
  return bytes[offset] + 256 * bytes[offset + 1] + 65536 * bytes[offset + 2];
}

type Drawable = THREE.Mesh | THREE.LineSegments;

interface Groups {
  meshes: THREE.Mesh[];
  shells: THREE.Mesh[];
  thin: THREE.Mesh[];
  lines: THREE.LineSegments[];
}

interface PassOptions {
  cssWidth: number;
  cssHeight: number;
  scale: number; // render px per CSS px
  outlineScale: number;
  view: PassView;
}

const READBACKS = { ids: "id", bands: "band", depths: "depth", masks: "mask", lineIds: "zero" } as const;
type Readback = keyof typeof READBACKS;

export function renderPasses(groups: Groups, options: PassOptions): Passes {
  const { meshes, shells, thin, lines } = groups;
  const { cssWidth, cssHeight, scale, outlineScale, view } = options;
  const { camera } = view;
  const width = cssWidth * scale;
  const height = cssHeight * scale;
  const count = width * height;
  const passes = new Passes(
    width,
    height,
    new Uint32Array(count),
    new Float32Array(count).fill(BACKGROUND_DEPTH),
    new Uint8Array(count),
    new Uint32Array(count),
  );
  const group = new THREE.Group();
  group.position.copy(view.origin);
  group.add(...meshes, ...shells, ...thin, ...lines);
  const scene = new THREE.Scene();
  scene.add(group);
  const gemTile = { value: 1 };
  const materials = new Map<string, THREE.ShaderMaterial>();
  const materialOf = (pass: Pass, surface: Surface) => {
    const key = `${pass}:${surface}`;
    let material = materials.get(key);
    if (!material) {
      material = passMaterial(pass, surface, { outlineScale, gemTile });
      materials.set(key, material);
    }
    return material;
  };
  const drawables = group.children.map((object) => {
    const mesh = object as Drawable;
    const { role, shape, impostor } = roleOf(mesh);
    const surface: Surface = impostor ?? (shape === "polyhedron" ? "face" : "mesh");
    return { mesh, role, surface };
  });
  const tile = renderer.capabilities.maxTextureSize;
  camera.updateMatrixWorld();
  try {
    for (let y0 = 0; y0 < height; y0 += tile) {
      for (let x0 = 0; x0 < width; x0 += tile) {
        const tw = Math.min(tile, width - x0);
        const th = Math.min(tile, height - y0);
        gemTile.value = th / height;
        camera.setViewOffset(width, height, x0, y0, tw, th); // the full image's camera, looking at this tile only
        const reads = {} as Record<Readback, Uint8Array>;
        for (const read of Object.keys(READBACKS) as Readback[]) {
          for (const { mesh, role, surface } of drawables) {
            mesh.visible = role === "shell" ? read === "masks" : role === "solid" || read === "lineIds";
            if (mesh.visible) {
              const pass = role === "shell" ? "shell" : role === "solid" ? READBACKS[read] : "id";
              mesh.material = materialOf(pass, surface);
            }
          }
          reads[read] = readPass(scene, camera, { tw, th });
        }
        storeTile(passes, { x0, y0, tw, th, ...reads });
      }
    }
  } finally {
    // A failed pass must not leave the live view with a tile's camera or a render target bound.
    renderer.setRenderTarget(null);
    camera.clearViewOffset();
    for (const material of materials.values()) material.dispose();
  }
  return passes;
}

// The readbacks of one tile, at (x0, y0) of the full image, tw by th pixels.
type Tile = { x0: number; y0: number; tw: number; th: number } & Record<Readback, Uint8Array>;

// WebGL readbacks are bottom-first.
function storeTile(out: Passes, t: Tile): void {
  for (let row = 0; row < t.th; row++) {
    const topRow = t.th - 1 - row; // readRenderTargetPixels is bottom-up
    for (let col = 0; col < t.tw; col++) {
      const src = (row * t.tw + col) * 4;
      const dst = (t.y0 + topRow) * out.width + t.x0 + col;
      out.shell[dst] = t.masks[src] >= CHANNEL_ON ? 1 : 0;
      out.lineId[dst] = unpack24(t.lineIds, src);
      const id = unpack24(t.ids, src);
      if (id === 0) continue;
      out.keys[dst] = t.bands[src] < CHANNEL_ON ? darkKey(id) : litKey(id);
      out.depth[dst] = unpack24(t.depths, src) / DEPTH_SCALE;
    }
  }
}

function readPass(scene: THREE.Scene, camera: PassView["camera"], { tw, th }: { tw: number; th: number }): Uint8Array {
  const target = new THREE.WebGLRenderTarget(tw, th, {
    depthBuffer: true,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    generateMipmaps: false,
  });
  try {
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    const pixels = new Uint8Array(tw * th * 4);
    renderer.readRenderTargetPixels(target, 0, 0, tw, th, pixels);
    return pixels;
  } finally {
    renderer.setRenderTarget(null);
    target.dispose();
  }
}

// The meshes are built for this export alone, so their geometry goes when the export is done.
export function disposeMeshes(meshes: Drawable[]): void {
  for (const mesh of meshes) mesh.geometry.dispose();
}

// Render-pixel coordinates with depth in 0–1.
export interface Projected {
  x: number; // render px, y down
  y: number;
  depth: number; // NDC depth mapped to 0..1
}
export type Project = (p: THREE.Vector3) => Projected;

export function projector(width: number, height: number, view: PassView): Project {
  return (p) => {
    const { camera } = view;
    const ndc = p
      .clone()
      .add(view.origin)
      .applyMatrix4(camera.matrixWorldInverse)
      .applyMatrix4(camera.projectionMatrix);
    return { x: ((ndc.x + 1) / 2) * width, y: ((1 - ndc.y) / 2) * height, depth: ndc.z / 2 + 0.5 };
  };
}
