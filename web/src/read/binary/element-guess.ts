// The element of an atom in a PDB or GRO file: its element column when it has one, else its names. Files from GROMACS and other MD programs leave the PDB
// element columns blank, and a GRO file has none, so the element comes from the atom name by the usual MD convention
// (as MDAnalysis guesses it): the first letter names the element, so CA in a protein residue is carbon and OW, HW1 are
// oxygen and hydrogen. A two-letter element is read only for a single-atom ion: an atom named like its residue (NA in
// residue NA, CA in residue CA), or a name that carries its charge (NA+, CL-, MG2+).
import { CHEMICAL_SYMBOLS, DUMMY_ELEMENT } from "@/core/model/elements";

const SYMBOLS: ReadonlySet<string> = new Set(CHEMICAL_SYMBOLS);

// The symbol a run of letters spells in any case ("na" is Na), or undefined.
function symbolOf(letters: string): string | undefined {
  const symbol = letters.charAt(0).toUpperCase() + letters.slice(1).toLowerCase();
  return SYMBOLS.has(symbol) ? symbol : undefined;
}

// The name with its leading digits dropped ("1HB" is "HB") and the case folded to capitals.
function bareName(name: string): string {
  return name.trim().replace(/^\d+/, "").toUpperCase();
}

// The letters of an ion name that carries its charge ("NA+", "CL-", "MG2+"), or undefined for any other name.
function chargedIonLetters(name: string): string | undefined {
  return /^([A-Z]{1,2})\d*[+-]$/.exec(name)?.[1];
}

// The element a PDB or GRO atom has. A non-blank element column that spells an element wins, in any case ("FE" is Fe, even
// for the atom FE of residue HEM); a blank or invalid column (and a GRO, which has none) falls back to the names.
export function guessElement(atomName: string, residueName: string, column: string): string {
  const fromColumn = /^[A-Za-z]{1,2}$/.test(column.trim()) ? symbolOf(column.trim()) : undefined;
  if (fromColumn !== undefined) return fromColumn;
  const name = bareName(atomName);
  const charged = chargedIonLetters(name);
  if (charged !== undefined) return symbolOf(charged) ?? firstLetterElement(name);
  const residue = residueName
    .trim()
    .toUpperCase()
    .replace(/\d*[+-]?$/, "");
  if (name === residue && name.length === 2) return symbolOf(name) ?? firstLetterElement(name);
  return firstLetterElement(name);
}

// The element column (columns 77 and 78) of each atom line of a PDB's first model, in file order; "" for a blank column.
export function pdbElementColumns(text: string): string[] {
  const columns: string[] = [];
  for (const line of text.split("\n")) {
    if (line.startsWith("ENDMDL")) break;
    if (line.startsWith("ATOM  ") || line.startsWith("HETATM")) columns.push(line.slice(76, 78).trim());
  }
  return columns;
}

// The element the first letter names, or the dummy element.
function firstLetterElement(name: string): string {
  const letter = /[A-Z]/.exec(name)?.[0] ?? "";
  return SYMBOLS.has(letter) ? letter : DUMMY_ELEMENT;
}
