import { type AtomId } from "./ids";

// The atoms of a read: one row per atom, in canonical order (the row's place in frame 1, in file order; nothing is sorted).
export interface AtomTable {
  readonly count: number;
  readonly sourceId: readonly string[] | null; // the file's own ids as written, in frame 1's file order; null when the file has none
  readonly label: readonly string[]; // style key per atom
  readonly element: readonly string[]; // element symbol per atom, or "X"
  readonly residue: Int32Array | null; // index into residues, -1 for none
  readonly residues: readonly ResidueRecord[];
  readonly type: Int32Array | null; // LAMMPS type per atom
}

export interface ResidueRecord {
  readonly name: string;
  readonly firstAtom: AtomId;
}

// The atoms a neighbor search leaves out at a cutoff: those too far from the origin for the search to hold (only possible on
// an open axis or with no cell, on the folded basis). `atoms` are their file indices, sorted. Such an atom stays in the table
// and in every frame; it has no pairs.
export interface FarMask {
  readonly cutoff: number;
  readonly atoms: Int32Array;
}
