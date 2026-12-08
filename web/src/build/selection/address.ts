// The selection's address string (docs/ui.md, "Selection in the address"; phase 4 contract §6.3): `atom <ref>`,
// `bond <ref> <ref>` and `polyhedron <center ref> <name>`. The format is frozen, since links depend on it. A ref is a point's
// stored `ref` (the user's atom reference, "5" or "5+1_0_0"), so the address names the image itself and needs no image shift.
// The writer writes the selected instance's own refs; the decoder takes the first record in pickable order whose stored refs
// match, so a link to a periodic copy reopens on that copy.
import { type Scene } from "@/core/model/scene";
import { atomEntity } from "./locate";

// The collections the address format names. Clusters and arrows have no address, so they are not selectable from a link.
export type AddressedCollection = "atoms" | "bonds" | "polyhedra";

// The instance a decoded address names: its collection, its entity and its instance key (the document's own keys).
export interface Decoded {
  readonly collection: AddressedCollection;
  readonly entity: string;
  readonly instance: string;
}

// Each point's stored ref by its key. Every point an address names is an atom image, which always has a ref (only a
// computed cluster centroid is empty), so the lookup is total.
function refsOf(doc: Scene): (pointKey: string) => string {
  const refs = new Map(doc.points.map((point) => [point.key, point.ref]));
  return (pointKey) => refs.get(pointKey)!;
}

// The address of the instance with `instance` as its key in `collection`, or null when the document has no such instance (it
// is not drawn). The bond's refs are in its stored order, and the polyhedron's name is its stored name.
export function addressOf(doc: Scene, collection: AddressedCollection, instance: string): string | null {
  const refOf = refsOf(doc);
  switch (collection) {
    case "atoms": {
      const atom = doc.atoms.find((record) => record.key === instance);
      return atom === undefined ? null : `atom ${refOf(atom.point)}`;
    }
    case "bonds": {
      const bond = doc.bonds.find((record) => record.key === instance);
      return bond === undefined ? null : `bond ${refOf(bond.points[0])} ${refOf(bond.points[1])}`;
    }
    case "polyhedra": {
      const poly = doc.polyhedra.find((record) => record.key === instance);
      return poly === undefined ? null : `polyhedron ${refOf(poly.center)} ${poly.name}`;
    }
  }
}

// The instance an address names, or null when no record matches. A bond matches only in its stored order, so a link written
// the other way round (a v5 link) clears the selection (change 22). A ring or centroid link names a point id such as "p3"; no
// point has a ref of that shape, so nothing matches it. Two rules on one pair give two bonds with the same refs, and the
// first in record order is the one picked.
export function decodeAddress(address: string, doc: Scene): Decoded | null {
  const atom = /^atom (\S+)$/.exec(address);
  if (atom !== null) return atomAt(doc, atom[1]!);
  const bond = /^bond (\S+) (\S+)$/.exec(address);
  if (bond !== null) return bondAt(doc, bond[1]!, bond[2]!);
  const poly = /^polyhedron (\S+) (.+)$/.exec(address);
  if (poly !== null) return polyhedronAt(doc, poly[1]!, poly[2]!);
  return null;
}

function atomAt(doc: Scene, ref: string): Decoded | null {
  const refOf = refsOf(doc);
  const atom = doc.atoms.find((record) => refOf(record.point) === ref);
  return atom === undefined ? null : { collection: "atoms", entity: atomEntity(atom.key), instance: atom.key };
}

function bondAt(doc: Scene, first: string, second: string): Decoded | null {
  const refOf = refsOf(doc);
  const bond = doc.bonds.find((record) => refOf(record.points[0]) === first && refOf(record.points[1]) === second);
  return bond === undefined ? null : { collection: "bonds", entity: bond.entity, instance: bond.key };
}

function polyhedronAt(doc: Scene, center: string, name: string): Decoded | null {
  const refOf = refsOf(doc);
  const poly = doc.polyhedra.find((record) => refOf(record.center) === center && record.name === name);
  return poly === undefined ? null : { collection: "polyhedra", entity: poly.entity, instance: poly.key };
}
