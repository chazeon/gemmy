import { type AtomId, type FrameIndex } from "./ids";

export type ReadNote =
  | { readonly kind: "dropped-tail"; readonly kept: number }
  | { readonly kind: "half-cell"; readonly frame: FrameIndex; readonly atoms: readonly AtomId[] }
  | { readonly kind: "cell-ignored"; readonly frame: FrameIndex }
  | { readonly kind: "far-atom"; readonly frame: FrameIndex; readonly atom: AtomId };

export interface ReadFailure {
  readonly frame: FrameIndex;
  readonly stage: "scan" | "decode" | "normalize";
  readonly text: string;
}

// A format's name, as the readers table names it (read/structure/readers.ts OPENABLE_FORMATS).
export type FormatName = string;

// The LAMMPS type map. LAMMPS files give atoms a type number, not an element. A map says what each type is, as a label
// such as "Fe1"; fastatoms takes the element from the label. A type the map and the file do not resolve gets the dummy
// element "X" and the type number as its label.
export type TypeMap = Readonly<Record<number, string>>;

// What a file's types are, per type id: the ids (sorted, distinct), each id's mass (null when the file has no Masses)
// and each id's label (a null entry for a type with no name; null overall when no type has one).
export interface TypeSignature {
  types: number[];
  masses: number[] | null;
  labels: (string | null)[] | null;
}

// What a file's types are, in one pass over its atoms: the signature, and each id's atom count in the frame read.
export interface TypeCensus {
  signature: TypeSignature;
  counts: Record<number, number>;
  framed: boolean; // whether the file can hold several frames: then the counts are of the frame read
}

// A saved type map: a name, the map and the file's type signature. Matched by its signature, never by its place in a list.
export interface TypePreset {
  name: string;
  types: TypeMap;
  signature: TypeSignature;
}
