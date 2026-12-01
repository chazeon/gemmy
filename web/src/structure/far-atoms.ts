// Far atoms: the structure without the atoms fastatoms' neighbor list refuses (farAtoms, fastatoms.ts), with the indices
// of the kept atoms, and the one line that says how many were left out. The same rule and wording as compile/far_atoms.py
// (far_note, drop_far_atoms); the test in tests/test_far_atoms.py holds the two to each other.
import type { PartialSite, Structure } from "./structure";

// The line the page's warnings show (and gemmy compile warns with): how many atoms were left out.
export function farNote(count: number): string {
  if (count === 1) return "1 atom far outside the cell was left out.";
  return `${count} atoms far outside the cell were left out.`;
}

// The structure without the far atoms (their indices in the structure's atoms `far`). `kept` gives each kept atom's index in
// the given structure, or null when nothing is left out. A partly occupied site follows its atom; a dropped atom's site goes.
export function keptAtoms(
  structure: Structure,
  far: readonly number[],
): { structure: Structure; kept: number[] | null } {
  if (far.length === 0) return { structure, kept: null };
  const gone = new Set(far);
  const kept: number[] = [];
  for (let i = 0; i < structure.atoms.length; i++) if (!gone.has(i)) kept.push(i);
  return { structure: pickAtoms(structure, kept), kept };
}

// The structure with only the atoms `kept` (indices in the structure), in that order. A partly occupied site follows its atom.
export function pickAtoms(structure: Structure, kept: readonly number[]): Structure {
  const newIndex = new Map(kept.map((old, fresh) => [old, fresh] as const));
  const partial: PartialSite[] = [];
  for (const site of structure.partial) {
    const fresh = newIndex.get(site.index);
    if (fresh !== undefined) partial.push({ index: fresh, occupants: site.occupants });
  }
  return { ...structure, atoms: kept.map((i) => structure.atoms[i]), partial };
}
