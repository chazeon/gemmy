// The live selection (phase-4 contract §6.3, R18.2, R32): what the page holds while an object is selected. It is an entity, the
// instance last picked or opened, and the collection they are in, all in live keys: each rule in a key is the rule's session id,
// so deleting an earlier rule does not rebind the selection to another one. The shown document names its rules by index, so a
// selection is turned into live keys when it is made, and found again in a document through the ids of the revision that drew
// that document. An entity with no record in the document is not drawn; the selection stays, and the card says so.
import { type Scene } from "@/core/model/scene";
import { type RuleIds } from "@/core/model/session";
import { type Collection, documentKey, entriesOf, instancesOf, liveKey, type RuleCollection } from "./locate";

// The collections a user can select: arrows have no card and no address.
export type SelectableCollection = Exclude<Collection, "arrows">;

// A selection in live keys. `instance` is the copy the user picked (or the address named), which the highlight and the address
// stay on while that copy is drawn.
export interface LiveSelection {
  readonly collection: SelectableCollection;
  readonly entity: string;
  readonly instance: string;
}

// The instance of a document that a live selection stands on, in the document's own keys.
export interface Found {
  readonly instance: string;
  readonly entity: string;
}

const hasRule = (collection: Collection): collection is RuleCollection =>
  collection === "bonds" || collection === "polyhedra" || collection === "clusters";

// A document key in live form: its rule index is replaced by the session id of the revision that drew the document.
function toLive(collection: Collection, key: string, ids: RuleIds): string {
  return hasRule(collection) ? liveKey(collection, key, ids) : key;
}

// A live key in the document's form, or null when the revision has no rule with that id.
function toDocument(collection: Collection, key: string, ids: RuleIds): string | null {
  return hasRule(collection) ? documentKey(collection, key, ids) : key;
}

// The selection of one instance of a document: its own key and its entity, as live keys.
export function selectionOf(
  doc: Scene,
  ids: RuleIds,
  at: { collection: SelectableCollection; instance: string },
): LiveSelection {
  const entry = entriesOf(doc, at.collection).find((candidate) => candidate.instance === at.instance)!;
  return {
    collection: at.collection,
    entity: toLive(at.collection, entry.entity, ids),
    instance: toLive(at.collection, at.instance, ids),
  };
}

// The copy the selection stands on, as the document of the revision with `ids` names it (null: the revision has no such rule).
export function instanceIn(selected: LiveSelection, ids: RuleIds): string | null {
  return toDocument(selected.collection, selected.instance, ids);
}

// The entity in document keys, or null when an edit removed its rule.
export function entityIn(selected: LiveSelection, ids: RuleIds): string | null {
  return toDocument(selected.collection, selected.entity, ids);
}

// Where the selection is in a document drawn under `ids`: the copy it stands on while that copy is drawn, else the first
// copy of its entity in pickable order (a periodic copy or an epoch of the same entity, so the selection follows the object
// across a fold). Null when the entity is not drawn.
export function findSelection(doc: Scene, ids: RuleIds, selected: LiveSelection): Found | null {
  const entity = entityIn(selected, ids);
  if (entity === null) return null;
  const copies = instancesOf(doc, selected.collection, entity);
  const own = instanceIn(selected, ids);
  const instance = own !== null && copies.includes(own) ? own : copies[0];
  return instance === undefined ? null : { instance, entity };
}
