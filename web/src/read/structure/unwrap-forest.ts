// The molecules of frame 1 as R17 unwraps them: the atoms linked by the default bond windows and by the config's bond rules,
// each molecule walked once from its lowest atom. A trajectory's unwrap (normalize/unwrap.ts unwrapStep) keeps every molecule whole by following this walk, so
// the links are fixed by frame 1 and by no config. Typed arrays only, so the forest posts to workers as it is.
import { candidateWindows, DEFAULT_DETECTION, elementsOf, inWindow, longestReach, pairKey } from "./bond-windows";
import { type NeighborSource, type Structure } from "./structure";

// A config bond rule (NormalizationChoices.bondRules) as the unwrap's walk reads it: `a` and `b` match an atom's label or element.
export interface BondRuleWindow {
  readonly a: string;
  readonly b: string;
  readonly min: number;
  readonly max: number;
}

export interface UnwrapForest {
  // Every atom once, molecule after molecule, each molecule in breadth-first order from its lowest atom.
  order: Int32Array;
  // Per atom: the atom that reached it in the walk, or -1 for a molecule's root.
  parent: Int32Array;
  // Per atom: its molecule's index (molecules are numbered in `order`).
  molecule: Int32Array;
  // Per molecule: its atom count.
  size: Int32Array;
}

// Two atoms that are one bond apart.
interface Links {
  from: number[];
  to: number[];
}

// The forest of a structure. Its molecules are the atoms linked by frame 1's default bond windows and by the config's bond
// rules; when no two atoms are linked the file's residues are the molecules instead, and when it has none either, every
// atom is alone.
export function unwrapForestOf(
  structure: Structure,
  source: NeighborSource,
  rules: readonly BondRuleWindow[],
): UnwrapForest {
  let links = bondLinks(structure, source, rules);
  if (links.from.length === 0) links = residueLinks(structure);
  return walk(structure.atoms.length, links);
}

// The pairs of frame 1's neighbor list that lie inside their element pair's default window or inside a bond rule's.
function bondLinks(structure: Structure, source: NeighborSource, rules: readonly BondRuleWindow[]): Links {
  const windows = candidateWindows(elementsOf(structure), DEFAULT_DETECTION);
  const links: Links = { from: [], to: [] };
  const reach = Math.max(longestReach(windows), ...rules.map((rule) => rule.max));
  if (reach === 0) return links;
  const pairs = source.neighbors(reach);
  for (let n = 0; n < pairs.i.length; n++) {
    const [i, j, d] = [pairs.i[n], pairs.j[n], pairs.d[n]];
    if (i === j) continue;
    const window = windows.get(pairKey(source.symbols[i], source.symbols[j]));
    const bonded =
      (window !== undefined && inWindow(window, d)) || rules.some((rule) => ruleLinks(rule, source, i, j, d));
    if (!bonded) continue;
    links.from.push(i);
    links.to.push(j);
  }
  return links;
}

// Whether a bond rule links atoms i and j at distance d: one matches `a` and the other `b` (by label or element), in either order.
function ruleLinks(rule: BondRuleWindow, source: NeighborSource, i: number, j: number, d: number): boolean {
  if (d < rule.min || d > rule.max) return false;
  const named = (atom: number, name: string) => source.labels[atom] === name || source.symbols[atom] === name;
  return (named(i, rule.a) && named(j, rule.b)) || (named(j, rule.a) && named(i, rule.b));
}

// Each residue's atoms linked to its first atom. An atom in no residue is linked to nothing.
function residueLinks(structure: Structure): Links {
  const links: Links = { from: [], to: [] };
  const first = new Map<number, number>();
  structure.atoms.forEach((atom, k) => {
    if (atom.residue === undefined) return;
    const root = first.get(atom.residue);
    if (root === undefined) {
      first.set(atom.residue, k);
      return;
    }
    links.from.push(root);
    links.to.push(k);
  });
  return links;
}

// The walk: molecules by their lowest atom, each breadth-first with neighbors in ascending index.
function walk(atoms: number, links: Links): UnwrapForest {
  const neighbors = adjacency(atoms, links);
  const order = new Int32Array(atoms);
  const parent = new Int32Array(atoms).fill(-1);
  const molecule = new Int32Array(atoms).fill(-1);
  const sizes: number[] = [];
  let placed = 0;
  for (let root = 0; root < atoms; root++) {
    if (molecule[root] >= 0) continue;
    const index = sizes.length;
    const begin = placed;
    molecule[root] = index;
    order[placed++] = root;
    for (let at = begin; at < placed; at++) {
      const atom = order[at];
      for (let k = neighbors.start[atom]; k < neighbors.start[atom + 1]; k++) {
        const next = neighbors.list[k];
        if (molecule[next] >= 0) continue;
        molecule[next] = index;
        parent[next] = atom;
        order[placed++] = next;
      }
    }
    sizes.push(placed - begin);
  }
  return { order, parent, molecule, size: Int32Array.from(sizes) };
}

// Every atom's neighbors in ascending index: atom a's are list[start[a]] up to list[start[a + 1]].
function adjacency(atoms: number, links: Links): { start: Int32Array; list: Int32Array } {
  const start = new Int32Array(atoms + 1);
  for (let n = 0; n < links.from.length; n++) {
    start[links.from[n] + 1]++;
    start[links.to[n] + 1]++;
  }
  for (let a = 0; a < atoms; a++) start[a + 1] += start[a];
  const list = new Int32Array(start[atoms]);
  const filled = start.slice(0, atoms);
  for (let n = 0; n < links.from.length; n++) {
    list[filled[links.from[n]]++] = links.to[n];
    list[filled[links.to[n]]++] = links.from[n];
  }
  for (let a = 0; a < atoms; a++) list.subarray(start[a], start[a + 1]).sort();
  return { start, list };
}
