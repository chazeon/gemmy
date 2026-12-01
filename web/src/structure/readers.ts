// The formats gemmy reads, one row each. A file name picks its row (names); a row says which fastatoms format reads
// it and where the style keys come from. Adding a format is adding a row.
import { vaspStyleKeys } from "./species-text";

// Whether a row's atoms are keyed by the labels fastatoms keeps, or by their chemical symbols.
export type StyleKeys = "labels" | "symbols";

export interface ReaderEntry {
  // gemmy's name for the format, which a caller can pass as `format`.
  name: string;
  // The name the page shows for the format (a file row, a picker).
  label: string;
  // The format name fastatoms reads it with.
  fastatomsFormat: string;
  // The file names this format takes, which pick its row (nameTakes) and which the picker shows after the label: an
  // extension (".dump"), a prefix ("dump.*"), or a word anywhere in the name, in any case ("POSCAR").
  names: readonly string[];
  // The style keys: fixed for the format, or decided per file from its text.
  styleKeys: StyleKeys | ((text: string) => StyleKeys);
  // Whether the file uses LAMMPS type numbers, so a TypeMap applies.
  typeNumbers: boolean;
}

// The last part of a path, with either slash.
export function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

// The lower-case extension of a file name, with a trailing .gz dropped first (as fastatoms does for a guess).
function extensionOf(fileName: string): string {
  const bare = baseName(fileName).replace(/\.gz$/i, "");
  const dot = bare.lastIndexOf(".");
  return dot <= 0 ? "" : bare.slice(dot).toLowerCase();
}

// Whether a file name takes one of these names (ReaderEntry.names): an extension, a prefix, or a word in any case.
function nameTakes(fileName: string, names: readonly string[]): boolean {
  const base = baseName(fileName);
  return names.some((name) => {
    if (name.startsWith(".")) return extensionOf(fileName) === name;
    if (name.endsWith(".*")) return base.toLowerCase().startsWith(name.slice(0, -1));
    return base.toUpperCase().includes(name.toUpperCase());
  });
}

export const READERS: readonly ReaderEntry[] = [
  {
    name: "vasp",
    label: "VASP POSCAR",
    names: ["POSCAR", "CONTCAR", ".vasp"],
    fastatomsFormat: "vasp",
    styleKeys: vaspStyleKeys,
    typeNumbers: false,
  },
  // A VASP trajectory: a POSCAR header and its configurations. Its name never matches the POSCAR row ("XDATCAR" has no
  // "POSCAR" or "CONTCAR" in it).
  {
    name: "xdatcar",
    label: "VASP XDATCAR",
    names: ["XDATCAR", ".xdatcar"],
    fastatomsFormat: "xdatcar",
    styleKeys: vaspStyleKeys,
    typeNumbers: false,
  },
  {
    name: "extxyz",
    label: "extended XYZ",
    names: [".xyz", ".extxyz"],
    fastatomsFormat: "extxyz",
    styleKeys: "symbols",
    typeNumbers: false,
  },
  // CIF labels are dropped here, as the ASE path drops them.
  {
    name: "cif",
    label: "CIF",
    names: [".cif"],
    fastatomsFormat: "cif",
    styleKeys: "symbols",
    typeNumbers: false,
  },
  {
    name: "lammps-data",
    label: "LAMMPS data",
    names: [".data", ".lmp", "data.*"],
    fastatomsFormat: "lammps-data",
    styleKeys: "labels",
    typeNumbers: true,
  },
  {
    name: "lammps-dump",
    label: "LAMMPS dump",
    names: [".dump", ".lammpstrj", "dump.*"],
    fastatomsFormat: "lammps-dump",
    styleKeys: "labels",
    typeNumbers: true,
  },
];

// A format read by chemfiles (web/src/binary/chemfiles.ts), loaded only when such a file is opened. These rows have no
// fastatoms format, so they are a table of their own; the page's chooser lists them with READERS (OPENABLE_FORMATS).
export interface ChemfilesEntry {
  name: string;
  label: string;
  // The format name chemfiles reads it with.
  chemfilesFormat: string;
  names: readonly string[];
  // Whether the file is binary, so that it is read as bytes and not as text.
  binary?: boolean;
}

export const CHEMFILES_READERS: readonly ChemfilesEntry[] = [
  { name: "pdb", label: "PDB", chemfilesFormat: "PDB", names: [".pdb", ".ent"] },
  { name: "gro", label: "GRO", chemfilesFormat: "GRO", names: [".gro"] },
  { name: "tpr", label: "TPR", chemfilesFormat: "TPR", names: [".tpr"], binary: true },
];

// The chemfiles row a file name takes, or undefined.
export function chemfilesReaderFor(fileName: string): ChemfilesEntry | undefined {
  return CHEMFILES_READERS.find((reader) => nameTakes(fileName, reader.names));
}

// The chemfiles row with this gemmy name, or undefined when the name is a fastatoms row's.
export function chemfilesReaderNamed(name: string): ChemfilesEntry | undefined {
  return CHEMFILES_READERS.find((reader) => reader.name === name);
}

// Every format the page opens, for the chooser: a row's name, label and file names.
export const OPENABLE_FORMATS: readonly { name: string; label: string; names: readonly string[] }[] = [
  ...READERS,
  ...CHEMFILES_READERS,
];

// The label of a format by its gemmy name, from either table.
export function formatLabel(name: string): string {
  return chemfilesReaderNamed(name)?.label ?? readerNamed(name).label;
}

// The first row whose rule matches the file name, or undefined: the caller then tries each row.
export function readerFor(fileName: string): ReaderEntry | undefined {
  return READERS.find((reader) => nameTakes(fileName, reader.names));
}

// Formats fastatoms guesses under a different name from the row that reads them: its plain XYZ (no extended header)
// is read by the extxyz row, as a named .xyz file is.
const READ_AS: Readonly<Record<string, string>> = { xyz: "extxyz" };

// The row for a format fastatoms guessed from the name and the text, or undefined for a format with no row (such as
// XDATCAR): the caller reads that one with an unlisted row.
export function readerForFormat(fastatomsFormat: string): ReaderEntry | undefined {
  const target = READ_AS[fastatomsFormat] ?? fastatomsFormat;
  return READERS.find((reader) => reader.fastatomsFormat === target);
}

// The row with this gemmy name. An unknown name is an error, not a fallback.
export function readerNamed(name: string): ReaderEntry {
  const reader = READERS.find((entry) => entry.name === name);
  if (reader === undefined) {
    const known = READERS.map((entry) => entry.name).join(", ");
    throw new Error(`unknown structure format ${JSON.stringify(name)}; use one of ${known}`);
  }
  return reader;
}
