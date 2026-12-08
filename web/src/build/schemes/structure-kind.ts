// The kind of a structure, by the owner's rule: "rings for a molecule, polyhedra for a crystal", and the color scheme Auto
// gives it: a crystal is drawn in VESTA colors, a molecule in Jmol. The kind is read from the file: a molecule when it makes
// no axis periodic or its atoms carry residues (a PDB, a GRO, a topology, even with a periodic box), else a crystal. Pure, so the page loader can resolve the scheme without the detection modules.

import { type Structure } from "@/read/structure/structure";
import { type ColorScheme, type ColorSchemeChoice } from "./color-schemes";

export type StructureKind = "crystal" | "molecule";

// "rings for a molecule, polyhedra for a crystal": a structure is a molecule when its file makes no axis periodic (an extxyz
// with pbc "F F F") or its atoms carry residues (a solvated protein in a GRO or PDB box), and a crystal otherwise (a POSCAR is
// periodic on all three axes and has no residues). Python has no residues, so its twin reads the pbc alone.
export function structureKindOf(structure: Structure): StructureKind {
  const residues = structure.atoms.some((atom) => atom.residue !== undefined);
  return residues || !structure.pbc.some((periodic) => periodic) ? "molecule" : "crystal";
}

// The scheme Auto gives each kind of structure.
const AUTO_SCHEME: Record<StructureKind, ColorScheme> = { crystal: "vesta", molecule: "jmol" };

// The scheme a structure's atoms take under a choice: Auto resolves by the structure's kind (from the file), a scheme is
// that scheme for every structure.
export function schemeOf(choice: ColorSchemeChoice, structure: Structure): ColorScheme {
  return schemeOfKind(choice, structureKindOf(structure));
}

// The same for a kind already read (a run keeps frame 1's kind, so a repaint needs no structure).
export function schemeOfKind(choice: ColorSchemeChoice, kind: StructureKind): ColorScheme {
  return choice === "auto" ? AUTO_SCHEME[kind] : choice;
}
