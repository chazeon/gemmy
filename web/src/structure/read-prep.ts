// What a read does to the text and the options before fastatoms sees them, shared by the single read (fastatoms.ts) and the batch
// read (fastatoms-batch.ts): the type map's choice, the text's preparation, the species a VASP 4 file names, and the map
// the reader is given. No wasm is reached from here.
import type { Vec3 } from "../types";
import { elementOfLabel } from "./elements";
import type { ReadStructureOptions } from "./fastatoms";
import { tiltsInLabelOrder } from "./lammps-data";
import { neutralizedElementColumn } from "./lammps-dump";
import type { ReaderEntry } from "./readers";
import { vasp4CommentSpecies } from "./species-text";
import { hasEntries, type TypeMap } from "./types";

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

// The text fastatoms reads: a data file's tilts in label order (R1), and a dump's element column neutralized under a map
// (R8), since the map decides the element.
export function preparedText(text: string, reader: ReaderEntry, choice: TypeChoice | undefined): string {
  if (reader.fastatomsFormat === "lammps-data") return tiltsInLabelOrder(text);
  if (reader.fastatomsFormat === "lammps-dump" && choice !== undefined) return neutralizedElementColumn(text);
  if (reader.fastatomsFormat === "xdatcar") return titledText(text);
  return text;
}

// An XDATCAR's title line may be blank (the frames keep it, scan/README). fastatoms skips leading blank lines, which would
// take a blank title out of the header, so the title is read as a comment with no words in it ("!" begins one, as in a
// POSCAR): it names no species (R10, R21).
const BLANK_TITLE = "!";
export function titledText(text: string): string {
  const end = text.indexOf("\n");
  const title = end < 0 ? text : text.slice(0, end);
  return title.trim() === "" ? BLANK_TITLE + text.slice(title.length) : text;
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
