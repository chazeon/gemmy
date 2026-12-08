// The camera rig: the stage element, the canvas, the two three.js cameras, the trackball that moves the one on show and
// the key light that hangs off the camera. They live here, below the renderer, so view.ts (the camera's moves) needs
// nothing from view/render/. view/render/draw.ts draws the scene through them: it adds the cameras to its scene and gives the
// renderer this canvas.
import * as THREE from "three";
import { TrackballControls } from "three/addons/controls/TrackballControls.js";
import { GEMMY, LOOK } from "@/core/config";
import { camera } from "@/view/state";

export const CLIP_NEAR = 0.1; // both cameras clip the same range; view/scene/load.ts widens the ortho far plane to the scene
const CLIP_FAR = 100;
const PLACEHOLDER_FOV_DEG = 30; // the perspective field of view until resize() sets it from the lens

export const stage = document.getElementById("stage") as HTMLElement;
// The canvas the renderer draws on. It is a block, as the one three.js makes itself, so the stage has no line gap under it.
export const canvas = document.createElement("canvas");
canvas.style.display = "block";

export const orthoCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, CLIP_NEAR, CLIP_FAR); // resize() sets its frustum
export const perspCamera = new THREE.PerspectiveCamera(PLACEHOLDER_FOV_DEG, 1, CLIP_NEAR, CLIP_FAR);
perspCamera.filmGauge = GEMMY.sensorWidth; // Blender's sensor width: it spans the larger side of the image in both
camera.value = orthoCamera; // the view starts orthographic (state.ts)

// The ambient light gives the shaded band (LOOK.dark); the key light adds the rest, so a lit face comes out fully bright.
export function ambientLight(): THREE.AmbientLight {
  return new THREE.AmbientLight(0xffffff, LOOK.dark * Math.PI);
}

// The key light with its target on the camera, so the key follows the camera: it always comes from the upper left.
function keyLightOn(on: THREE.Object3D): THREE.DirectionalLight {
  const light = new THREE.DirectionalLight(0xffffff, (1 - LOOK.dark) * Math.PI);
  light.position.set(...LOOK.key);
  on.add(light, light.target);
  return light;
}

// The toon lights of a scene (the structure's and the triad's): the ambient light goes in the scene, the key light on the
// camera. Returns the key light.
export function addToonLights(parent: THREE.Object3D, on: THREE.Object3D): THREE.DirectionalLight {
  parent.add(ambientLight());
  return keyLightOn(on);
}

// The structure's key light, on the orthographic camera; view.ts moves it to the camera on show.
export const key = keyLightOn(orthoCamera);

// The trackball controls drive the camera on show.
export const controls = new TrackballControls(orthoCamera, canvas);
