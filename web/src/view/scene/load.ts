// Build (or rebuild) everything drawn from a run publication (view/draw-data/run-publication.ts): its slot layout installed as
// meshes (view/scene/slot-meshes.ts) under the structure's root, and drawn at the head's first frame. A loaded scene is the
// publication of one frame. The framing numbers come from view/scene/bounds.ts (the Blender frame).
import { Vector3 } from "three";
import { rowsOf } from "@/build/engine/sample";
import { type CommittedSample } from "@/build/engine/types";
import { type Vec3 } from "@/core/model/ids";
import { baseDistance } from "@/view/camera/framing";
import { controls, orthoCamera } from "@/view/camera/rig";
import { ZOOM_MAX, ZOOM_MIN } from "@/view/camera/view-state";
import { type RunPublication } from "@/view/draw-data/run-publication";
import {
  arrowShapes,
  boxMaterial,
  displayBoxMaterial,
  disposeScene,
  edgeMaterial,
  placedOutline,
  root,
} from "@/view/render/draw";
import { type LoadedScene, loaded } from "@/view/state";
import { type Bounds } from "./bounds";
import { drawSlots, installSlots, type SlotLook } from "./slot-meshes";

// The orthographic far plane, in structure sizes from the camera. Only the orthographic camera's far plane is fixed
// here: the perspective one moves with the camera (view/camera/view.ts syncClip).
const ORTHO_FAR_EXTENTS = 40;

// The renderer's objects the meshes are made with (slot-meshes.ts takes them in, so it creates no renderer).
const LOOK: SlotLook = {
  shapes: arrowShapes,
  outline: placedOutline,
  edges: edgeMaterial,
  cellBox: boxMaterial,
  displayBox: displayBoxMaterial,
};

// The sample a publication is first drawn at: its first frame, at rest, under the publication's own revisions.
function firstSampleOf(publication: RunPublication): CommittedSample {
  return {
    topologyRevision: 0,
    styleRevision: publication.styleRevision,
    k: publication.store.frames.firstAvailable,
    alphaEff: 0,
  };
}

export function load(publication: RunPublication, bounds: Bounds): void {
  const previous = loaded.peek().publication;
  disposeScene(
    previous?.store.frames !== publication.store.frames || previous.styleRevision !== publication.styleRevision,
  );
  loaded.value = build(publication, bounds);
}

// The publication's objects, built into a new LoadedScene (not yet on show).
function build(publication: RunPublication, bounds: Bounds): LoadedScene {
  const { center, extent } = bounds;
  frame(center, extent);
  const { layout, store } = publication;
  const meshes = installSlots(layout, root, LOOK);
  if (publication.exactSample === undefined)
    drawSlots(meshes, layout, { frames: store.frames, sample: firstSampleOf(publication) });
  return {
    publication,
    center,
    extent,
    lattice: latticeOf(publication.exactSample === undefined ? layout.run.lattice : store.frames.at(0).cell.lattice),
    atomGroup: meshes.parents.atoms,
    bondGroup: meshes.parents.bonds,
    arrowGroup: meshes.parents.arrows,
    polyGroup: meshes.parents.polyhedra,
    unitCell: meshes.cellBox,
    displayBox: meshes.displayBox,
    drawn: meshes,
  };
}

// The unit lattice vectors of the first frame's cell: the view buttons look along them.
function latticeOf(lattice: Float64Array): Vector3[] {
  return rowsOf(lattice.subarray(0, 9)).map((row) => new Vector3(...row).normalize());
}

// Puts the structure's center at the origin, and sets the camera's distance limits and far plane from its size.
function frame(center: Vec3, extent: number): void {
  root.position.set(-center[0], -center[1], -center[2]);
  orthoCamera.far = extent * ORTHO_FAR_EXTENTS;
  controls.minDistance = baseDistance(extent) / ZOOM_MAX;
  controls.maxDistance = baseDistance(extent) / ZOOM_MIN;
}
