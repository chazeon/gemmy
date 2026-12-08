import { effect, type Signal } from "@preact/signals-core";
import { EPS } from "@/core/config";
import { fly } from "@/view/camera/fly";
import { orthoFrame } from "@/view/camera/framing";
import { controls, orthoCamera, perspCamera, stage } from "@/view/camera/rig";
import { fitFor, readBack, shownNow, syncClip, viewRevision, zoomTo } from "@/view/camera/view";
import { sceneShown } from "@/view/page/layout-modes";
import { outlineScale } from "@/view/page/outline-scale";
import { systemDark, theme } from "@/view/page/theme";
import { FRAMES_PER_SECOND, mirrorToPage, playback } from "@/view/playback/model";
import {
  camera,
  fitValue,
  lens,
  loaded,
  outlines,
  requestRender,
  showAtoms,
  showAxes,
  showBonds,
  showDisplayBox,
  showShapes,
  showUnitCell,
  takeDirty,
  zoomLabel,
} from "@/view/state";
import { boxMaterial, colorVar, displayBoxMaterial, dockInset, renderer, scene, setOutlineScale } from "./draw";
import { PlaybackPace } from "./playback-pace";
import { applyQuality } from "./quality-apply";
import { currentLevel, recordLevel, stageQuality } from "./stage-quality";
import { drawLiveTriad } from "./triad";
import { renderTriad } from "./triad3d";

const WHOLE_FROM = 10;
const LONGEST_STEP_SECONDS = 0.1;
let lastFrame = 0;
let framesDrawn = 0;
export function framesDrawnCount(): number {
  return framesDrawn;
}
let presentFrame: () => void;
let inset = dockInset();
const pace = new PlaybackPace(renderer.getContext() as WebGL2RenderingContext);

effect(() => {
  void [viewRevision.value, playback.speed.value];
  pace.reset();
  requestRender();
});

export function resize(): void {
  const width = stage.clientWidth;
  const height = stage.clientHeight;
  if (width !== renderer.domElement.clientWidth || height !== renderer.domElement.clientHeight) pace.reset();
  // A view at its fit stays at the fit: the fit depends on the stage's size.
  const atFit = Math.abs(shownNow() - fitValue.value) < EPS;
  fitValue.value = fitFor(width, height);
  fitOrthoFrustum(width, height);
  perspCamera.aspect = width / height;
  perspCamera.setFocalLength(lens.value); // the vertical field of view follows from the lens and this aspect (draw.ts)
  if (atFit) zoomTo(fitValue.value);
  renderer.setSize(width, height);
  controls.handleResize();
  inset = dockInset();
  requestRender();
}

function fitOrthoFrustum(width: number, height: number): void {
  const { halfWidth, halfHeight } = orthoFrame(loaded.value.extent, width, height);
  Object.assign(orthoCamera, { left: -halfWidth, right: halfWidth, top: halfHeight, bottom: -halfHeight });
  orthoCamera.updateProjectionMatrix();
}

const PICTURE: readonly Signal<unknown>[] = [
  loaded,
  outlines,
  outlineScale,
  showAtoms,
  showBonds,
  showShapes,
  showUnitCell,
  showDisplayBox,
  showAxes,
  theme,
  systemDark,
  playback.playing,
];
effect(() => {
  for (const part of PICTURE) void part.value;
  requestRender();
});

// The outline shader's width follows the width the user sets (view/page/outline-scale.ts).
effect(() => setOutlineScale(outlineScale.value));

// Theme attributes are already set when these colors are read.
effect(() => {
  void [theme.value, systemDark.value];
  const color = colorVar("--box");
  boxMaterial.color.set(color);
  displayBoxMaterial.color.set(color);
});

let handMoved = false;
playback.onMovedByHand(() => {
  handMoved = true;
  requestRender();
});

function frame(now = 0): void {
  requestAnimationFrame(frame);
  stageQuality.tick(now); // every frame, drawn or not: the screen's pace (view/render/moving-quality.ts)
  const seconds = Math.min((now - lastFrame) / 1000, LONGEST_STEP_SECONDS);
  lastFrame = now;
  if (!handMoved && playback.moving.peek()) playback.advance(seconds);
  handMoved = false;
  // A held key or press that moved the camera makes this frame moving (view/render/moving-quality.ts).
  if (fly(now)) stageQuality.moved(now);
  controls.update(); // trackball drag needs a per-frame update; it only marks the view dirty when it moved
  readBack(); // the state follows whatever the trackball did to the camera
  const paced = playback.playing.peek() && playback.smoothPlayback.peek();
  const dirty = takeDirty();
  if (!paced) pace.pause();
  const due = !paced || pace.due(now, stageQuality.screenFrameMs(), FRAMES_PER_SECOND * playback.speed.peek());
  const start = paced && due ? performance.now() : 0;
  if (due || dirty) presentFrame();
  if (takeDirty() || dirty) {
    const level = stageQuality.level(now);
    applyQuality(level, outlines.value);
    recordLevel(level);
    if (paced && due) pace.draw(now, start, drawView);
    else drawView();
    stageQuality.drawn(now, level);
  }
  // The level returns to full once the settle time passes, and that full frame is drawn by a redraw asked for here. While
  // the level is not full, each frame asks, so the return to full is not missed.
  const settles = stageQuality.settlesAt();
  if (settles !== null && (now >= settles || currentLevel() !== "full")) requestRender();
}

function drawView(): void {
  syncClip();
  framesDrawn += 1;
  renderer.render(scene, camera.value);
  renderTriad(false, inset);
  drawLiveTriad(inset);
  showZoom();
  for (const listener of drawn.splice(0)) listener();
}

const drawn: (() => void)[] = [];
export function nextFrame(): Promise<void> {
  requestRender();
  return new Promise((done) => drawn.push(done));
}

function showZoom(): void {
  const times = shownNow() / fitValue.value;
  zoomLabel.value = Number.isFinite(times) ? `${zoomText(times)}×` : "";
}

function zoomText(times: number): string {
  return times >= WHOLE_FROM ? String(Math.round(times)) : String(Number(times.toFixed(1)));
}

controls.addEventListener("change", () => {
  pace.reset();
  requestRender();
});
window.addEventListener("resize", resize);
// The dock moves the stage by a transform. Refresh the inset and trackball bounds when the CSS inputs change.
const moved = new MutationObserver(() => {
  inset = dockInset();
  controls.handleResize();
  if (sceneShown()) requestRender(); // the start screen has no triad
});
moved.observe(document.documentElement, { attributes: true, attributeFilter: ["data-dock", "data-scene"] });
stage.closest("main")?.addEventListener("transitionend", (event) => {
  if (event.propertyName === "transform") controls.handleResize();
});
// The first frame can run before the page fonts and the triad's axis font are ready; redraw once they are.
document.fonts?.ready.then(requestRender);
// The page's data-motion follows the play state (the CSS hides the player bar with no trajectory).
mirrorToPage(playback, document.documentElement);

export function startFrames(present: () => void): void {
  presentFrame = present;
  frame();
}
