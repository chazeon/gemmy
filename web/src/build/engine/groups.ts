// Placement groups: the molecules the placement stage keeps whole (phase-4 contract, §3 "Placement groups and keep
// centered"). Membership is the connected components of the bond rules on frame 1, counting every edge of the
// neighbor search before any window, limit or selection. An atom no rule bonds takes its residue. Each atom gets its
// group and its offset o in whole cells, so that p + o is the atom's place in its molecule. Pure: the neighbor pairs
// come in, nothing is read from the page.

import { type BondRule, type SceneConfig } from "@/build/config/config";
import { wholeMoleculesOf } from "@/build/config/config-kind";
import { bondMatches } from "@/build/rules/bonds";
import { type Shift } from "@/build/rules/lattice";
import { windowTest } from "@/build/rules/pair-test";
import { type Site } from "@/build/rules/sites";
import { type Vec3 } from "@/core/model/ids";
import { type AtomRecord, type NeighborPairs, type Structure } from "@/read/structure/structure";
import { type PlacementGroup } from "./types";

export interface GroupInput {
  // Frame 1 of the file: each atom's element, label, fractional position and residue.
  structure: Structure;
  // The config's bond rules, and cells.whole_molecules when it sets one.
  config: SceneConfig;
  // The resolved periodic axes: a residue's offsets wrap on these only.
  periodic: [boolean, boolean, boolean];
  // Frame 1's neighbor pairs within membershipCutoff(config.bonds): every edge, with its shift.
  neighbors: NeighborPairs;
}

export interface PlacementGroups {
  // Each atom's group id, a dense index into groups.
  group: Int32Array;
  // Each atom's offset o in whole cells, three integers per atom. Zero for an atom of an infinite group.
  offset: Int32Array;
  groups: PlacementGroup[];
  // Whether the config, or the file's kind when it leaves the choice out, keeps molecules whole.
  wholeMolecules: boolean;
}

// One directed bond from an atom to a neighbor image: the neighbor's index and its shift S.
interface BondEdge {
  to: number;
  shift: Shift;
}

// The neighbor search's cutoff for membership: the longest reach of a bond rule. Pairs beyond it draw no bond.
export function membershipCutoff(rules: readonly BondRule[]): number {
  return Math.max(0, ...rules.map((rule) => rule.max_distance));
}

export function placementGroups(input: GroupInput): PlacementGroups {
  const { structure, config, periodic, neighbors } = input;
  const atoms = structure.atoms;
  const adjacency = bondAdjacency(atoms, neighbors, config.bonds);
  const walk = walkComponents(adjacency);
  const group = new Int32Array(atoms.length);
  const offset = new Int32Array(3 * atoms.length);
  const groups: PlacementGroup[] = [];
  // A bonded component's group, by component id; a residue's group and its first atom, by residue number.
  const groupOfComponent = new Map<number, number>();
  const groupOfResidue = new Map<number, { id: number; first: AtomRecord }>();

  // Atoms in index order, so each group's first atom is its lowest.
  atoms.forEach((atom, a) => {
    const component = walk.componentOf[a];
    if (component !== -1) {
      let id = groupOfComponent.get(component);
      if (id === undefined) {
        id = groups.length;
        groupOfComponent.set(component, id);
        groups.push({ lowest: a, infinite: walk.infinite[component], residueOnly: false });
      }
      group[a] = id;
      // An infinite component's atoms are placed alone, so they keep zero offsets.
      if (!walk.infinite[component]) copyOffset(offset, a, walk.offset);
      return;
    }
    if (atom.residue === undefined) {
      group[a] = groups.length;
      groups.push({ lowest: a, infinite: false, residueOnly: false });
      return;
    }
    let residue = groupOfResidue.get(atom.residue);
    if (residue === undefined) {
      residue = { id: groups.length, first: atom };
      groupOfResidue.set(atom.residue, residue);
      groups.push({ lowest: a, infinite: false, residueOnly: true });
    }
    group[a] = residue.id;
    residueOffset(offset, a, atom.fractional, residue.first.fractional, periodic);
  });

  return { group, offset, groups, wholeMolecules: wholeMoleculesOf(config, structure) };
}

// The directed bonds each rule admits. The walk reads neighbor index and shift in order.
function bondAdjacency(atoms: AtomRecord[], neighbors: NeighborPairs, rules: BondRule[]): BondEdge[][] {
  const sites = atoms.map(siteOfAtom);
  const adjacency: BondEdge[][] = atoms.map(() => []);
  for (let n = 0; n < neighbors.i.length; n++) {
    const from = neighbors.i[n];
    const to = neighbors.j[n];
    const shift: Shift = [neighbors.S[3 * n], neighbors.S[3 * n + 1], neighbors.S[3 * n + 2]];
    if (
      !rules.some(
        (rule) =>
          windowTest(rule, sites[from], sites[to], shift, neighbors.d[n]) && bondMatches(rule, sites[from], sites[to]),
      )
    )
      continue;
    adjacency[from].push({ to, shift });
  }
  for (const edges of adjacency) edges.sort(byNeighbor);
  return adjacency;
}

// The site the bond matcher reads: only its element and label, and its index for the rules that name atoms by index.
function siteOfAtom(atom: AtomRecord, index: number): Site {
  return {
    index,
    element: atom.element,
    label: atom.styleKey || atom.element,
    fractional: atom.fractional,
    position: [0, 0, 0],
    shift: [0, 0, 0],
    copy: false,
  };
}

function byNeighbor(a: BondEdge, b: BondEdge): number {
  if (a.to !== b.to) return a.to - b.to;
  for (let axis = 0; axis < 3; axis++) {
    if (a.shift[axis] !== b.shift[axis]) return a.shift[axis] - b.shift[axis];
  }
  return 0;
}

// The connected components of the bonds, each walked breadth-first from its lowest atom: a neighbor's offset is its parent's
// plus the shift of the bond, and the first route to an atom is the one kept. Afterwards every bond is checked: a component
// with a bond whose offsets disagree with its shift winds through the cell, so it is infinite. Atoms no bond reaches stay
// out (componentOf -1).
function walkComponents(adjacency: BondEdge[][]): { componentOf: Int32Array; offset: Int32Array; infinite: boolean[] } {
  const count = adjacency.length;
  const componentOf = new Int32Array(count).fill(-1);
  const offset = new Int32Array(3 * count);
  let components = 0;
  for (let lowest = 0; lowest < count; lowest++) {
    if (componentOf[lowest] !== -1 || adjacency[lowest].length === 0) continue;
    const component = components++;
    componentOf[lowest] = component;
    const queue = [lowest];
    for (let head = 0; head < queue.length; head++) {
      const parent = queue[head];
      for (const edge of adjacency[parent]) {
        if (componentOf[edge.to] !== -1) continue;
        componentOf[edge.to] = component;
        for (let axis = 0; axis < 3; axis++) {
          offset[3 * edge.to + axis] = offset[3 * parent + axis] + edge.shift[axis];
        }
        queue.push(edge.to);
      }
    }
  }
  const infinite: boolean[] = new Array<boolean>(components).fill(false);
  adjacency.forEach((edges, from) => {
    for (const edge of edges) {
      if (!bondAgreesWithOffsets(offset, from, edge)) infinite[componentOf[from]] = true;
    }
  });
  return { componentOf, offset, infinite };
}

// Whether a bond's shift is the offset difference of its two atoms: o_to - o_from = S.
function bondAgreesWithOffsets(offset: Int32Array, from: number, edge: BondEdge): boolean {
  return [0, 1, 2].every((axis) => offset[3 * edge.to + axis] - offset[3 * from + axis] === edge.shift[axis]);
}

function copyOffset(target: Int32Array, atom: number, source: Int32Array): void {
  for (let axis = 0; axis < 3; axis++) target[3 * atom + axis] = source[3 * atom + axis];
}

// A residue's atom offset: the whole cell that brings its fraction nearest the residue's first atom, per periodic axis.
// -floor(f - f_first + 0.5) is TS's -Math.round of the difference, so a difference of exactly +0.5 takes -1.
function residueOffset(
  target: Int32Array,
  atom: number,
  fractional: Vec3,
  firstFractional: Vec3,
  periodic: [boolean, boolean, boolean],
): void {
  for (let axis = 0; axis < 3; axis++) {
    target[3 * atom + axis] = periodic[axis] ? -Math.floor(fractional[axis] - firstFractional[axis] + 0.5) : 0;
  }
}
