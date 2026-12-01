// Molecules: the groups of atoms that Keep molecules whole (cells.whole_molecules) places by their center
// (compile/molecules.py). A molecule is a residue when the structure gives residues (a PDB, a GRO, a trajectory's
// topology), else a group of atoms joined by the scene's bonds, else one atom. An atom alone is left out of the groups:
// placing it by its center is placing it by itself. Each atom of a molecule carries the lattice shift that makes the
// molecule contiguous (`unwrap`), so the center, the mean of the unwrapped positions, does not depend on which side of
// a periodic face the file wrote each atom.
import type { Vec3 } from "../types";
import type { Structure } from "../structure/structure";
import { type NeighborGraph, bestBondRule } from "./bonds";
import type { BondRule, SceneConfig } from "./config";
import { boxShifts, checkBoxSites, wrapShift } from "./lattice";
import { type Cell, type Shift, type Site, addShifts, baseBox, image, isZeroShift } from "./sites";

export interface Molecules {
  // The molecules of two or more atoms, each as its atom indices in ascending order.
  groups: number[][];
  // The unwrap shift of every atom in a group, three whole numbers per atom (an atom in no group has zeros).
  unwrap: Int32Array;
}

type Periodic = readonly [boolean, boolean, boolean];

// The connected components of the bonds the rules draw. Each is walked from its lowest atom, and an atom takes the shift of
// the first bond that reaches it (a component that wraps round the cell has no better unwrap).
export function bondedMolecules(byIndex: Map<number, Site>, graph: NeighborGraph, rules: BondRule[]): Molecules {
  const atoms = [...byIndex.keys()].sort((a, b) => a - b);
  const unwrap = new Int32Array(3 * (atoms.length === 0 ? 0 : atoms[atoms.length - 1] + 1));
  const seen = new Set<number>();
  const groups: number[][] = [];
  for (const start of atoms) {
    if (seen.has(start)) continue;
    seen.add(start);
    const members = [start];
    for (let head = 0; head < members.length; head++) {
      const i = members[head];
      const from = shiftOf(unwrap, i);
      for (const nb of graph.get(i) ?? []) {
        if (
          seen.has(nb.index) ||
          bestBondRule(rules, siteOf(byIndex, i), siteOf(byIndex, nb.index), nb.distance) === null
        ) {
          continue;
        }
        seen.add(nb.index);
        setShift(unwrap, nb.index, addShifts(from, nb.shift));
        members.push(nb.index);
      }
    }
    if (members.length > 1) groups.push(members.sort((a, b) => a - b));
  }
  return { groups, unwrap };
}

// The residues of a structure, as molecules: the atoms that share a residue, each unwrapped to the minimum image of the
// residue's first atom along the periodic axes. An atom in no residue is alone.
export function residueMolecules(structure: Structure, byIndex: Map<number, Site>, periodic: Periodic): Molecules {
  const members = new Map<number, number[]>();
  structure.atoms.forEach((atom, i) => {
    if (atom.residue !== undefined) members.set(atom.residue, [...(members.get(atom.residue) ?? []), i]);
  });
  const unwrap = new Int32Array(3 * structure.atoms.length);
  const groups = [...members.values()].filter((atoms) => atoms.length > 1);
  for (const atoms of groups) {
    const anchor = siteOf(byIndex, atoms[0]).fractional;
    for (const i of atoms) {
      const fractional = siteOf(byIndex, i).fractional;
      setShift(
        unwrap,
        i,
        [0, 1, 2].map((axis) => (periodic[axis] ? -Math.round(fractional[axis] - anchor[axis]) : 0)) as Shift,
      );
    }
  }
  return { groups, unwrap };
}

// The molecules the config asks for, or null when it asks for none: the structure's residues when it gives any, else
// its bonded groups.
export function moleculesOf(
  structure: Structure,
  byIndex: Map<number, Site>,
  graph: NeighborGraph,
  config: SceneConfig,
  periodic: Periodic,
): Molecules | null {
  if (!config.cell.whole_molecules) return null;
  const hasResidues = structure.atoms.some((atom) => atom.residue !== undefined);
  return hasResidues ? residueMolecules(structure, byIndex, periodic) : bondedMolecules(byIndex, graph, config.bonds);
}

export function shiftOf(unwrap: Int32Array, atom: number): Shift {
  return [unwrap[3 * atom], unwrap[3 * atom + 1], unwrap[3 * atom + 2]];
}

function setShift(unwrap: Int32Array, atom: number, shift: Shift): void {
  unwrap.set(shift, 3 * atom);
}

function siteOf(byIndex: Map<number, Site>, index: number): Site {
  const site = byIndex.get(index);
  if (site === undefined) throw new Error(`no site with index ${index}`);
  return site;
}

// The molecule's center in fractions of the cell: the mean of its atoms' unwrapped fractional positions.
export function centerOf(group: readonly number[], unwrap: Int32Array, byIndex: Map<number, Site>): Vec3 {
  const total: Vec3 = [0, 0, 0];
  for (const i of group) {
    const fractional = siteOf(byIndex, i).fractional;
    for (let axis = 0; axis < 3; axis++) total[axis] += fractional[axis] + unwrap[3 * i + axis];
  }
  return total.map((sum) => sum / group.length) as Vec3;
}

// molecules.whole_box: `sites` (each atom wrapped into the cell) with the molecules placed by their centers. A molecule is
// shown once for each lattice shift that puts its center in the display box, every atom moved by that shift from its
// unwrapped place. The copy on the cell's own side is the molecule's place; the others are boundary copies. An atom in
// no molecule is windowed on its own, as baseBox does with whole_molecules off, and every atom keeps its place in the
// order.
export function wholeBox(
  sites: Site[],
  molecules: Molecules,
  byIndex: Map<number, Site>,
  cell: Cell,
  box: SceneConfig["cell"]["box"],
  periodic: Periodic,
  eps: number,
): Site[] {
  const placed = new Map<number, Site[]>();
  for (const group of molecules.groups) {
    const center = centerOf(group, molecules.unwrap, byIndex);
    const own = wrapShift(center, periodic);
    const shifts = boxShifts(center, box, periodic, eps);
    checkBoxSites(shifts.length * group.length, group.length);
    for (const i of group) {
      placed.set(
        i,
        shifts.map((n) => ({
          ...image(siteOf(byIndex, i), addShifts(shiftOf(molecules.unwrap, i), n), cell),
          copy: !isZeroShift(addShifts(n, [-own[0], -own[1], -own[2]])),
        })),
      );
    }
  }
  const alone = sites.filter((site) => !placed.has(site.index));
  for (const site of baseBox(alone, cell, box, periodic, eps)) {
    const copies = placed.get(site.index) ?? [];
    copies.push(site);
    placed.set(site.index, copies);
  }
  return sites.flatMap((site) => placed.get(site.index) ?? []);
}

// The sites inside the display box: each atom on its own, or, with cells.whole_molecules, each molecule by its center.
export function windowSites(
  wrapped: Site[],
  molecules: Molecules | null,
  byIndex: Map<number, Site>,
  cell: Cell,
  config: SceneConfig,
  periodic: Periodic,
): Site[] {
  const { box, eps } = config.cell;
  return molecules === null
    ? baseBox(wrapped, cell, box, periodic, eps)
    : wholeBox(wrapped, molecules, byIndex, cell, box, periodic, eps);
}
