// The kind of a structure, by the owner's rule: "rings for a molecule, polyhedra for a crystal", and the color scheme Auto
// gives it: a crystal is drawn in VESTA colors, a molecule in Jmol. The kind is read from the file's periodicity (its pbc),
// so the page and the defaults agree. Pure, so the page loader can resolve the scheme without the detection modules.
import { type ColorScheme, type ColorSchemeChoice, type ElementEntry, elementTableOf } from "./color-schemes";
import type { SceneConfig } from "./config";
import type { Structure } from "../structure/structure";

export type StructureKind = "crystal" | "molecule";

// "rings for a molecule, polyhedra for a crystal": a structure is a crystal when its file makes any axis periodic, and a
// molecule when it makes none (a POSCAR is periodic on all three axes, an extxyz with pbc "F F F" is a molecule).
export function structureKindOf(structure: Structure): StructureKind {
  return kindOfPbc(structure.pbc);
}

function kindOfPbc(pbc: readonly boolean[]): StructureKind {
  return pbc.some((periodic) => periodic) ? "crystal" : "molecule";
}

// The scheme Auto gives each kind of structure.
const AUTO_SCHEME: Record<StructureKind, ColorScheme> = { crystal: "vesta", molecule: "jmol" };

// The scheme a structure's atoms take under a choice: Auto resolves by the structure's kind (from the file's pbc), a scheme is
// that scheme for every structure.
export function schemeOfPbc(choice: ColorSchemeChoice, pbc: readonly boolean[]): ColorScheme {
  return choice === "auto" ? AUTO_SCHEME[kindOfPbc(pbc)] : choice;
}

// The table of the scheme a config gives a structure: what the resolver (style-resolve.ts styleOf) reads under the config's styles.
export function schemeTableOf(structure: Structure, config: SceneConfig): Readonly<Record<string, ElementEntry>> {
  return elementTableOf(schemeOfPbc(config.scheme.atoms, structure.pbc));
}
