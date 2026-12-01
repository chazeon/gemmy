// Reads structure files with fastatoms (the wasm build in web/vendor/fastatoms) into Structure records: one file, one
// structure. Three modules import the vendored package: this one (the single read), fastatoms-batch.ts (a trajectory's
// batch of frames) and neighbors.ts (the unit cell and its neighbor pairs); the rules both reads share are in read-prep.ts.
// Call initStructureReader() once before anything else here.
//
// The glue is imported statically and handed to init(), so the bundle needs no dynamic import of the wasm file.
import { type Atoms, init, read } from "../../vendor/fastatoms/index.js";
import { native, requireModule } from "../../vendor/fastatoms/module.js";
import createFastAtoms from "../../vendor/fastatoms/wasm/fastatoms.mjs";
import type { AtomRecord, Structure } from "./structure";
import {
  baseName,
  READERS,
  readerFor,
  readerForFormat,
  readerNamed,
  type ReaderEntry,
  type StyleKeys,
} from "./readers";
import { isPoscarText } from "./grammar";
import { createScanner } from "../scan/driver";
import { frameText } from "../scan/frame-text";
import type { Row } from "../scan/types";
import { ascendingOrder } from "./batch-frames";
import { dataTypeNames, noMapIdentity } from "./lammps-data";
import { extxyzSpecies, vasp4AtomLabels } from "./species-text";
import { type TypeCensus, type TypeMap, typeCensusOf, unmappedTypes, unresolvedTypes } from "./types";
import { DUMMY_ELEMENT, elementByMass, elementOfLabel } from "./elements";
import { boxAround, fractionalIn, hasVolume, type MadeUpBox, noCellError, zeroCellError } from "./made-up-box";
import { partialSites } from "./partial";
import {
  elementMap,
  isPoscarLayout,
  preparedText,
  type TypeChoice,
  triple,
  typeChoice,
  vaspSpecies,
} from "./read-prep";
import type { Vec3 } from "../types";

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
  // A trajectory's frame 1 made-up box (R27): a later frame with no cell is read in it, as frame 1 was.
  box?: MadeUpBox;
}

export interface ReadStructureResult {
  structure: Structure;
  // Each atom's id (the file's id column), in the structure's atom order; null when the file has no id column. Float64
  // numbers hold an id of any size exactly (Int32 would make 1 and 2**32 + 1 the same atom).
  ids: Float64Array | null;
  // The LAMMPS types that the map and the file did not resolve. Their atoms have the element X.
  unresolvedTypes: number[];
  // The file's types (the signature a preset of its map is matched against, and each type's atom count in the frame
  // read); null for a file with no types.
  typeCensus: TypeCensus | null;
}

export function initStructureReader(): Promise<void> {
  return init(createFastAtoms);
}

// The reader is picked once, and that row both reads the text and says where the style keys come from. The order:
// the explicit `format`; else the format fastatoms guesses from the text alone (content wins over the name, as in ASE);
// else the row whose file name rule matches; else the first row whose format reads the text.
export function readStructure(text: string, options: ReadStructureOptions): ReadStructureResult {
  const name = baseName(options.fileName);
  const choice = typeChoice(options);
  if (options.format !== undefined) return readAs(readerNamed(options.format), text, name, choice);
  // A multi-frame row is the scanner's: its sniff names the row (scan/README, "Format by content"), before fastatoms' guess.
  const scanned = scannedRow(text, name);
  if (scanned !== null) return readAs(readerNamed(scanned), text, name, choice);
  // A POSCAR's layout is the text's own signature (R5), whatever fastatoms guesses from a blank title.
  if (isPoscarText(text)) return readAs(readerNamed("vasp"), text, name, choice);
  // The text alone, as fastatoms guesses it (the scanner has said the row first, above).
  const guessed = guessFormat("", text);
  if (guessed !== "") {
    return readAs(readerForFormat(guessed) ?? unlistedReader(guessed), text, name, choice);
  }
  const named = readerFor(name);
  if (named !== undefined) return readAs(named, text, name, choice);
  return readEachRow(text, name, choice);
}

// The multi-frame row of a whole text, as the scanner's sniff decides it, or null when no multi-frame row holds (a POSCAR, a
// CIF). The text is read as a single read reads it (final), so a row with no complete frame is the scanner's error, which
// names the row's frames: the row is then known from the scanner, and the error is thrown.
function scannedRow(text: string, name: string): Row | null {
  const scanner = createScanner(name);
  try {
    scanner.push(new TextEncoder().encode(text), true);
  } catch (error) {
    if (scanner.cursor.row === null) return null;
    throw error;
  }
  return scanner.cursor.row;
}

// The format fastatoms guesses, or "" when it cannot tell. Only the head of the text is needed for any signature; a
// head that is cut short is not the whole text, so fastatoms is told it is final only when nothing was cut.
const GUESS_HEAD_CHARS = 4096;

function guessFormat(name: string, text: string): string {
  const whole = text.length <= GUESS_HEAD_CHARS;
  return native(() => requireModule().guessFormat(name, text.slice(0, GUESS_HEAD_CHARS), whole));
}

function readAs(reader: ReaderEntry, text: string, name: string, choice: TypeChoice | undefined): ReadStructureResult {
  const opened = openFrame(reader, text, name, choice);
  const atoms = opened.atoms;
  try {
    checkStrictMap(atoms, reader, name, choice);
    return describe(atoms, reader, opened.text, name, choice);
  } finally {
    atoms.dispose();
  }
}

// R4, R15, R22 and R24: a single read of a multi-frame file gives its last complete frame, as the Python readers do. The
// frames are the scanner's (web/src/scan), so a cut frame before another is an error naming it, and a cut last frame is
// dropped; a file with no complete frame is the scanner's error. The read is of that frame's canonical text alone, so its
// species are its own. A single-frame file is read as it is.
function lastCompleteFrame(reader: ReaderEntry, text: string, name: string): { text: string; frame: number | null } {
  if (!MULTI_FRAME_ROWS.has(reader.fastatomsFormat)) return { text, frame: null };
  const bytes = new TextEncoder().encode(text);
  const refs = createScanner(name).push(bytes, true);
  const last = refs[refs.length - 1];
  const header = last.header === null ? null : bytes.subarray(last.header.start, last.header.end);
  const span = bytes.subarray(last.start, last.end);
  return { text: frameText(span, last, header), frame: refs.length === 1 ? null : last.number };
}

const MULTI_FRAME_ROWS: ReadonlySet<string> = new Set(["extxyz", "xdatcar", "lammps-dump"]);

// The atoms of a read's frame (lastCompleteFrame), with the text they were read from.
function openFrame(
  reader: ReaderEntry,
  text: string,
  name: string,
  choice: TypeChoice | undefined,
): { atoms: Atoms; text: string } {
  const frame = lastCompleteFrame(reader, text, name);
  return { atoms: openAtoms(frame.text, name, reader, choice, frame.frame), text: frame.text };
}

// A file fastatoms cannot tell apart: the first row that reads it. A failed read is an ordinary error here, since a
// failed fastatoms call leaves the module usable.
function readEachRow(text: string, name: string, choice: TypeChoice | undefined): ReadStructureResult {
  for (const reader of READERS) {
    let opened: { atoms: Atoms; text: string };
    try {
      opened = openFrame(reader, text, name, choice);
    } catch {
      continue;
    }
    const atoms = opened.atoms;
    try {
      checkStrictMap(atoms, reader, name, choice);
      return describe(atoms, reader, opened.text, name, choice);
    } finally {
      atoms.dispose();
    }
  }
  throw new Error(
    `cannot read ${name} as a structure: fastatoms cannot tell its format, and no format gemmy reads fits it`,
  );
}

// A format fastatoms guessed that has no row: its atoms are keyed by symbol, and it has no type numbers.
function unlistedReader(fastatomsFormat: string): ReaderEntry {
  return {
    name: fastatomsFormat,
    label: fastatomsFormat,
    fastatomsFormat,
    names: [],
    styleKeys: "symbols",
    typeNumbers: false,
  };
}

// Read errors carry the file's name, whichever way the format was picked. Before a read, the checks gemmy makes on the
// text itself (R4: a dump with a complete frame; R10: a VASP 4 file's comment names elements).
function openAtoms(
  text: string,
  name: string,
  reader: ReaderEntry,
  choice: TypeChoice | undefined,
  frame: number | null,
): Atoms {
  try {
    return read(preparedText(text, reader, choice), {
      filename: name,
      format: reader.fastatomsFormat,
      types: reader.typeNumbers ? elementMap(choice?.map) : undefined,
      ...vaspSpecies(text, reader),
      ...cifOptions(reader),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const named = frame === null ? reason : `frame ${frame}: ${reason}`;
    throw new Error(`cannot read ${name} as a structure: ${named}`);
  }
}

// R13 with no map: a data file's types are named by their labels, then their Masses comments, then their type numbers
// (the element of a mass-only type is fastatoms' own, the one its mass names).
function withNoMapNames(structure: Structure, atoms: Atoms, reader: ReaderEntry, text: string): Structure {
  if (reader.fastatomsFormat !== "lammps-data") return structure;
  const names = dataTypeNames(text);
  const types = atoms.getArray("type") as Float64Array;
  return {
    ...structure,
    atoms: structure.atoms.map((atom, k) => {
      const { element, key } = noMapIdentity(names, types[k]);
      return key === undefined ? atom : { ...atom, element: element ?? atom.element, styleKey: key };
    }),
  };
}

// R11: an extended XYZ's species column decides each atom's element and style key, over a Z column (fastatoms reads Z).
function withExtxyzSpecies(structure: Structure, reader: ReaderEntry, text: string): Structure {
  const species = reader.fastatomsFormat === "extxyz" ? extxyzSpecies(text) : undefined;
  if (species === undefined || species.length !== structure.atoms.length) return structure;
  return {
    ...structure,
    atoms: structure.atoms.map((atom, k) => ({
      ...atom,
      element: elementOfLabel(species[k]) ?? atom.element,
      styleKey: species[k],
    })),
  };
}

// R10: a VASP 4 file's atoms are keyed by the labels of its comment line (fastatoms keys them by symbol).
function withVasp4Labels(structure: Structure, reader: ReaderEntry, text: string): Structure {
  const labels = isPoscarLayout(reader) ? vasp4AtomLabels(text) : undefined;
  if (labels === undefined || labels.length !== structure.atoms.length) return structure;
  return { ...structure, atoms: structure.atoms.map((atom, k) => ({ ...atom, styleKey: labels[k] })) };
}

// R13 step 3 for a dump: an atom with no element of its own (fastatoms gives it the dummy X) takes the one element its
// mass column names. A mass alone names no label, so the style key is the type number (the element with no type column).
// It runs under a page's partial map too: labelAtoms then overrides the types the map names, and every other type keeps
// what its mass says.
function withDumpMasses(structure: Structure, atoms: Atoms, reader: ReaderEntry): Structure {
  if (reader.fastatomsFormat !== "lammps-dump" || !atoms.arrays.includes("mass")) return structure;
  const masses = atoms.getArray("mass") as Float64Array;
  const hasTypes = atoms.arrays.includes("type");
  return {
    ...structure,
    atoms: structure.atoms.map((atom, k) => {
      const element = atom.element === DUMMY_ELEMENT ? elementByMass(masses[k]) : undefined;
      if (element === undefined) return atom;
      return { ...atom, element, styleKey: hasTypes ? atom.styleKey : element };
    }),
  };
}

// R12: a CIF's partly occupied sites, from the binding's occupancy table (info) and each atom's row (spacegroup_kinds).
function withPartial(structure: Structure, atoms: Atoms, reader: ReaderEntry): Structure {
  if (reader.fastatomsFormat !== "cif") return structure;
  const kinds = atoms.arrays.includes("spacegroup_kinds")
    ? (atoms.getArray("spacegroup_kinds") as Float64Array)
    : undefined;
  return { ...structure, partial: partialSites(atoms.info.occupancy, kinds) };
}

// R12: a CIF file keeps the site of maximum occupancy where sites are disordered (the binding keeps every site otherwise).
function cifOptions(reader: ReaderEntry): { disorder?: string } {
  return reader.fastatomsFormat === "cif" ? { disorder: "max_occupancy" } : {};
}

// The formats whose positions are fractions of their cell (R27): a zero cell gives them no place.
const FRACTIONAL_FORMATS = new Set(["vasp", "xdatcar", "cif"]);

// The structure and, for a LAMMPS file, its unresolved types. The caller disposes the atoms.
function describe(
  atoms: Atoms,
  reader: ReaderEntry,
  text: string,
  name: string,
  choice: TypeChoice | undefined,
): ReadStructureResult {
  const keys: StyleKeys = typeof reader.styleKeys === "function" ? reader.styleKeys(text) : reader.styleKeys;
  let structure = toStructure(atoms, name, keys, FRACTIONAL_FORMATS.has(reader.fastatomsFormat));
  structure = withVasp4Labels(structure, reader, text);
  structure = withExtxyzSpecies(structure, reader, text);
  structure = withPartial(structure, atoms, reader);
  structure = withDumpMasses(structure, atoms, reader);
  const read = inIdOrder(structure, reader, idsOf(atoms));
  // Only a LAMMPS file has a type array, and it is numeric.
  if (!(reader.typeNumbers && atoms.arrays.includes("type"))) {
    return { structure: read.structure, ids: read.ids, unresolvedTypes: [], typeCensus: null };
  }
  const labeled =
    choice === undefined
      ? withNoMapNames(read.structure, atoms, reader, text)
      : labelAtoms(read.structure, atoms, choice.map);
  const labels = atoms.getLabels();
  const typeArray = atoms.getArray("type") as Float64Array;
  const masses = atoms.arrays.includes("masses") ? (atoms.getArray("masses") as Float64Array) : null;
  return {
    structure: labeled,
    ids: read.ids,
    unresolvedTypes: unresolvedTypes(labels, typeArray).filter(
      (type) => !namedByMass(labeled, typeArray, type, reader),
    ),
    typeCensus: typeCensusOf(labels, typeArray, masses, MULTI_FRAME_ROWS.has(reader.fastatomsFormat)),
  };
}

// A dump's type that its atoms' mass column named (withDumpMasses): its atoms have an element, so it is resolved (R13).
function namedByMass(structure: Structure, types: ArrayLike<number>, type: number, reader: ReaderEntry): boolean {
  return (
    reader.fastatomsFormat === "lammps-dump" &&
    structure.atoms.some((atom, k) => types[k] === type && atom.element !== DUMMY_ELEMENT)
  );
}

// The atoms' ids: the file's id column, or null when the file has none.
export function idsOf(atoms: Atoms): Float64Array | null {
  return atoms.arrays.includes("id") ? (atoms.getArray("id") as Float64Array) : null;
}

// An extended XYZ's rows are read in file order, so with an id column they are put in ascending id, as a dump's are
// (reader-contract.md, intro). It runs after the species are set from the rows, and the ids are put in the same order.
function inIdOrder(
  structure: Structure,
  reader: ReaderEntry,
  ids: Float64Array | null,
): { structure: Structure; ids: Float64Array | null } {
  if (ids === null || reader.fastatomsFormat !== "extxyz") return { structure, ids };
  const order = ascendingOrder(ids);
  if (order === null) return { structure, ids };
  return {
    structure: { ...structure, atoms: Array.from(order, (k) => structure.atoms[k]) },
    ids: Float64Array.from(order, (k) => ids[k]),
  };
}

// With a map, each atom's style key is its type's label and its element is the one that label names (gemmy's rule, as
// the type form checks labels). A dump's element column does not override the map. An atom whose type the map leaves
// out (a page's map may) keeps fastatoms' dummy element and its type number.
function labelAtoms(structure: Structure, atoms: Atoms, map: TypeMap): Structure {
  const types = atoms.getArray("type") as Float64Array;
  return {
    ...structure,
    atoms: structure.atoms.map((atom, k) => {
      const label = map[types[k]];
      if (label === undefined) return atom;
      return { ...atom, element: elementOfLabel(label) ?? atom.element, styleKey: label };
    }),
  };
}

// The config's map is checked before the file is described, so its refusal comes before any check of the cell.
function checkStrictMap(atoms: Atoms, reader: ReaderEntry, name: string, choice: TypeChoice | undefined): void {
  if (choice?.strict) checkConfigTypes(atoms, reader, name, choice.map);
}

// A config's map must suit the file: the file must be a LAMMPS data or dump file, have a type column, and have every one
// of its types named by the map. The messages name the file and the types.
function checkConfigTypes(atoms: Atoms, reader: ReaderEntry, name: string, map: TypeMap): void {
  if (!reader.typeNumbers) {
    throw new Error(
      `${name}: \`types\` names LAMMPS types, but ${name} is not a LAMMPS data or dump file. Its name needs a data or ` +
        "dump part, such as mgo.data, dump.step or a .lammpstrj suffix.",
    );
  }
  if (!atoms.arrays.includes("type")) {
    throw new Error(`${name} has no type column, so its \`types\` map does not apply to it.`);
  }
  const missing = unmappedTypes(atoms.getArray("type") as Float64Array, map);
  if (missing.length > 0) {
    throw new Error(
      `${name}: LAMMPS types [${missing.join(", ")}] have no label. Name each in the config's \`types\` key, ` +
        `e.g. \`${missing[0]} = "Fe1"\`.`,
    );
  }
}

// A cell with no volume and at least one atom is made up around the atoms and is periodic on no axis (R27). With no
// atom there is nothing to put a cell around, and a file whose positions are fractions of its cell has no positions to
// put one around: both are refused.
function toStructure(atoms: Atoms, name: string, keys: StyleKeys, fractionalFile: boolean): Structure {
  const cell = atoms.cell;
  const symbols = atoms.getChemicalSymbols();
  const styleKeys = keys === "labels" ? atoms.getLabels() : symbols;
  const made = hasVolume(cell) ? null : madeUpFor(atoms, name, fractionalFile);
  const lattice = made?.box.lattice ?? ([triple(cell, 0), triple(cell, 3), triple(cell, 6)] as [Vec3, Vec3, Vec3]);
  const scaled = made?.fractional ?? atoms.getScaledPositions({ wrap: false });
  const [px, py, pz] = atoms.pbc;
  const records: AtomRecord[] = symbols.map((element, k) => ({
    element,
    fractional: triple(scaled, 3 * k),
    styleKey: styleKeys[k],
  }));
  return {
    comment: name,
    lattice,
    pbc: made === null ? [px, py, pz] : [false, false, false],
    madeUpCorner: made?.box.corner ?? null,
    atoms: records,
    partial: [],
  };
}

// The box around the atoms of a cell-less read, and their fractional coordinates in it.
function madeUpFor(atoms: Atoms, name: string, fractionalFile: boolean): { box: MadeUpBox; fractional: Float64Array } {
  if (atoms.length === 0) throw noCellError(name);
  if (fractionalFile) throw zeroCellError(name);
  const positions = atoms.getPositions();
  const box = boxAround(positions);
  return { box, fractional: fractionalIn(box, positions) };
}
