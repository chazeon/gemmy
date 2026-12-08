// Picking: a click selects the atom, bond, polyhedron or cluster under it, shows its readout and highlights it in the scene. A hit
// names a record of the drawn frame (view/scene/slot-pick.ts ownerOf), and a piece that the frame does not draw gives no hit. The
// selection is a live entity (build/selection/live.ts) that outlives the frame it was picked in: each frame that is drawn lights
// the selection's copy again, and an entity the frame does not draw keeps its card with nothing lit. A pick also opens the details
// card (panels.ts); the readout's text comes from readout.ts.

import { signal } from "@preact/signals-core";
import * as THREE from "three";
import { type SampleFrames } from "@/build/engine/run-types";
import { type CommittedSample } from "@/build/engine/types";
import {
  type Found,
  instanceIn,
  type LiveSelection,
  type SelectableCollection,
  selectionOf,
} from "@/build/selection/live";
import { POINTER_SLOP_PX } from "@/core/config";
import { glideTarget } from "@/view/camera/view";
import { slotsOf } from "@/view/draw-data/slot-lookup";
import { type SlotLayout } from "@/view/draw-data/slot-types";
import { showDetails } from "@/view/page/panels";
import { renderer } from "@/view/render/draw";
import { type Owned, ownerOf, pickProxies, type RecordRef } from "@/view/scene/slot-pick";
import { camera, requestRender } from "@/view/state";
import { type Click, clickAfter } from "./click";
import { committedDocument, type Drawn, drawn } from "./committed";
import { highlightRecord, isLit, litMesh } from "./highlight";
import { describe } from "./readout";
import { selectedCopy, selectedScene } from "./selection-sample";

// The selection: the live entity picked, or null. It survives a new frame, a new revision and a new scene (the same file).
export const selection = signal<LiveSelection | null>(null);

// The user's picks: bumped once for each click that hits an object, so a second click on the same object is a new pick. The
// dock reveals and flashes the object's folder on this signal only (app/react/inspector/inspector.tsx), never on playback, a live
// refresh or the load's own selection.
export const picks = signal(0);

// Whether something is selected and drawn (the pivot rule, app/stage/pivot.ts).
export const hasSelection = (): boolean => isLit();

// The atom's highlight while an atom is selected, for the browser tests (app/shell/test-hooks.ts); null otherwise.
export function highlightedAtom(): THREE.Mesh | null {
  return selection.peek()?.collection === "atoms" ? litMesh() : null;
}

// Whether a record's pieces are drawn on the frame.
function isShown(layout: SlotLayout, record: RecordRef): boolean {
  return slotsOf(layout, record).some((slot) => layout.shown[slot]);
}

// The record of the drawn frame that the selection stands on, or null when its entity is not drawn on the frame. The copy picked
// is used while it is drawn, which costs no sampling; when it is not, the entity's first copy in the frame's document stands in.
function recordOf(frame: Drawn, selected: LiveSelection): RecordRef | null {
  const ids = frame.publication.ruleIds;
  const { collection } = selected;
  const own = instanceIn(selected, ids);
  if (own !== null && isShown(frame.publication.layout, { collection, key: own })) return { collection, key: own };
  const found = selectedCopy(frame, selected);
  return found === null ? null : { collection, key: found.instance };
}

// Where the selection is in the drawn frame's document: its copy and entity under the document's own keys, or null when the
// entity is not drawn (the card says so).
export function selectionFound(): Found | null {
  const frame = drawn.peek();
  const selected = selection.peek();
  if (frame === null || selected === null) return null;
  return selectedCopy(frame, selected);
}

// The readout follows the committed frame. A held interpolation within that frame needs no new measurement.
let cardSample: {
  selection: LiveSelection;
  store: Drawn["publication"]["store"];
  rules: Drawn["publication"]["layout"]["run"]["rules"];
  style: number;
  k: number;
  recordsK: number | undefined;
} | null = null;

export function describeSelection(): void {
  const selected = selection.peek();
  const frame = drawn.peek();
  if (selected === null || frame === null) {
    if (cardSample !== null) describe(null, null);
    cardSample = null;
    return;
  }
  const { store, styleRevision: style, layout } = frame.publication;
  const { rules } = layout.run;
  const { k, recordsK } = frame.sample;
  if (
    cardSample?.selection === selected &&
    cardSample.store === store &&
    cardSample.rules === rules &&
    cardSample.style === style &&
    cardSample.k === k &&
    cardSample.recordsK === recordsK
  )
    return;
  cardSample = { selection: selected, store, rules, style, k, recordsK };
  const { collection, entity } = selected;
  const found = selectedCopy(frame, selected);
  const doc = found === null ? null : selectedScene(frame, { collection, instance: found.instance });
  describe({ collection, entity, found }, doc);
}

// Selects (or clears the selection) and redraws. The readout and the card follow the selection on the next frame
// (app/stage/presenter.ts).
export function select(next: LiveSelection | null): void {
  selection.value = next;
  refreshSelection();
}

// The drawn frame changed (the stage's motion published it, or a new scene came): the selection is lit on it again, on the copy it
// stands on there. Nothing is lit when the selection is none or its entity is not drawn.
export function refreshSelection(): void {
  const frame = drawn.peek();
  const selected = selection.peek();
  highlightRecord(frame, frame === null || selected === null ? null : recordOf(frame, selected));
  requestRender();
}

// ---- picking ----
// What a click can hit: the meshes of the groups that are shown, in collections a card describes. The arrows have none.
const SELECTABLE: ReadonlySet<string> = new Set(["atoms", "bonds", "polyhedra", "clusters"]);

// Whether a mesh and every group above it is shown (the Show toggles hide groups and meshes).
function isShown3d(object: THREE.Object3D | null): boolean {
  return object === null || (object.visible && isShown3d(object.parent));
}

// What a ray is cast at: the committed sample drawn on the CPU, on demand (view/scene/slot-pick.ts), for the groups a click can pick
// and that are shown. A proxy is shown when the mesh that draws its group is.
function pickableObjects(frame: Drawn): THREE.Object3D[] {
  const proxies = pickProxies(frame.meshes, frame.publication.layout, drawInput(frame));
  return [...proxies.instances, ...proxies.solids].filter(
    (proxy) => SELECTABLE.has(proxy.userData.collection) && isShown3d(proxy.userData.draw),
  );
}

// What a drawn frame was drawn from.
function drawInput(frame: Drawn): { frames: SampleFrames; sample: CommittedSample } {
  return { frames: frame.publication.store.frames, sample: frame.sample };
}

// A hit with the record it lands on.
interface Hit {
  hit: THREE.Intersection;
  owned: Owned;
}

const ray = new THREE.Raycaster();

// Whether a hit is on a see-through solid, which does not block the atoms behind its front.
function isGhost({ owned }: Hit): boolean {
  return owned.piece.kind === "faces" && (owned.piece.mesh.material as THREE.Material).transparent;
}

// The nearest hit under a screen position, or null. A ghost is taken only when nothing else is hit.
function hitAt(clientX: number, clientY: number): Hit | null {
  const frame = drawn.peek();
  if (frame === null) return null;
  const r = renderer.domElement.getBoundingClientRect();
  const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera.value);
  const hits = ray.intersectObjects(pickableObjects(frame), false).flatMap((hit): Hit[] => {
    const owned = ownerOf({ meshes: frame.meshes, layout: frame.publication.layout, input: drawInput(frame) }, hit);
    return owned === null ? [] : [{ hit, owned }];
  });
  return hits.find((candidate) => !isGhost(candidate)) ?? hits[0] ?? null;
}

// The world point a screen position hits (the atoms, bonds and polyhedra a click can pick), or null when it hits nothing.
// Rotation pivots on the ray to this point (view/camera/view.ts).
export function pickPointAt(clientX: number, clientY: number): THREE.Vector3 | null {
  const found = hitAt(clientX, clientY);
  return found ? found.hit.point.clone() : null;
}

// The selection of the record a hit landed on, in live keys.
function selectionOfHit({ owned }: Hit, frame: Drawn): LiveSelection {
  const { collection, key } = owned as { collection: SelectableCollection; key: string };
  return selectionOf(committedDocument()!.document, frame.publication.ruleIds, { collection, instance: key });
}

// A click is a press and a release close together; a drag (a rotate) is not a pick. Whether two clicks are a double-click is
// clickAfter (app/stage/click.ts). Pointer events give a mouse and a double-tap the same way, so touch needs no code.
let pressedAt: [number, number] | null = null;
let lastClick: Click | null = null;

// Whether this click completes a double-click.
function completesDoubleClick(e: PointerEvent): boolean {
  const next = clickAfter(lastClick, { at: e.timeStamp, x: e.clientX, y: e.clientY });
  lastClick = next.last;
  return next.double;
}

// Wires the canvas's clicks. `releaseRotation` lets go of the rotation's pivot when a click clears the selection (the
// pivot's own module is pivot.ts; main.ts passes it, so picking.ts and pivot.ts do not import each other).
export function wirePicking(releaseRotation: () => void): void {
  renderer.domElement.addEventListener("pointerdown", (e) => {
    pressedAt = [e.clientX, e.clientY];
  });
  renderer.domElement.addEventListener("pointerup", (e) => {
    if (!pressedAt) return;
    if (Math.hypot(e.clientX - pressedAt[0], e.clientY - pressedAt[1]) > POINTER_SLOP_PX) return;
    const double = completesDoubleClick(e);
    const found = hitAt(e.clientX, e.clientY);
    select(found === null ? null : selectionOfHit(found, drawn.peek()!));
    // A pick that hits something opens the details card (view/page/panels.ts) and is a pick for the dock (picks above). Only a user
    // pick does this: a programmatic selection does not.
    if (found) {
      picks.value += 1;
      showDetails(true);
    }
    // The pivot follows the selection. Only a double-click sets it (the glide makes the hit the target); a single click
    // on another object leaves it where it is, and clearing the selection (a click on empty space, or Esc) lets it go.
    if (double && found) glideTarget(found.hit.point);
    else if (!found) releaseRotation(); // a double-click on empty space is a click on empty space: it lets go
  });
}
