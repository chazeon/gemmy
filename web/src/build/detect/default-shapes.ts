// Default polyhedra for a structure opened without a config: the center labels whose elements coordinate anions get one
// polyhedron rule each (a C_dna center is a center of its own, apart from a C one). The rule's ligands are the anion labels
// the center's atoms actually bond to, found with the automatic bond windows (default-rules.ts), so a polyhedron's edges are
// the bonds detection would draw. Everything but the center, the ligands and the window is the polyhedron schema's default
// (config.ts), so the rules validate and export like rules the user wrote.

import { type PolyhedronRule, parseSceneConfig } from "@/build/config/config";
import {
  BOND_MIN_DISTANCE,
  type BondWindow,
  candidateWindows,
  DEFAULT_DETECTION,
  elementsOf,
  inWindow,
  longestReach,
  pairKey,
} from "@/read/structure/bond-windows";
import { type NeighborSource, type Structure } from "@/read/structure/structure";
import { type LabeledElement, labelsOf, multiLabelElements } from "./default-rules";

// The anions: the elements that bond to a center as its ligands. A center coordinated by these is a polyhedron (a
// silicate's Si in O, a salt's cation in Cl). The list is short on purpose: an anion is what a coordination shell is made of.
export const LIGAND_ELEMENTS: ReadonlySet<string> = new Set(["O", "S", "Se", "Te", "F", "Cl", "Br", "I", "N"]);

// Elements that never center a polyhedron. H has one bond at most, and the noble gases do not coordinate.
const NON_CENTER_ELEMENTS: ReadonlySet<string> = new Set(["H", "He", "Ne", "Ar", "Kr", "Xe", "Rn"]);

// The median number of anion neighbors of an element's atoms must lie in this range. Below 4 a center is a bond, not a
// polyhedron (a protein's C has a few O neighbors and no shell). Above 12 there is no coordination shell to draw.
export const MIN_COORDINATION = 4;
export const MAX_COORDINATION = 12;

// A polyhedron rule as detection makes it: the center label, its ligand labels, the window, and that it hides what it covers
// (the schema fills the rest).
// It sets no color: the polyhedron follows its center's (style-resolve.ts shapeColorOf).
interface DetectedPolyhedron {
  center: string;
  ligands: string[];
  match: PolyhedronRule["match"];
  min_distance: number;
  max_distance: number;
  image_centers: boolean;
  hide_covered_bonds: boolean;
}

// An anion neighbor of a center atom: the anion's label and element and the automatic bond window of the pair.
interface AnionBond {
  ligand: string;
  ligandElement: string;
  window: BondWindow;
}

// Whether an element can center a polyhedron: any element that is not an anion, H or a noble gas.
function isCenterElement(symbol: string): boolean {
  return !LIGAND_ELEMENTS.has(symbol) && !NON_CENTER_ELEMENTS.has(symbol);
}

// The median of a list of counts: the middle value, or the mean of the two middle values for an even count.
export function median(values: number[]): number {
  const sorted = [...values].sort((x, y) => x - y);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle];
  return (sorted[middle - 1] + sorted[middle]) / 2;
}

function inCoordinationRange(coordination: number): boolean {
  return MIN_COORDINATION <= coordination && coordination <= MAX_COORDINATION;
}

// The anion neighbors of each center atom, by atom index. A neighbor counts when its pair lies inside the pair's automatic
// bond window, so the anions counted are the ones the bonds would show. The window is the elements' (the pair's elements,
// not its labels), and the anion is named by its label. The neighbor list is full (each pair is seen from its center), so
// reading it from the center's side counts each bond once.
function anionBondsByAtom(source: NeighborSource, windows: Map<string, BondWindow>): Map<number, AnionBond[]> {
  const reach = longestReach(windows);
  const pairs = source.neighbors(reach);
  const anions = new Map<number, AnionBond[]>();
  for (let n = 0; n < pairs.i.length; n++) {
    const center = source.symbols[pairs.i[n]];
    const ligand = source.symbols[pairs.j[n]];
    if (!isCenterElement(center) || !LIGAND_ELEMENTS.has(ligand)) continue;
    const bondWindow = windows.get(pairKey(center, ligand));
    if (bondWindow === undefined || !inWindow(bondWindow, pairs.d[n])) continue;
    const bonds = anions.get(pairs.i[n]) ?? [];
    bonds.push({ ligand: source.labels[pairs.j[n]], ligandElement: ligand, window: bondWindow });
    anions.set(pairs.i[n], bonds);
  }
  return anions;
}

// The indices of the atoms of each label, in the order the neighbor pairs refer to. One pass over the atoms, so a center
// finds its atoms without a scan of all of them (a structure with a label per atom would make that quadratic).
function indicesByLabel(source: NeighborSource): Map<string, number[]> {
  const byLabel = new Map<string, number[]>();
  source.labels.forEach((label, index) => {
    const indices = byLabel.get(label);
    if (indices === undefined) byLabel.set(label, [index]);
    else indices.push(index);
  });
  return byLabel;
}

// The anion bonds of a label's atoms, one per bonded anion neighbor.
function anionBondsOf(atomIndices: number[], anions: Map<number, AnionBond[]>): AnionBond[] {
  return atomIndices.flatMap((index) => anions.get(index) ?? []);
}

// The polyhedron of a center as the config file writes it (the schema fills the rest), or null when its median
// coordination is out of range. The center is a label, or all the labels of an
// element with several (then `center.label` is the element). The rule names elements, not labels, when the center's element
// or one of its ligands' elements has more than one label (`multi`).
function polyhedronOf(
  center: LabeledElement,
  atomIndices: number[],
  anions: Map<number, AnionBond[]>,
  multi: Set<string>,
): DetectedPolyhedron | null {
  const coordinations = atomIndices.map((index) => (anions.get(index) ?? []).length);
  if (!inCoordinationRange(median(coordinations))) return null;
  const bonds = anionBondsOf(atomIndices, anions);
  const match =
    multi.has(center.element) || bonds.some((bond) => multi.has(bond.ligandElement)) ? "elements" : "labels";
  const ligands = [...new Set(bonds.map((bond) => (match === "elements" ? bond.ligandElement : bond.ligand)))].sort();
  // One window serves every ligand, so it reaches the longest of the ligands' bond windows. A loop, not a spread: a large
  // structure's bonds are more arguments than a call takes.
  let longestBond = 0;
  for (const bond of bonds) longestBond = Math.max(longestBond, bond.window.max);
  // An image of a center is drawn as an atom, so it needs its polyhedron too, or it shows bare.
  return {
    center: match === "elements" ? center.element : center.label,
    ligands,
    match,
    min_distance: BOND_MIN_DISTANCE,
    max_distance: longestBond,
    image_centers: true,
    // The polyhedron draws its center's bonds as its edges, and stands for its center atoms.
    hide_covered_bonds: true,
  };
}

// The centers detection decides on: one per label, except that all the labels of an element with several make one center
// (named by the element), with the atoms of all of them.
function centersOf(
  structure: Structure,
  multi: Set<string>,
  atomsOf: Map<string, number[]>,
): { center: LabeledElement; atomIndices: number[] }[] {
  const centers = new Map<string, { center: LabeledElement; atomIndices: number[] }>();
  for (const { label, element } of labelsOf(structure)) {
    if (!isCenterElement(element)) continue;
    const grouped = multi.has(element);
    const key = grouped ? `element:${element}` : `label:${label}`;
    const found = centers.get(key) ?? { center: { label: grouped ? element : label, element }, atomIndices: [] };
    for (const index of atomsOf.get(label) ?? []) found.atomIndices.push(index);
    centers.set(key, found);
  }
  return [...centers.values()];
}

// The default polyhedron rules of a structure, in atomic-number order of their center elements, then by label.
export function defaultPolyhedronRules(structure: Structure, source: NeighborSource): PolyhedronRule[] {
  const windows = candidateWindows(elementsOf(structure), DEFAULT_DETECTION);
  const anions = anionBondsByAtom(source, windows);
  const atomsOf = indicesByLabel(source);
  const multi = multiLabelElements(source);
  const rules = centersOf(structure, multi, atomsOf)
    .map(({ center, atomIndices }) => polyhedronOf(center, atomIndices, anions, multi))
    .filter((rule): rule is DetectedPolyhedron => rule !== null);
  // parseSceneConfig fills PolyhedronRule's defaults and checks the rules the way a user's config is checked.
  return parseSceneConfig({ polyhedra: rules }).polyhedra;
}
