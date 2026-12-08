import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { addToonLights, controls as trackball, stage } from "../../../web/src/view/camera/rig";
import { setTheme } from "../../../web/src/view/page/theme";
import { instanced, outlineMaterial, renderer, setOutlineScale, arrowShapes } from "../../../web/src/view/render/draw";
import { ImpostorMaterial, impostorQuad } from "../../../web/src/view/render/impostor";
import { toon } from "../../../web/src/view/render/toon-materials";
import { type Material } from "../../../web/src/core/model/scene-shapes";

const materials: Record<string, Material> = {
  atom: { type: "principled", base_color: [0.30, 0.72, 0.55, 1], roughness: 0.6, metallic: 0, alpha: 1 },
  neighbor: { type: "principled", base_color: [0.40, 0.60, 0.85, 1], roughness: 0.6, metallic: 0, alpha: 1 },
  bond: { type: "principled", base_color: [0.81, 0.42, 0.26, 1], roughness: 0.4, metallic: 0, alpha: 1 },
};

const meshSphere = new THREE.SphereGeometry(1, 48, 24); // Mesh from 041a4844 for the comparison.
const quad = impostorQuad();
const cylinder = arrowShapes.cylinder();
const identity = new THREE.Quaternion();
const matrix = new THREE.Matrix4();

function sphere(scene: THREE.Scene, analytic: boolean, color: string, center: THREE.Vector3, radius: number) {
  const style = toon(color, materials);
  const transform = matrix.compose(center, identity, new THREE.Vector3().setScalar(radius)).toArray();
  if (analytic) {
    const live = new ImpostorMaterial(style, { shape: "sphere" });
    scene.add(instanced(quad, live, transform));
  } else {
    scene.add(instanced(meshSphere, style, transform), instanced(meshSphere, outlineMaterial, transform));
  }
}

function panel(analytic: boolean, intersecting: boolean) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  addToonLights(scene, camera);
  scene.add(camera);
  sphere(scene, analytic, "atom", new THREE.Vector3(intersecting ? -0.40 : 0, 0, 0), 1);
  if (intersecting) {
    sphere(scene, analytic, "neighbor", new THREE.Vector3(0.57, 0.24, 0.55), 0.84);
    const start = new THREE.Vector3(-1.95, -0.66, -0.31);
    const end = new THREE.Vector3(1.93, 0.25, 1.12);
    const delta = end.clone().sub(start);
    const rotation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.clone().normalize());
    const transform = matrix.compose(start.lerp(end, 0.5), rotation, new THREE.Vector3(0.145, delta.length(), 0.145)).toArray();
    scene.add(instanced(cylinder, toon("bond", materials), transform), instanced(cylinder, outlineMaterial, transform));
  }
  return { scene, camera };
}

const panels = [panel(false, false), panel(true, false), panel(false, true), panel(true, true)];
const perspective = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
const orthographic = new THREE.OrthographicCamera();
for (const camera of [perspective, orthographic]) camera.position.set(0, 0, 8);
trackball.dispose();
let view: typeof perspective | typeof orthographic = orthographic;
let orbit = new OrbitControls(view, renderer.domElement);
orbit.enablePan = false;
orbit.minDistance = 3;
orbit.maxDistance = 25;

const projection = document.querySelector<HTMLSelectElement>("#projection")!;
projection.addEventListener("change", () => {
  const next = projection.value === "perspective" ? perspective : orthographic;
  next.position.copy(view.position);
  next.quaternion.copy(view.quaternion);
  next.zoom = view.zoom;
  orbit.dispose();
  view = next;
  orbit = new OrbitControls(view, renderer.domElement);
  orbit.enablePan = false;
  orbit.minDistance = 3;
  orbit.maxDistance = 25;
});

const width = document.querySelector<HTMLInputElement>("#width")!;
const value = document.querySelector<HTMLOutputElement>("#width-value")!;
width.addEventListener("input", () => {
  setOutlineScale(width.valueAsNumber);
  value.value = width.valueAsNumber.toFixed(2);
});
const theme = document.querySelector<HTMLSelectElement>("#theme")!;
theme.addEventListener("change", () => setTheme(theme.value === "dark" ? "dark" : "light"));
setTheme("light");
setOutlineScale(1);

const size = new THREE.Vector2();
renderer.setScissorTest(true);
renderer.setAnimationLoop(() => {
  orbit.update();
  const w = Math.floor(stage.clientWidth / 2);
  const h = Math.floor(stage.clientHeight / 2);
  renderer.getSize(size);
  if (size.x !== w * 2 || size.y !== h * 2) renderer.setSize(w * 2, h * 2);
  const halfHeight = 8 * Math.tan(THREE.MathUtils.degToRad(perspective.fov / 2));
  perspective.aspect = w / h;
  perspective.updateProjectionMatrix();
  Object.assign(orthographic, { top: halfHeight, bottom: -halfHeight, left: -halfHeight * w / h, right: halfHeight * w / h, near: 0.1, far: 100 });
  orthographic.updateProjectionMatrix();
  panels.forEach(({ scene, camera }, index) => {
    const x = (index % 2) * w;
    const y = index < 2 ? h : 0;
    camera.position.copy(view.position);
    camera.quaternion.copy(view.quaternion);
    camera.projectionMatrix.copy(view.projectionMatrix);
    camera.isPerspectiveCamera = view === perspective;
    // Three passes this camera flag to both shaders as the isOrthographic uniform.
    Object.assign(camera, { isOrthographicCamera: view === orthographic });
    renderer.setViewport(x, y, w, h);
    renderer.setScissor(x, y, w, h);
    renderer.render(scene, camera);
  });
});
