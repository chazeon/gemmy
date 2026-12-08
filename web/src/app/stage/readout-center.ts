// The Center buttons of the selection card: frame the shown object, or look along a cell axis at it (the card's a, b and
// c). They draw the page's camera, so they are apart from the readout's text (app/stage/readout.ts). They act on the object as the
// frame on the canvas draws it, and do nothing for a selection that frame does not draw.
import * as THREE from "three";
import { type SelectableCollection } from "@/build/selection/live";
import { type Vec3 } from "@/core/model/ids";
import { type Scene } from "@/core/model/scene";
import { centerOn } from "@/view/camera/view";
import { loaded } from "@/view/state";
import { committedDocument } from "./committed";
import { selection, selectionFound } from "./picking";
import { lookAlongAt } from "./views";

const vector = (position: Vec3): THREE.Vector3 => new THREE.Vector3(...position);

// The points of a document by key.
function positionsOf(doc: Scene): (key: string) => THREE.Vector3 {
  const points = new Map(doc.points.map((point) => [point.key, point.position]));
  return (key) => vector(points.get(key)!);
}

// The center and size of a box round points, in scene units.
function boxAround(corners: THREE.Vector3[]): { center: THREE.Vector3; size: number } {
  const box = new THREE.Box3().setFromPoints(corners);
  return { center: box.getCenter(new THREE.Vector3()), size: box.min.distanceTo(box.max) };
}

// The Center button's framing: the object's center and size in the document's units. An atom's size is its diameter; a bond's is
// its length plus a radius at each end; a polyhedron's or cluster's is the diagonal of the box round its corners, and its center
// the box's.
function objectBounds(
  doc: Scene,
  at: { collection: SelectableCollection; instance: string },
): { center: THREE.Vector3; size: number } {
  const position = positionsOf(doc);
  switch (at.collection) {
    case "atoms": {
      const atom = doc.atoms.find((record) => record.key === at.instance)!;
      return { center: position(atom.point), size: 2 * atom.radius };
    }
    case "bonds": {
      const bond = doc.bonds.find((record) => record.key === at.instance)!;
      const [a, b] = bond.points.map(position);
      return { center: a.clone().lerp(b, 0.5), size: a.distanceTo(b) + 2 * bond.radius };
    }
    case "polyhedra":
      return boxAround(doc.polyhedra.find((record) => record.key === at.instance)!.ligands.map(position));
    case "clusters":
      return boxAround(doc.clusters.find((record) => record.key === at.instance)!.members.map(position));
  }
}

// The framing of the shown selection, with the origin the structure's middle, or null when nothing is selected or the frame does
// not draw it.
function shownBounds(): { center: THREE.Vector3; size: number } | null {
  const selected = selection.peek();
  const found = selectionFound();
  const sampled = committedDocument();
  if (selected === null || found === null || sampled === null) return null;
  const { center, size } = objectBounds(sampled.document, {
    collection: selected.collection,
    instance: found.instance,
  });
  return { center: center.sub(vector(loaded.value.center)), size };
}

// The Center button: frames the shown object.
export function centerShown(): void {
  const bounds = shownBounds();
  if (bounds) centerOn(bounds.center, bounds.size);
}

// The same, looking along a cell axis (the card's a, b and c).
export function centerShownAlong(axis: "a" | "b" | "c"): void {
  const bounds = shownBounds();
  if (bounds) lookAlongAt(axis, bounds.center, bounds.size);
}
