// The bond windows of the default rules: the distance range in which two elements count as bonded, from their covalent
// radii. The structure layer reads them too (unwrap-forest.ts links a molecule by them), so they live beside the structure,
// free of the config and of the compile stages.
import { atomicNumber, DUMMY_ELEMENT } from "@/core/model/elements";
import defaults from "../../../../src/gemmy/defaults.json";
import covalentRadiiTable from "./covalent-radii.json";
import { type Structure } from "./structure";

// The shortest distance that counts as a bond. Closer pairs are atoms on top of each other (an atom and its own image, or
// two sites on one spot), not bonds. The shortest real bond, H-H in H2, is 0.74 A, so 0.4 A cuts nothing real.
export const BOND_MIN_DISTANCE = 0.4;

// The window's upper end is the sum of the two covalent radii, plus this fraction of that sum. Bond detection from radii
// usually uses a tolerance on the sum (ASE's natural_cutoffs uses the bare sum, mult = 1). 15% is the value chosen here,
// not a constant copied from another code. The value is `detection.tolerance` of src/gemmy/defaults.json.
export const BOND_TOLERANCE = defaults.detection.tolerance;

// The options a detection takes. The tolerance widens the window (see BOND_TOLERANCE); metalPairs gives metal-metal pairs a
// window too (off by default: their contacts are metallic).
export interface DetectionOptions {
  tolerance: number;
  metalPairs: boolean;
}

export const DEFAULT_DETECTION: DetectionOptions = {
  tolerance: BOND_TOLERANCE,
  metalPairs: defaults.detection.metal_pairs,
};

// The non-metals. The metalloids B, Si, As and Te are here too: in the structures gemmy shows they bond covalently
// (Si-O, B-N, As-S, Te-O), so a default bond from them is a bond, not a metallic contact. Every other known element is a
// metal.
const NONMETALS: ReadonlySet<string> = new Set([
  "H",
  "He",
  "B",
  "C",
  "N",
  "O",
  "F",
  "Ne",
  "Si",
  "P",
  "S",
  "Cl",
  "Ar",
  "As",
  "Se",
  "Br",
  "Kr",
  "Te",
  "I",
  "Xe",
  "At",
  "Rn",
]);

// Whether a symbol is a known element that is not a non-metal.
export function isMetal(symbol: string): boolean {
  return atomicNumber(symbol) > 0 && !NONMETALS.has(symbol);
}

export interface BondWindow {
  a: string; // the element with the lower atomic number
  b: string;
  min: number;
  max: number;
}

// The two symbols with the lower atomic number first, so an element pair has one name in either order.
export function inAtomicOrder(first: string, second: string): [string, string] {
  return atomicNumber(first) <= atomicNumber(second) ? [first, second] : [second, first];
}

// The map key of an element pair, as JSON (collision-free for any symbol).
export function pairKey(first: string, second: string): string {
  return JSON.stringify(inAtomicOrder(first, second));
}

// The covalent radius of an element in angstrom, or null when the table has none.
function covalentRadius(symbol: string): number | null {
  const table: Record<string, unknown> = covalentRadiiTable;
  const radius = table[symbol];
  return typeof radius === "number" ? radius : null;
}

// The window of an element pair, or null when it has none: the dummy element, an element with no radius, or two metals
// (unless the options allow metal pairs).
function windowOf(first: string, second: string, options: DetectionOptions): BondWindow | null {
  const [a, b] = inAtomicOrder(first, second);
  const radiusA = covalentRadius(a);
  const radiusB = covalentRadius(b);
  if (radiusA === null || radiusB === null) return null;
  if (a === DUMMY_ELEMENT || b === DUMMY_ELEMENT) return null;
  if (!options.metalPairs && isMetal(a) && isMetal(b)) return null;
  return { a, b, min: BOND_MIN_DISTANCE, max: (radiusA + radiusB) * (1 + options.tolerance) };
}

// The structure's elements, in atomic-number order.
export function elementsOf(structure: Structure): string[] {
  const symbols = new Set(structure.atoms.map((atom) => atom.element));
  return [...symbols].sort((x, y) => atomicNumber(x) - atomicNumber(y));
}

// The window of every element pair of the elements. The map keeps the order of the pairs: by the first element's atomic
// number, then the second's.
export function candidateWindows(elements: string[], options: DetectionOptions): Map<string, BondWindow> {
  const windows = new Map<string, BondWindow>();
  elements.forEach((first, i) => {
    for (const second of elements.slice(i)) {
      const bondWindow = windowOf(first, second, options);
      if (bondWindow !== null) windows.set(pairKey(first, second), bondWindow);
    }
  });
  return windows;
}

// The longest upper end of a set of windows: the reach of a neighbor list that every one of them can use. 0 for none.
export function longestReach(windows: Map<string, BondWindow>): number {
  let reach = 0;
  for (const bondWindow of windows.values()) reach = Math.max(reach, bondWindow.max);
  return reach;
}

export function inWindow(bondWindow: BondWindow, distance: number): boolean {
  return bondWindow.min <= distance && distance <= bondWindow.max;
}
