import { elementByMass } from "@/core/model/elements";
import { type TypeCensus } from "@/core/model/trajectory";
import { MULTI_FRAME_ROWS } from "./read-prep";
import { type DecodedRun } from "./read-types";
import { type ReaderEntry } from "./readers";
import { type Structure } from "./structure";
import { wordsOf } from "./text-column";
import { namedByMass, typeCensusOf, unresolvedTypes } from "./types";

// The LAMMPS types of a file: the types the map and the file leave without an element, and the census. A file with no type
// column (or a format with no type numbers) has neither. The labels are fastatoms' (labelsOf).
export function typesOf(
  run: DecodedRun,
  structure: Structure,
  reader: ReaderEntry,
  mapped: boolean,
): { unresolved: number[]; census: TypeCensus | null } {
  const { frames, header } = run;
  if (!reader.typeNumbers || frames.types === null) return { unresolved: [], census: null };
  const count = header.atomCount;
  const types = frames.types.slice(0, count);
  const labels = labelsOf(run, structure, reader, mapped);
  const masses =
    reader.fastatomsFormat === "lammps-data" && frames.masses !== null ? frames.masses.slice(0, count) : null;
  return {
    unresolved: unresolvedTypes(labels, types).filter(
      (type) => !namedByMass(reader.fastatomsFormat, structure.atoms, types, type),
    ),
    census: typeCensusOf(labels, types, masses, MULTI_FRAME_ROWS.has(reader.fastatomsFormat)),
  };
}

// The label fastatoms gives each atom, which the census and the unresolved types read. With a map, the label is the atom's
// style key. A data file with no map names a type that has no label of its own by the element its mass names, else its type
// number (fastatoms' own labels: the Masses comment does not name them, so a mass-only type is Mg, not its number).
function labelsOf(run: DecodedRun, structure: Structure, reader: ReaderEntry, mapped: boolean): string[] {
  const { frames } = run;
  const { types, masses, typeLabels } = frames;
  return structure.atoms.map((atom, k) => {
    if (mapped || reader.fastatomsFormat !== "lammps-data" || types === null || masses === null) return atom.styleKey;
    if (typeLabels?.has(types[k])) return atom.styleKey;
    return elementByMass(masses[k]) ?? String(types[k]);
  });
}

// The ids of frame 1 as the file writes them (text, compared as text), or null when the run has no id column.
export function idsOf(run: DecodedRun): readonly string[] | null {
  const { ids } = run.frames;
  return ids === null ? null : wordsOf(ids, 0, run.header.atomCount);
}
