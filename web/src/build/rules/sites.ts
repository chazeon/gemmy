// Sites: one atom position each (compile/sites.py). Images keep the atom's index and carry the integer lattice shift.

import { type RuleMatch } from "@/build/config/config";
import { type FarMask } from "@/core/model/atoms";
import { type Vec3 } from "@/core/model/ids";
import { type NeighborSource, type Structure } from "@/read/structure/structure";
import {
  type BoxRanges,
  boxImageCount,
  boxShifts,
  checkBoxSites,
  type LatticeRows,
  type LimitRanges,
  offset,
  type Shift,
  snap,
  withinLimits,
  wrapShift,
} from "./lattice";

export interface Site {
  index: number; // the unit-cell atom index; images keep it and set `shift`
  element: string;
  label: string; // POSCAR species label, sidecar or labeler; defaults to the element
  fractional: Vec3;
  position: Vec3;
  shift: Shift;
  copy: boolean; // an extra boundary copy made by the display box
}

// What a rule matches an atom by: its element and its label.
export type Named = Pick<Site, "element" | "label">;

// The identity of a point: (base atom index, integer image shift), as one string so it can key a Map or a Set.
// The single place identity is defined.
export type PointKey = string;

export function pointKey(site: Pick<Site, "index" | "shift">): PointKey {
  return `${site.index}:${site.shift.join(",")}`;
}

export function addShifts(a: Shift, b: Shift): Shift {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function sameShift(a: Shift, b: Shift): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

export function isZeroShift(shift: Shift): boolean {
  return sameShift(shift, [0, 0, 0]);
}

// Site.image: this atom moved by an integer lattice shift, relative to the unshifted atom.
export function image(site: Site, shift: Shift, cell: LatticeRows): Site {
  return { ...site, ...offset(site.position, site.fractional, shift, cell), shift: [shift[0], shift[1], shift[2]] };
}

// Site.translate: this site moved by a further integer lattice shift (shifts accumulate).
export function translate(site: Site, shift: Shift, cell: LatticeRows): Site {
  return { ...site, ...offset(site.position, site.fractional, shift, cell), shift: addShifts(site.shift, shift) };
}

// sites.build_sites: one site per unit-cell atom, from the neighbor source's atoms, except the far atoms (`far`: no site, so it
// is not drawn, centered, windowed, labeled or displaced). A site's index is its atom's index in the file. The label is the
// structure's style key for the atom, or the element when there is no style key.
export function buildSites(structure: Structure, source: NeighborSource, far: FarMask): Site[] {
  const keys = structure.atoms.map((atom) => atom.styleKey || atom.element);
  const masked = new Set(far.atoms);
  const sites: Site[] = [];
  source.symbols.forEach((element, i) => {
    if (masked.has(i)) return;
    sites.push({
      index: i,
      element,
      label: keys.length > 0 ? keys[i] : element,
      fractional: [source.scaled[i][0], source.scaled[i][1], source.scaled[i][2]],
      position: [source.positions[i][0], source.positions[i][1], source.positions[i][2]],
      shift: [0, 0, 0],
      copy: false,
    });
  });
  return sites;
}

// sites.snap_sites: pull coordinates within eps of an integer onto it on periodic axes, so a structure written either
// way is the same site.
export function snapSites(
  sites: Site[],
  cell: LatticeRows,
  eps: number,
  periodic: readonly [boolean, boolean, boolean],
): Site[] {
  return sites.map((site) => {
    const snapped = snap(site.fractional, site.position, cell, eps, periodic);
    return snapped === null ? site : { ...site, fractional: snapped.fractional, position: snapped.position };
  });
}

// sites.wrap_sites: translate each (already snapped) site into [0, 1) on periodic axes. Identity stays (index, shift).
export function wrapSites(sites: Site[], cell: LatticeRows, periodic: readonly [boolean, boolean, boolean]): Site[] {
  return sites.map((site) => {
    const shift = wrapShift(site.fractional, periodic);
    return shift.some((n) => n !== 0) ? image(site, shift, cell) : site;
  });
}

// sites.base_box: sites in the display box (fractional range per axis, default [0, 1], inclusive with eps). A periodic
// atom on a box face is shown on both faces, on an edge 4 times, at a corner 8 times. Copies keep the atom's index.
export function baseBox(
  sites: Site[],
  cell: LatticeRows,
  box: BoxRanges,
  periodic: readonly [boolean, boolean, boolean],
  eps: number,
): Site[] {
  // The copies of every site are counted before any is made: a box too large for the page is refused here.
  const copies = sites.reduce((sum, site) => sum + boxImageCount(site.fractional, box, periodic, eps), 0);
  checkBoxSites(copies, sites.length);
  const out: Site[] = [];
  for (const site of sites) {
    for (const n of boxShifts(site.fractional, box, periodic, eps)) {
      out.push(n.some((k) => k !== 0) ? { ...translate(site, n, cell), copy: true } : site);
    }
  }
  return out;
}

// sites.select_sites: keep the sites inside the cartesian limits (all of them when there are no limits).
export function selectSites(sites: Site[], limits: LimitRanges | null | undefined): Site[] {
  return sites.filter((site) => withinLimits(site.position, limits));
}

// sites.name_matches: whether a name (a rule's or a selection's) is this site's species label. Labels only: `C`
// does not match `C_dna`.
export function nameMatches(name: string, site: Site): boolean {
  return name === site.label;
}

// sites.rule_name_matches: whether a rule's name is this site's label (match "labels") or its element (match "elements").
export function ruleNameMatches(match: RuleMatch, name: string, site: Pick<Site, "element" | "label">): boolean {
  return name === (match === "elements" ? site.element : site.label);
}

// sites.rule_names: whether any of a rule's names (its ligands, or its `except` list; none is no names) is this site's
// label or element, as ruleNameMatches reads each.
export function ruleNames(
  match: RuleMatch,
  names: readonly string[] | null | undefined,
  site: Pick<Site, "element" | "label">,
): boolean {
  return (names ?? []).some((name) => ruleNameMatches(match, name, site));
}

// sites.is_excepted: whether a rule's `except` list leaves the site out: a name that is the site's label or its element
// does, whatever the rule's own match (CSS's :not() takes any selector).
export function isExcepted(
  names: readonly string[] | null | undefined,
  site: Pick<Site, "element" | "label">,
): boolean {
  return (names ?? []).some((name) => name === site.label || name === site.element);
}

// sites.within_window: whether a distance lies in a rule's window, bounds included. The bounds and the distance are
// compared at Float32 precision, as the trajectory bake compares them (build/motion-compile/connectivity.ts).
export function withinWindow(low: number, high: number, distance: number): boolean {
  const near = Math.fround(distance);
  return Math.fround(low) <= near && near <= Math.fround(high);
}
