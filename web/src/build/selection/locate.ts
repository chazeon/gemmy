// Where an entity's instances sit in a scene document (docs/plans/phase-4-contract.md §6.2, §6.3). An entity has one or more
// instances: periodic copies, epochs and hull occurrences share it. The instances come in pickable order, which is the
// document's record order, so a selection picks the first of them as picking does today. An entity with no instance is not
// drawn. Keys are parsed here, not imported from build/engine (its keys module is not a public one of that area).
import { type Scene } from "@/core/model/scene";
import { type RuleIds } from "@/core/model/session";

// The collections a selection can name. The address format names atoms, bonds and polyhedra only (address.ts); clusters and
// arrows have entities too, so the lookup covers them.
export type Collection = "atoms" | "bonds" | "polyhedra" | "clusters" | "arrows";

// An atom's entity is its atom: its instance key without the image shift (§6.2, "<atom>").
export function atomEntity(instance: string): string {
  return instance.slice(0, instance.indexOf("@"));
}

// Every instance of a collection with its entity, in pickable order.
export function entriesOf(
  doc: Scene,
  collection: Collection,
): { readonly instance: string; readonly entity: string }[] {
  switch (collection) {
    case "atoms":
      return doc.atoms.map((atom) => ({ instance: atom.key, entity: atomEntity(atom.key) }));
    case "bonds":
      return doc.bonds.map((bond) => ({ instance: bond.key, entity: bond.entity }));
    case "polyhedra":
      return doc.polyhedra.map((poly) => ({ instance: poly.key, entity: poly.entity }));
    case "clusters":
      return doc.clusters.map((cluster) => ({ instance: cluster.key, entity: cluster.entity }));
    case "arrows":
      return doc.arrows.map((arrow) => ({ instance: arrow.key, entity: arrow.entity }));
  }
}

// The instance keys an entity has in the document, in pickable order. Empty when the entity has no record: it is not drawn.
export function instancesOf(doc: Scene, collection: Collection, entity: string): string[] {
  return entriesOf(doc, collection)
    .filter((entry) => entry.entity === entity)
    .map((entry) => entry.instance);
}

// The "not drawn" test: an entity with no record in the document. The card and the exports read it against the sample they
// drew, so an entity that a later revision dropped is not drawn.
export function isDrawn(doc: Scene, collection: Collection, entity: string): boolean {
  return instancesOf(doc, collection, entity).length > 0;
}

// ---- Rule identity at the boundary (R18.2, R19.1). A document's keys carry each rule as its index in config order; a live
// selection carries the rule's session id, which stays put when an earlier rule is deleted. The converter maps one to the
// other with the lists of the revision that drew the sample.

// The session ids (core/model/session.ts RuleIds) are each kind's list in config order, the revision's own, so an index and an id
// meet on one revision.
export type RuleCollection = "bonds" | "polyhedra" | "clusters";

// Where a key carries its rule, as a field index of the "|"-separated key. A bond's key and entity end with the rule. A
// polyhedron's key and entity have it after the center. A cluster's (and a ring's) key and entity start with it.
const RULE_FIELD: Record<RuleCollection, (fields: readonly string[]) => number> = {
  bonds: (fields) => fields.length - 1,
  polyhedra: () => 1,
  clusters: () => 0,
};

// A document key (or entity) with its rule's index, as the live key with the session id. The document's index is in range
// because the lists are the revision's own.
export function liveKey(collection: RuleCollection, key: string, ids: RuleIds): string {
  if (ids[collection].length === 0) return key; // a scene file has no session ids (R43.1): its keys are its own
  const fields = key.split("|");
  const at = RULE_FIELD[collection](fields);
  fields[at] = ids[collection][Number(fields[at])]!;
  return fields.join("|");
}

// A live key with its session id, as the document key with the rule's index in these lists. Null when no rule of the
// revision has that id (the rule was deleted), so the key names no drawn object.
export function documentKey(collection: RuleCollection, key: string, ids: RuleIds): string | null {
  if (ids[collection].length === 0) return key;
  const fields = key.split("|");
  const at = RULE_FIELD[collection](fields);
  const index = ids[collection].indexOf(fields[at]!);
  if (index < 0) return null;
  fields[at] = String(index);
  return fields.join("|");
}

// The rule a key carries: its index in a document key, its session id in a live key.
export function ruleOf(collection: RuleCollection, key: string): string {
  const fields = key.split("|");
  return fields[RULE_FIELD[collection](fields)]!;
}
