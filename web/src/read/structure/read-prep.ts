// What a read does to the text and the options before fastatoms sees them, shared by the head (head.ts) and the batch
// read (decode/fastatoms.ts): the type map's choice, the text's preparation, the species a VASP 4 file names, and the map
// the reader is given. No wasm is reached from here.

import { elementOfLabel } from "@/core/model/elements";
import { type Vec3 } from "@/core/model/ids";
import { type TypeMap } from "@/core/model/trajectory";
import { LONE_CR } from "./grammar";
import { tiltsInLabelOrder } from "./lammps-data";
import { type ReaderEntry } from "./readers";
import { vasp4CommentSpecies } from "./species-text";
import { hasEntries, unmappedTypes } from "./types";

export interface ReadStructureOptions {
  // The file's name: it picks the reader (readers.ts), and it is the structure's comment.
  fileName: string;
  // A reader's name from readers.ts, to skip the name match (for a file whose name does not say its format).
  format?: string;
  // The map of a compile config's `types` key: a strict map (see TypeMap in types.ts). A LAMMPS file must have a type
  // column and every one of its types must be named, else the read fails (checkConfigTypes). It wins over pageTypes.
  configTypes?: TypeMap;
  // A map the page gives (its type form, a saved preset): a lenient map (see TypeMap in types.ts). The types that the
  // map and the file leave without an element are reported in unresolvedTypes, and the page asks for those. Only LAMMPS
  // readers use it.
  pageTypes?: TypeMap;
}

// The lines a POSCAR's layout is decided on (R5): its title, scale and three lattice rows.
export const POSCAR_HEAD = 5;

// The formats whose positions are fractions of their cell (R27): a zero cell gives them no place.
export const FRACTIONAL_FORMATS: ReadonlySet<string> = new Set(["vasp", "xdatcar", "cif"]);

// The formats whose file holds several frames: a read of one takes its frames from the scanner (web/src/read/scan).
export const MULTI_FRAME_ROWS: ReadonlySet<string> = new Set(["extxyz", "xdatcar", "lammps-dump"]);

// The map a read uses, and whether it is the config's (strict) or the page's. typeChoice gives undefined for a read with
// no map.
export interface TypeChoice {
  map: TypeMap;
  strict: boolean;
}

// The config's map when it has entries, else the page's, else no map.
export function typeChoice(options: ReadStructureOptions): TypeChoice | undefined {
  if (hasEntries(options.configTypes)) return { map: options.configTypes, strict: true };
  if (hasEntries(options.pageTypes)) return { map: options.pageTypes, strict: false };
  return undefined;
}

// The text fastatoms reads for a whole single-structure file (a POSCAR, a CIF, a LAMMPS data file): its lone CRs as LF (a line
// end the contract names, which fastatoms does not take: R5, R10) and a data file's tilts in label order (R1). The frames of
// a multi-frame file are read as bytes (decode/).
export function preparedText(text: string, reader: ReaderEntry): string {
  const lined = text.includes("\r") ? text.replace(LONE_CR, "\n") : text;
  return reader.fastatomsFormat === "lammps-data" ? tiltsInLabelOrder(lined) : lined;
}

// A POSCAR layout: a VASP file, or an XDATCAR, whose header is a POSCAR's (R10, R19).
export function isPoscarLayout(reader: ReaderEntry): boolean {
  return reader.fastatomsFormat === "vasp" || reader.fastatomsFormat === "xdatcar";
}

// R10: a VASP 4 file's species are the words of its comment line, each of which must name an element. The species are
// handed to the reader, which has no species line to read them from.
export function vaspSpecies(text: string, reader: ReaderEntry): { species?: string[] } {
  if (!isPoscarLayout(reader)) return {};
  const species = vasp4CommentSpecies(text);
  if (species === undefined) return {};
  if (species.length === 0) throw new Error("the VASP 4 comment line is blank, so it names no species");
  for (const label of species) {
    if (elementOfLabel(label) === undefined) {
      throw new Error(`the VASP 4 comment line names ${label}, which names no element`);
    }
  }
  return { species };
}

// The map fastatoms reads with: each label replaced by the element it names by gemmy's rule. fastatoms refuses some labels
// that the rule accepts ("d1"), so its labels are not used; labelAtoms gives the atoms their labels after the read.
export function elementMap(map: TypeMap | undefined): TypeMap | undefined {
  if (map === undefined) return undefined;
  return Object.fromEntries(Object.entries(map).map(([type, label]) => [type, elementOfLabel(label) ?? label]));
}

// Three numbers from a flat array, from offset `at`.
export function triple(values: ArrayLike<number>, at: number): Vec3 {
  return [values[at], values[at + 1], values[at + 2]];
}

// A config's map must suit the file: the file must be a LAMMPS data or dump file, have a type column (`types`, null when it has
// none), and have every one of its types named by the map. The messages name the file and the types.
export function checkConfigMap(name: string, reader: ReaderEntry, types: ArrayLike<number> | null, map: TypeMap): void {
  if (!reader.typeNumbers) {
    throw new Error(
      `${name}: \`types\` names LAMMPS types, but ${name} is not a LAMMPS data or dump file. Its name needs a data or ` +
        "dump part, such as mgo.data, dump.step or a .lammpstrj suffix.",
    );
  }
  if (types === null) throw new Error(`${name} has no type column, so its \`types\` map does not apply to it.`);
  const missing = unmappedTypes(types, map);
  if (missing.length > 0) {
    throw new Error(
      `${name}: LAMMPS types [${missing.join(", ")}] have no label. Name each in the config's \`types\` key, ` +
        `e.g. \`${missing[0]} = "Fe1"\`.`,
    );
  }
}
