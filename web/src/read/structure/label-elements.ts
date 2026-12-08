// The element of a label, once the page or the config has said it: the labels of a structure that still have no element,
// and the structure with a label-to-element map applied (the config's `labels.elements`, or what the open card picked).
// A reader gives an atom the dummy element when the file and the name guess say none.
import { DUMMY_ELEMENT } from "@/core/model/elements";
import { type Structure } from "./structure";

// A label and the atoms that have it.
export interface LabelCount {
  label: string;
  count: number;
}

// The structure with every atom whose label has an entry in `elements` given that element.
export function withLabelElements(structure: Structure, elements: Readonly<Record<string, string>>): Structure {
  if (Object.keys(elements).length === 0) return structure;
  return {
    ...structure,
    atoms: structure.atoms.map((atom) =>
      Object.hasOwn(elements, atom.styleKey) ? { ...atom, element: elements[atom.styleKey] } : atom,
    ),
  };
}

// The labels whose atoms have no element, in file order, each with its atom count.
export function labelsWithoutElement(structure: Structure): LabelCount[] {
  const counts = new Map<string, number>();
  for (const atom of structure.atoms) {
    if (atom.element === DUMMY_ELEMENT) counts.set(atom.styleKey, (counts.get(atom.styleKey) ?? 0) + 1);
  }
  return [...counts].map(([label, count]) => ({ label, count }));
}
