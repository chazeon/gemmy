// Putting a scene on the stage. Showing a scene sets its view (the address's #view, else the rotated view), selects the
// polyhedron nearest the middle and opens the readout. A file shown again restores the view and selection it was left with
// (memoryOfStage). A live scene's new version is loaded in place instead, so the view and the selection stay as the user left
// them. The stage's controls are set up here too.
import * as THREE from "three";
import { batch, effect } from "@preact/signals-core";
import {
  camera,
  type PolyTarget,
  type Target,
  loaded,
  outlines,
  showAtoms,
  showBonds,
  showDisplayBox,
  showShapes,
  showUnitCell,
} from "../state";
import { viewNow, setView } from "../camera/view";
import type { ViewState } from "../camera/view-state";
import { controls, outlineMaterial, root } from "../render/draw";
import { resize } from "../render/loop";
import { sceneBounds } from "../scene/bounds";
import { load } from "../scene/load";
import type { ViewPose } from "../camera/viewhash";
import type { Scene } from "../types";
import { captureMode } from "./capture";
import { applyPose, watchView } from "./share";
import { keyOf, targetOfKey } from "./selection-key";
import { select, selection } from "./picking";
import { dist } from "./readout";
import { detailsStartsOpen, inspectorStartsOpen, showDetails, showInspector } from "./panels";
import { showRotated } from "./views";

// ---- how the controls feel ----
// The feel of a drag on the stage: how far it turns, zooms and pans the view (three's orbit controls), with no easing
// after the drag ends.
const DRAG_FEEL = { rotateSpeed: 3, zoomSpeed: 1.2, panSpeed: 0.8, staticMoving: true };

// What a file keeps while another file is on the stage: its camera (the view's target is the pivot) and the identity of its
// selection (ui/selection-key.ts), which is null when nothing is selected.
export interface FileMemory {
  view: ViewState;
  selection: string | null;
}

export function memoryOfStage(): FileMemory {
  const target = selection.peek();
  return { view: viewNow(), selection: target ? keyOf(target) : null };
}

// The polyhedron nearest the middle is the one a scene first shows. Its distance is rounded to a micro-unit (1e-6) and a tie goes
// to the first in scene order, so the choice does not depend on floating-point noise.
function nearestPolyhedron(): PolyTarget | null {
  const { center, points, polyTargets } = loaded.value;
  const nearest = polyTargets
    .map((target, index) => ({
      target,
      index,
      away: Math.round(dist(points.get(target.poly.center_point_id)!.position, center) * 1e6),
    }))
    .sort((p, q) => p.away - q.away || p.index - q.index)[0];
  return nearest?.target ?? null;
}

// Shows a scene. A file with a memory keeps its view and selection; otherwise the view is the address's (or the rotated one) and
// the selection the nearest polyhedron.
export function openScene(doc: Scene, view: ViewPose | null, memory: FileMemory | null): void {
  select(null);
  updateScene(doc);
  if (memory) setView(memory.view);
  else if (view) applyPose(view);
  else showRotated();
  if (captureMode) return; // the stage alone: no selection highlight, no cards, no address writes
  let selected: Target | null = nearestPolyhedron();
  if (memory) selected = memory.selection === null ? null : targetOfKey(memory.selection);
  select(selected);
  // The card opens at the picked object and the dock on a wide screen; a phone opens with both folded (ui/panels.ts).
  showDetails(detailsStartsOpen(selected !== null));
  showInspector(inspectorStartsOpen());
  watchView();
}

// Puts `doc` on the stage, framed to it, and resizes the view to the stage in the same change. A live refresh or a style edit
// keeps the selection: the presenter finds it again in the new scene by its key (ui/picking.ts rebindSelection).
export function updateScene(doc: Scene): void {
  batch(() => {
    load(doc, sceneBounds(doc));
    resize();
  });
}

// ---- the Show flags ----
// The view checks set the flags (react/style-panel/view-section.tsx); the objects they show follow them here. A new scene's objects
// are hidden or shown by the flags too, since they follow `loaded`.
export function wireStage(): void {
  Object.assign(controls, DRAG_FEEL);
  effect(() => {
    loaded.value.atomGroup.visible = showAtoms.value;
  });
  effect(() => {
    loaded.value.bondGroup.visible = showBonds.value;
  });
  effect(() => {
    loaded.value.polyGroup.visible = showShapes.value;
  });
  effect(() => {
    outlineMaterial.visible = outlines.value;
  });
  effect(() => {
    const { unitCell } = loaded.value;
    if (unitCell) unitCell.visible = showUnitCell.value;
  });
  effect(() => {
    const { displayBox } = loaded.value;
    if (displayBox) displayBox.visible = showDisplayBox.value;
  });
}

// What the eye sees of the stage: the camera, the frustum, and the structure's place and the cell box's bounds in the world.
// The test pages read it (ui/test-hooks.ts) to prove a swap moved nothing.
export function stageReading() {
  const cam = camera.value as THREE.OrthographicCamera | THREE.PerspectiveCamera;
  root.updateMatrixWorld(true);
  const { unitCell, displayBox } = loaded.peek();
  const bounds = unitCell ? new THREE.Box3().setFromObject(unitCell) : null;
  const windowBounds = displayBox ? new THREE.Box3().setFromObject(displayBox) : null;
  return {
    position: cam.position.toArray(),
    target: controls.target.toArray(),
    zoom: cam.zoom,
    near: cam.near,
    far: cam.far,
    frustum:
      cam instanceof THREE.OrthographicCamera ? [cam.left, cam.right, cam.top, cam.bottom] : [cam.fov, cam.aspect],
    extent: loaded.peek().extent,
    root: root.position.toArray(),
    box: bounds ? [bounds.min.toArray(), bounds.max.toArray()] : null,
    // The display box's bounds (null: the scene has none, its window is the unit cell), and whether each outline is on show.
    displayBox: windowBounds ? [windowBounds.min.toArray(), windowBounds.max.toArray()] : null,
    // Each layer's Show flag as the scene holds it: the bonds (and arrows) and the shapes (polyhedra) groups.
    shown: {
      unitCell: unitCell?.visible ?? false,
      displayBox: displayBox?.visible ?? false,
      bonds: loaded.peek().bondGroup.visible,
      arrows: loaded.peek().arrowGroup.visible,
      shapes: loaded.peek().polyGroup.visible,
    },
  };
}

// The stage's readings just before and just after the last swapScene, for the test pages.
export const lastSwap: {
  before: ReturnType<typeof stageReading> | null;
  after: ReturnType<typeof stageReading> | null;
} = {
  before: null,
  after: null,
};

// The same structure with more drawn in it (the whole-run scene replacing frame 0's: bonds and shapes arrive, the atoms are
// where they were): the new scene takes the old one's center and size, so the camera, the zoom, the frustum and the box stay as
// they are. A refit is a file's first showing and the user's own fit or reset, never this.
export function swapScene(doc: Scene): void {
  const { center, extent } = loaded.peek();
  lastSwap.before = stageReading();
  batch(() => {
    load(doc, { center, extent });
    resize();
  });
  lastSwap.after = stageReading();
}
