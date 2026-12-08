// The atom table of a read: frame 1's atoms, in its file order, from what the
// decoder gave for them. The decoder's names already carry the type map and the species rules (a VASP species line, an
// extended XYZ's species column, a dump's element column, a LAMMPS type's label), so a label here is a name; what this
// file adds is the element of each atom.
import { type AtomTable } from "@/core/model/atoms";
import { DUMMY_ELEMENT, elementByMass, elementOfLabel, elementSymbol } from "@/core/model/elements";
import { type DecodedRun } from "../read-types";
import { wordsOf } from "../text-column";

// The table of a run's first frame: row k is atom k (R0, nothing is sorted).
export function atomTableOf(run: DecodedRun): AtomTable {
  const { frames, header } = run;
  const count = header.atomCount;
  const labels = labelsOf(run, count);
  return {
    count,
    sourceId: frames.ids === null ? null : wordsOf(frames.ids, 0, count),
    label: labels,
    element: elementsOf(run, count, labels),
    residue: frames.residueOf === null ? null : frames.residueOf.slice(0, count),
    residues: frames.residues === null ? [] : [...frames.residues],
    type: frames.types === null ? null : frames.types.slice(0, count),
  };
}

// The style key of each decoder row. A CIF's labels are dropped (its atoms are keyed by element, as the Python reader
// does); every other format's names are the keys, with LAMMPS refinements: a type the decoder has a label for (the map
// or the file's type labels, already the winner of R8) is keyed by that label, then for a type with no label a data
// file's Masses comment that names an element, and a dump with no type column but a mass column is keyed by
// the element its mass names.
function labelsOf(run: DecodedRun, count: number): string[] {
  const { names, types, typeLabels, massComments, masses } = run.frames;
  return (names ?? []).slice(0, count).map((name, row) => {
    if (run.header.format === "cif") return elementOfLabel(name) ?? DUMMY_ELEMENT;
    if (types === null) {
      const byMass = masses !== null && elementOfLabel(name) === DUMMY_ELEMENT ? elementByMass(masses[row]) : undefined;
      return byMass ?? name;
    }
    const labeled = typeLabels?.get(types[row]);
    if (labeled !== undefined) return labeled;
    const comment = massComments?.get(types[row]);
    const unlabeled = name === String(types[row]);
    return unlabeled && comment !== undefined && elementOfLabel(comment) !== undefined ? comment : name;
  });
}

// The element of each decoder row: the label's element (the map, a species label and an element column all arrive as
// labels), else the element column's symbol; the dummy X names no element, so the one element the atom's mass names is
// taken, else X.
function elementsOf(run: DecodedRun, count: number, labels: readonly string[]): string[] {
  const { elements, masses } = run.frames;
  return Array.from({ length: count }, (_, row) => {
    const column = elements === null ? undefined : elementSymbol(elements[row]);
    const element = elementOfLabel(labels[row]) ?? column;
    if (element !== undefined && element !== DUMMY_ELEMENT) return element;
    const mass = masses === null ? undefined : elementByMass(masses[row]);
    return mass ?? DUMMY_ELEMENT;
  });
}
