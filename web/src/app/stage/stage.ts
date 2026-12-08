// Putting a scene on the stage. Showing a scene sets its view (the address's #view, else the rotated view), selects the
// polyhedron nearest the middle and opens the readout. A file shown again restores the view and selection it was left with
// (memoryOfStage). A live scene's new version is loaded in place instead, so the view and the selection stay as the user left
// them. The stage's controls are set up here too. The scene is installed (updateScene) and its first frame is drawn and
// published (app/stage/committed.ts) before openScene runs, so an address is decoded against the document the canvas shows.

import { batch, effect } from "@preact/signals-core";
import * as THREE from "three";
import { decodeAddress } from "@/build/selection/address";
import { type LiveSelection, selectionOf } from "@/build/selection/live";
import { type Vec3 } from "@/core/model/ids";
import { type Scene } from "@/core/model/scene";
import { type RuleIds } from "@/core/model/session";
import { controls } from "@/view/camera/rig";
import { fit, setView, viewNow } from "@/view/camera/view";
import { type ViewState } from "@/view/camera/view-state";
import { type Address } from "@/view/camera/viewhash";
import { publicationOfScene, type RunPublication } from "@/view/draw-data/run-publication";
import { captureMode } from "@/view/page/capture";
import { detailsStartsOpen, inspectorStartsOpen, showDetails, showInspector } from "@/view/page/panels";
import { playback } from "@/view/playback/model";
import { root } from "@/view/render/draw";
import { resize } from "@/view/render/loop";
import { applyQuality } from "@/view/render/quality-apply";
import { currentLevel, stageQuality } from "@/view/render/stage-quality";
import { sceneBounds } from "@/view/scene/bounds";
import { load } from "@/view/scene/load";
import { camera, loaded, outlines, showAtoms, showBonds, showDisplayBox, showShapes, showUnitCell } from "@/view/state";
import { committedDocument, drawn, publishDrawn } from "./committed";
import { refreshSelection, select, selection } from "./picking";
import { dist } from "./readout";
import { applyPose, watchView } from "./share";
import { showRotated } from "./views";

// ---- how the controls feel ----
// The feel of a drag on the stage: how far it turns, zooms and pans the view (three's orbit controls), with no easing
// after the drag ends.
const DRAG_FEEL = { rotateSpeed: 3, zoomSpeed: 1.2, panSpeed: 0.8, staticMoving: true };

// What a file keeps while another file is on the stage: its camera (the view's target is the pivot) and its selection as a live
// entity (build/selection/live.ts), which is null when nothing is selected. The entity is kept even when the frame does not
// draw it, so the file reopens on it.
export interface FileMemory {
  view: ViewState;
  selection: LiveSelection | null;
}

export function memoryOfStage(): FileMemory {
  return { view: viewNow(), selection: selection.peek() };
}

// The polyhedron or cluster nearest the middle (its center, or its centroid) is the one a scene first shows. Its distance is rounded
// to a micro-unit (1e-6) and a tie goes to the first in the document's order (polyhedra, then clusters), so the choice does not
// depend on floating-point noise.
function nearestShape(doc: Scene): { collection: "polyhedra" | "clusters"; instance: string } | null {
  const { center } = loaded.value;
  const positions = new Map(doc.points.map((point) => [point.key, point.position]));
  const shapes = [
    ...doc.polyhedra.map((poly) => ({ collection: "polyhedra" as const, instance: poly.key, middle: poly.center })),
    ...doc.clusters.map((cluster) => ({
      collection: "clusters" as const,
      instance: cluster.key,
      middle: cluster.centroid,
    })),
  ];
  const nearest = shapes
    .map((shape, index) => ({ shape, index, away: Math.round(dist(positions.get(shape.middle)!, center) * 1e6) }))
    .sort((p, q) => p.away - q.away || p.index - q.index)[0];
  return nearest === undefined ? null : { collection: nearest.shape.collection, instance: nearest.shape.instance };
}

// The selection an address names in the document on show: the instance whose stored refs match, so a link to a later periodic copy
// opens on that copy. None when no record matches (the exact image is not drawn).
function addressedSelection(address: string, doc: Scene, ids: RuleIds): LiveSelection | null {
  const decoded = decodeAddress(address, doc);
  return decoded === null ? null : selectionOf(doc, ids, decoded);
}

// The selection a scene first shows: the memory's (kept as it was), else the address's, else the nearest polyhedron or cluster.
function openingSelection(start: Address, memory: FileMemory | null): LiveSelection | null {
  if (memory) return memory.selection;
  const frame = drawn.peek();
  const sampled = committedDocument();
  if (frame === null || sampled === null) return null;
  const { document } = sampled;
  const ids = frame.publication.ruleIds;
  if (start.selection !== null) return addressedSelection(start.selection, document, ids);
  const nearest = nearestShape(document);
  return nearest === null ? null : selectionOf(document, ids, nearest);
}

// A scene to show and the session ids of the rules it was compiled under (NO_RULE_IDS for a scene file, R43.1).
export interface Opened {
  doc: Scene;
  ruleIds: RuleIds;
}

// Shows a scene. A file with a memory keeps its view and selection; otherwise the view is the address's (or the rotated one) and
// the selection the address's (none if no object has it), or else the nearest polyhedron or cluster. `key` is the tab's label: the
// stage's moving quality remembers a structure by it.
export function openScene(opened: Opened, start: Address, memory: FileMemory | null, key: string): void {
  select(null);
  stageQuality.structure(key);
  updateScene(opened.doc, opened.ruleIds);
  if (memory) setView(memory.view);
  else if (start.pose) applyPose(start.pose);
  else showRotated();
  if (captureMode) return; // the stage alone: no selection highlight, no cards, no address writes
  const selected = openingSelection(start, memory);
  select(selected);
  // The card opens at the picked object and the dock on a wide screen; a phone opens with both folded (view/page/panels.ts).
  showDetails(detailsStartsOpen(selected !== null));
  showInspector(inspectorStartsOpen());
  watchView();
}

// The first frame of a publication: the sample the install draws.
const FIRST_FRAME = { topologyRevision: 0, styleRevision: 0, k: 0, alphaEff: 0 };

// Installs a publication with its bounds, draws its first frame and publishes that frame as the one the canvas shows.
function install(publication: RunPublication, bounds: { center: Vec3; extent: number }): void {
  batch(() => {
    load(publication, bounds);
    resize();
  });
  if (publication.exactSample === undefined) commitFirstFrame(publication);
}

function commitFirstFrame(publication: RunPublication): void {
  publishDrawn({
    publication,
    meshes: loaded.peek().drawn,
    sample: { ...FIRST_FRAME, styleRevision: publication.styleRevision },
  });
  refreshSelection();
}

// Puts `doc` on the stage, framed to it, and resizes the view to the stage in the same change. A live refresh or a style edit
// keeps the selection: the live entity is lit again on the new frame (app/stage/picking.ts refreshSelection).
export function updateScene(doc: Scene, ruleIds: RuleIds): void {
  install(publicationOfScene(doc, ruleIds), sceneBounds(doc));
}

// ---- the Show flags ----
// The view checks set the flags (app/react/style-panel/view-section.tsx); the objects they show follow them here. A new scene's objects
// are hidden or shown by the flags too, since they follow `loaded`.
export function wireStage(): void {
  Object.assign(controls, DRAG_FEEL);
  playback.onMovedByHand(() => stageQuality.moved(performance.now()));
  // A drag of the trackball is a move from its press to its release. A wheel tick dispatches start and end in one event,
  // so it is a move of no length and the view settles 150 ms after it; a touch pinch dispatches them as its fingers go down
  // and up (three's TrackballControls, checked in node_modules).
  controls.addEventListener("start", () => stageQuality.press(performance.now()));
  controls.addEventListener("end", () => stageQuality.release(performance.now()));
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
    const { unitCell } = loaded.value;
    if (unitCell) unitCell.visible = showUnitCell.value;
  });
  effect(() => {
    const { displayBox } = loaded.value;
    if (displayBox) displayBox.visible = showDisplayBox.value;
  });
  effect(applyStageQuality);
}

export function applyStageQuality(): void {
  applyQuality(currentLevel(), outlines.value);
}

// What the eye sees of the stage: the camera, the frustum, and the structure's place and the cell box's bounds in the world.
// The test pages read it (app/shell/test-hooks.ts) to prove a swap moved nothing.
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

// The same structure with more drawn in it (the whole-run scene replacing frame 1's: bonds and shapes arrive, the atoms are
// where they were): the new scene takes the old one's center and size, so the camera, the zoom, the frustum and the box stay as
// they are. A refit is a file's first showing and the user's own fit or reset, never this.
export function swapScene(publication: RunPublication): void {
  const { center, extent } = loaded.peek();
  if (publication.exactSample === undefined) install(publication, { center, extent });
  else load(publication, { center, extent });
}

// A run's new read (a new read key) on the stage: framed from the new bounds, and the camera fits them (R43.4).
export function reframeScene(publication: RunPublication, bounds: { center: Vec3; extent: number }): void {
  install(publication, bounds);
  fit();
}
