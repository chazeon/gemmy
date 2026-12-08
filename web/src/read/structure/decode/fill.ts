// Packing the atoms a read gave into the flat arrays of a DecodedFrames, and the run and result a decode returns from them.
// The atoms are packed frame by frame in fastatoms' row order; the ids and elements are per frame, in file order.

import { zeroCellError } from "@/core/geom/made-up-box";
import { type FrameIndex, type Vec3 } from "@/core/model/ids";
import { type FormatName } from "@/core/model/trajectory";
import { type Atoms } from "../../../../vendor/fastatoms/index.js";
import { dataTypeNames } from "../lammps-data";
import { partialSites } from "../partial";
import { type TypeChoice } from "../read-prep";
import {
  type BatchHeader,
  type CoordinateTriplet,
  type DecodedFrames,
  type DecodedRun,
  type DecodeResult,
} from "../read-types";
import { type PartialSite } from "../structure";
import { columnOfWords, type TextColumn } from "../text-column";
import { headerOf } from "./header";
import { disposeAll, type Read } from "./read-frames";

// What fill packs into flat arrays.
export interface FillSpec {
  readonly name: string; // the file's name, for the zero-cell error
  readonly triplet: CoordinateTriplet;
  readonly flags: boolean;
  readonly origins: readonly Vec3[];
  readonly ids: TextColumn | null; // a dump's ids as written, read in place from its text in file order
  readonly elements: readonly (readonly string[])[] | null; // the element column's symbols
  readonly timesteps: readonly number[] | null;
  readonly typeLabels: ReadonlyMap<number, string> | null; // frame 1
  readonly massComments: ReadonlyMap<number, string> | null; // frame 1
  readonly names: ((atom: Atoms) => string[]) | null; // a frame's names, when they are not fastatoms' labels
  readonly named: boolean; // whether the frames' names are read (else they are left out: no names)
  readonly cif: boolean; // the atoms' element symbols and occupancies are read from a CIF
}

// The fields no format here fills: residues come from chemfiles (decode/chemfiles.ts).
const NO_RESIDUES = { residues: null, residueOf: null } as const;

// The run of one read: its frames packed by fill, and its header. The atoms are released.
export function runOf(
  read: Read,
  spec: FillSpec,
  first: FrameIndex,
  format: FormatName,
  columns: readonly string[] | null,
): DecodedRun {
  const frames = fill(read.atoms, spec, first, read.failure);
  const header: BatchHeader = headerOf(format, atomCountOf(read.atoms), columns, spec.triplet, frames);
  disposeAll(read.atoms);
  return { header, frames };
}

// The runs of a text batch as a result: a run with no frame (its first frame failed) is not returned, and the failure is the
// last run's. A failure ends the list after its valid prefix.
export function resultOf(runs: readonly DecodedRun[]): DecodeResult {
  const last = runs[runs.length - 1];
  return { runs: runs.filter((run) => run.frames.count > 0), failure: last?.frames.failure ?? null };
}

// The atoms per frame of the frames read: frame 1's count (0 for none).
function atomCountOf(atoms: readonly Atoms[]): number {
  return atoms.length === 0 ? 0 : atoms[0].length;
}

// Packs the atoms read into the flat layout of DecodedFrames. The layout needs one atom count, so a frame whose count
// differs from frame 1's ends the prefix with a failure there. The read's own failure, when there is one, follows the atoms.
function fill(atoms: Atoms[], spec: FillSpec, first: FrameIndex, failure: Read["failure"]): DecodedFrames {
  const n = atomCountOf(atoms);
  const differs = atoms.findIndex((frame) => frame.length !== n);
  const count = differs < 0 ? atoms.length : differs;
  const cut =
    differs < 0 ? failure : { index: count, message: `it has ${atoms[differs].length} atoms, not frame 1's ${n}` };
  const hasIds = atoms.length > 0 && atoms[0].arrays.includes("id");
  const lattice = new Float64Array(9 * count);
  const origin = new Float64Array(3 * count);
  const pbc = new Uint8Array(3 * count);
  const coords = new Float64Array(3 * n * count);
  const imageFlags = spec.flags ? new Int32Array(3 * n * count) : null;
  const ids: string[] | null = hasIds && spec.ids === null ? [] : null;
  const types = atoms.length > 0 && atoms[0].arrays.includes("type") ? new Int32Array(n * count) : null;
  const names: string[] = [];
  const elements: string[] | null = spec.elements === null && !spec.cif ? null : [];
  for (let f = 0; f < count; f++) {
    const atom = atoms[f];
    lattice.set(atom.cell, 9 * f);
    origin.set(spec.origins[f], 3 * f);
    pbc.set(
      atom.pbc.map((flag) => (flag ? 1 : 0)),
      3 * f,
    );
    // Fractional positions have no place in a zero cell (the reader's error, named by its file).
    if (spec.triplet.scaled && atom.cell.every((value) => value === 0) && n > 0) throw zeroCellError(spec.name);
    // fastatoms measures its positions from the origin (it subtracts the R1 origin), so they exclude the origin.
    coords.set(spec.triplet.scaled ? atom.getScaledPositions({ wrap: false }) : atom.getPositions(), 3 * n * f);
    if (imageFlags !== null) imageFlags.set(atom.getArray("image") as Float64Array, 3 * n * f);
    if (ids !== null) for (const id of idsOfAtoms(atom)) ids.push(id);
    if (types !== null) types.set(Int32Array.from(atom.getArray("type") as Float64Array), n * f);
    if (spec.named) for (const label of spec.names?.(atom) ?? atom.getLabels()) names.push(label);
    if (elements !== null) for (const symbol of spec.elements?.[f] ?? atom.getChemicalSymbols()) elements.push(symbol);
  }
  return {
    count,
    failure:
      cut === null
        ? null
        : { frame: first + cut.index, stage: "decode", text: `frame ${first + cut.index + 1}: ${cut.message}` },
    lattice,
    origin,
    pbc,
    coords,
    imageFlags,
    ids: spec.ids ?? (ids === null ? null : columnOfWords(ids)),
    names,
    elements,
    types,
    timesteps: spec.timesteps === null ? null : Float64Array.from(spec.timesteps.slice(0, count)),
    typeLabels: spec.typeLabels,
    massComments: spec.massComments,
    masses: count === 0 ? null : massesOf(atoms[0]),
    partial: spec.cif ? partialOf(count > 0 ? atoms[0] : null) : null,
    ...NO_RESIDUES,
  };
}

// A frame's ids from fastatoms' id array: the strings as they are, or a number as its text (an extended XYZ's id column).
function idsOfAtoms(atom: Atoms): string[] {
  return Array.from(atom.getArray("id") as ArrayLike<number | string>, (id) => String(id));
}

// Frame 1's mass of each atom, in row order: a dump's mass column, or the mass of the atom's type in a data file's Masses.
// Null for a format with neither.
function massesOf(atoms: Atoms): Float64Array | null {
  for (const name of ["mass", "masses"]) if (atoms.arrays.includes(name)) return atoms.getArray(name) as Float64Array;
  return null;
}

// R12: frame 1's partly occupied sites, from the occupancy table (the disorder option keeps the site of maximum occupancy).
function partialOf(atoms: Atoms | null): PartialSite[] {
  if (atoms === null) return [];
  const kinds = atoms.arrays.includes("spacegroup_kinds")
    ? (atoms.getArray("spacegroup_kinds") as Float64Array)
    : undefined;
  return partialSites(atoms.info.occupancy, kinds);
}

// R8: the labels of frame 1's types. A data file's own labels (its Atom Type Labels) are each type's name in the first atom
// of that type; the type map's labels win over them. Only a LAMMPS file with a type column has labels; a dump's labels are
// per atom, and so are its names.
export function typeLabelsOf(
  dataText: string | null,
  choice: TypeChoice | undefined,
  atoms: readonly Atoms[],
): ReadonlyMap<number, string> | null {
  if (atoms.length === 0 || !atoms[0].arrays.includes("type")) return null;
  const labels = new Map<number, string>();
  if (dataText !== null) {
    const types = atoms[0].getArray("type") as Float64Array;
    const names = atoms[0].getLabels();
    const labeled = dataTypeNames(dataText).labeled;
    types.forEach((type, row) => {
      if (labeled.has(type) && !labels.has(type)) labels.set(type, names[row]);
    });
  }
  for (const [type, label] of Object.entries(choice?.map ?? {})) labels.set(Number(type), label);
  return labels.size === 0 ? null : labels;
}
