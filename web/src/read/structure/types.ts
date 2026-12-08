import { DUMMY_ELEMENT } from "@/core/model/elements";
import { type TypeCensus, type TypeMap, type TypeSignature } from "@/core/model/trajectory";

// A dump's type that its atoms' mass column named: its atoms have an element, so the type is resolved. Only a
// dump has a mass column that names elements; `types` are the atoms' type numbers.
export function namedByMass(
  format: string,
  atoms: readonly { readonly element: string }[],
  types: ArrayLike<number>,
  type: number,
): boolean {
  return format === "lammps-dump" && atoms.some((atom, k) => types[k] === type && atom.element !== DUMMY_ELEMENT);
}

// A type map comes from the config (strict: it must name every type, and errors are the config's) or from the page
// (lenient: it may name some types, and the page asks for the rest).
//
// A map with entries. An empty map is no map: a config without a `types` key has one.
export function hasEntries(map: TypeMap | undefined): map is TypeMap {
  return map !== undefined && Object.keys(map).length > 0;
}

// The type numbers of the atoms that stayed unresolved, sorted and without repeats. `labels` are the per-atom labels
// and `types` the per-atom type array of a LAMMPS file. fastatoms labels an unresolved atom with its type number, so an
// atom is unresolved exactly when its label is that number (a type the map names "X" is resolved, its label is "X").
export function unresolvedTypes(labels: readonly string[], types: ArrayLike<number>): number[] {
  const found = new Set<number>();
  labels.forEach((label, k) => {
    if (label === String(types[k])) found.add(types[k]);
  });
  return [...found].sort((a, b) => a - b);
}

// The entries of a map for the types a file leaves unresolved: a saved map may name types this file does not have.
export function restrictMap(map: TypeMap, unresolved: readonly number[]): TypeMap {
  const kept: Record<number, string> = {};
  for (const type of unresolved) {
    if (map[type] !== undefined) kept[type] = map[type];
  }
  return kept;
}

// The type numbers of the atoms that a map leaves out, sorted and without repeats. A config's map must name all of them
// (checkConfigMap in read-prep.ts); a page's map may leave some out.
export function unmappedTypes(types: ArrayLike<number>, map: TypeMap): number[] {
  const named = new Set(Object.keys(map).map(Number));
  return [...new Set(Array.from(types))].filter((type) => !named.has(type)).sort((a, b) => a - b);
}

// Whether a signature says more than the ids: a file with masses or named types is informative, one with only its ids is not.
export function isInformative(signature: TypeSignature): boolean {
  return signature.masses !== null || signature.labels !== null;
}

// The census of a file's types: `labels` and `types` are per atom (fastatoms's labels and the "type" array), and
// `masses` the per-atom "masses" array when the file has one. Each id is described by its first atom. `framed` is the
// file's own (TypeCensus.framed).
export function typeCensusOf(
  labels: readonly string[],
  types: ArrayLike<number>,
  masses: ArrayLike<number> | null,
  framed: boolean,
): TypeCensus {
  const firstAtom = new Map<number, number>();
  const counts: Record<number, number> = {};
  for (let k = 0; k < types.length; k++) {
    if (!firstAtom.has(types[k])) firstAtom.set(types[k], k);
    counts[types[k]] = (counts[types[k]] ?? 0) + 1;
  }
  const ids = [...firstAtom.keys()].sort((a, b) => a - b);
  const atomOf = (id: number) => firstAtom.get(id) ?? 0;
  const namedLabels = ids.map((id) => (labels[atomOf(id)] === String(id) ? null : labels[atomOf(id)]));
  const named = namedLabels.some((label) => label !== null);
  return {
    signature: {
      types: ids,
      masses: masses === null ? null : ids.map((id) => masses[atomOf(id)]),
      labels: named ? namedLabels : null,
    },
    counts,
    framed,
  };
}
