// Default bonds for a structure opened without a config: the rules the page uses when the user has given none, as VESTA
// draws bonds by default. Two atoms are bonded when their distance lies in a window set by their covalent radii. The
// window is the element pair's (C_dna is carbon), and the rule names the labels of the bonded atoms: C-C, C-C_dna and
// C_dna-C_dna are rules of their own. An element with more than one label (a protein's OW, HW1 and HW2) is named by its
// element instead: one H-O rule (match "elements") serves every label pair, so a protein gets a handful of rules. Everything but the pair and the window is BondRule's own default (config.ts), so
// the rules validate and export like rules the user wrote.

import { type BondRule, parseSceneConfig } from "@/build/config/config";
import { atomicNumber } from "@/core/model/elements";
import {
  type BondWindow,
  candidateWindows,
  DEFAULT_DETECTION,
  type DetectionOptions,
  elementsOf,
  inAtomicOrder,
  inWindow,
  longestReach,
  pairKey,
} from "@/read/structure/bond-windows";
import { type NeighborSource, type Structure } from "@/read/structure/structure";

// A label of the structure and the element it is (its atoms' element): the pairs and centers detection names by label.
export interface LabeledElement {
  label: string;
  element: string;
}

// A label of the structure with its element and the atoms it has.
export interface CountedLabel extends LabeledElement {
  count: number;
}

// The structure's labels with their elements, in atomic-number order of the elements, then by label. A label is an atom's
// style key, or its element when it has none. A label's element is its entry in `overrides` (the config's labels.elements),
// else its first atom's.
export function labelsOf(structure: Structure, overrides: Readonly<Record<string, string>> = {}): CountedLabel[] {
  const found = new Map<string, CountedLabel>();
  for (const atom of structure.atoms) {
    const label = atom.styleKey || atom.element;
    const known = found.get(label);
    if (known === undefined) {
      const element = Object.hasOwn(overrides, label) ? overrides[label] : atom.element;
      found.set(label, { label, element, count: 1 });
    } else known.count++;
  }
  return [...found.values()].sort(
    (x, y) => atomicNumber(x.element) - atomicNumber(y.element) || compareText(x.label, y.label),
  );
}

function compareText(x: string, y: string): number {
  return x < y ? -1 : Number(x > y);
}

// The elements that have more than one label in the source (OW, CA and CB are labels of O, C and C). Detection names these
// elements in element rules (match "elements"), and every other element's labels in label rules.
export function multiLabelElements(source: NeighborSource): Set<string> {
  const labelsOfElement = new Map<string, Set<string>>();
  source.symbols.forEach((symbol, index) => {
    const labels = labelsOfElement.get(symbol) ?? new Set<string>();
    labels.add(source.labels[index]);
    labelsOfElement.set(symbol, labels);
  });
  return new Set([...labelsOfElement].filter(([, labels]) => labels.size > 1).map(([symbol]) => symbol));
}

// A bonded pair: the two names in the order of their elements (then by name), the window of their elements, and what the
// names are: labels, or elements when either element of the pair has more than one label.
interface BondedPair {
  a: string;
  b: string;
  match: BondRule["match"];
  bondWindow: BondWindow;
}

// The label pair of two atoms, in the order of their elements' atomic numbers and then by label, so a pair has one name.
function labelPairOf(first: LabeledElement, second: LabeledElement): [string, string] {
  const byElement = atomicNumber(first.element) - atomicNumber(second.element);
  const inOrder = byElement < 0 || (byElement === 0 && first.label <= second.label);
  return inOrder ? [first.label, second.label] : [second.label, first.label];
}

// The label pairs with a neighbor pair inside the window of their elements. One neighbor list serves every pair, so it
// is read once, out to the widest window.
function bondedPairsOf(source: NeighborSource, windows: Map<string, BondWindow>, widest: number): BondedPair[] {
  const bonded = new Map<string, BondedPair>();
  const multi = multiLabelElements(source);
  const pairs = source.neighbors(widest);
  for (let n = 0; n < pairs.i.length; n++) {
    const bondWindow = windows.get(pairKey(source.symbols[pairs.i[n]], source.symbols[pairs.j[n]]));
    if (bondWindow === undefined || !inWindow(bondWindow, pairs.d[n])) continue;
    const [symbolI, symbolJ] = [source.symbols[pairs.i[n]], source.symbols[pairs.j[n]]];
    const match = multi.has(symbolI) || multi.has(symbolJ) ? "elements" : "labels";
    const [a, b] =
      match === "elements"
        ? inAtomicOrder(symbolI, symbolJ)
        : labelPairOf(
            { label: source.labels[pairs.i[n]], element: symbolI },
            { label: source.labels[pairs.j[n]], element: symbolJ },
          );
    const key = JSON.stringify([match, a, b]);
    if (!bonded.has(key)) bonded.set(key, { a, b, match, bondWindow });
  }
  return [...bonded.values()];
}

// The order of bonded pairs: by the atomic numbers of their elements, then by their labels.
function byElementThenLabel(x: BondedPair, y: BondedPair): number {
  return (
    atomicNumber(x.bondWindow.a) - atomicNumber(y.bondWindow.a) ||
    atomicNumber(x.bondWindow.b) - atomicNumber(y.bondWindow.b) ||
    compareText(x.a, y.a) ||
    compareText(x.b, y.b)
  );
}

// The default bond rules of a structure, in atomic-number order of their element pairs, then by label.
//
// By default two metals get no rule. Their contacts are metallic, not bonds, and a metal-only structure then shows no
// default bonds (a config can still ask for metal-metal bonds, and options.metalPairs gives them windows). This departs from
// VESTA, which keeps any pair inside its window: rock-salt MgO would get Mg-Mg, whose nearest distance (2.97 A) is inside
// the window (up to 3.24 A). Any other pair that occurs in its window gets a rule, H-H included.
//
// A rule has `complete: "none"`: it bonds only atoms that are shown. The default `ends` would also pull in the atom
// across a box face, so a bond at the cell edge gets a dangling atom outside the box.
export function defaultBondRules(
  structure: Structure,
  source: NeighborSource,
  options: DetectionOptions = DEFAULT_DETECTION,
): BondRule[] {
  const windows = candidateWindows(elementsOf(structure), options);
  const widest = longestReach(windows);
  const bonds = bondedPairsOf(source, windows, widest)
    .sort(byElementThenLabel)
    .map(({ a, b, match, bondWindow }) => ({
      a,
      b,
      match,
      min_distance: bondWindow.min,
      max_distance: bondWindow.max,
      complete: "none" as const,
    }));
  // parseSceneConfig fills BondRule's defaults and checks the rules the way a user's config is checked.
  return parseSceneConfig({ bonds }).bonds;
}
