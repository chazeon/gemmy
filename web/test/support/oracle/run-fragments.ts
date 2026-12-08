// Dissociation (phase-4 contract §3, "Dissociation"): the fragments of each molecule on each frame, from the bond
// machines' settled runs. An edge is a bond pair whose runs contain the frame, with neither atom far on it, that lies
// inside one placement group and whose shift fits the offsets (S = o_j - o_i). A group's members split into the
// components over its edges; a part is named by its lowest atom. Residue-only groups never split. Then the partition
// debounce (§3) runs forward over the frames.

import { type PlacementGroups } from "@/build/engine/groups";
import { type FragmentPartition, type PlacementGroup, type Run } from "@/build/engine/types";
import { type PairRuns } from "../machines/rules";

export interface FragmentInput {
  // Frame 1's placement groups (groups.ts): each atom's group id, its offset (3 ints per atom) and the groups.
  placement: PlacementGroups;
  // The bond rules' machine runs after debounce, one entry per (pair, rule). The caller passes bond rules only.
  bonds: readonly PairRuns[];
  // far[k][a] is 1 when atom a is far on frame k, else 0 (one Uint8Array per frame, one entry per atom).
  far: readonly Uint8Array[];
  // The number of frames N; far has N entries.
  frameCount: number;
  // The partition debounce m, in frames.
  debounce: number;
  window: number;
}

interface Edge {
  i: number;
  j: number;
  runs: Run[];
}

export function fragmentPartition(input: FragmentInput): FragmentPartition {
  const { placement, far, frameCount, debounce, window } = input;
  const { group, groups } = placement;
  const members = membersOfGroups(group, groups.length);
  const template = resetTemplate(group, groups);
  const edgesAt = edgesByFrame(input, frameCount);
  const parent = new Int32Array(group.length);
  const raw: Int32Array[] = [];
  for (let k = 0; k < frameCount; k++) {
    parent.set(template);
    for (const edge of edgesAt[k]) {
      if (far[k][edge.i] === 0 && far[k][edge.j] === 0) union(parent, edge.i, edge.j);
    }
    raw.push(Int32Array.from(parent.keys(), (atom) => find(parent, atom)));
  }
  const settled = debouncePartitions(raw, debounce, window);
  return partitionMaps(settled, members, groups.length);
}

// The bond pairs that can join fragments: in one group that is not residue-only, and with shift S = o_j - o_i.
// Each one's runs are listed per frame in edgesByFrame.
function fittingEdges(input: FragmentInput): Edge[] {
  const { group, offset, groups } = input.placement;
  const edges: Edge[] = [];
  for (const entry of input.bonds) {
    const [head, tail, shiftText] = entry.pair.split("|");
    const i = Number(head);
    const j = Number(tail);
    const shift = shiftText.split(",").map(Number);
    if (group[i] !== group[j] || groups[group[i]].residueOnly || groups[group[i]].infinite) continue;
    const fits = [0, 1, 2].every((axis) => offset[3 * j + axis] - offset[3 * i + axis] === shift[axis]);
    if (fits) edges.push({ i, j, runs: entry.runs });
  }
  return edges;
}

function edgesByFrame(input: FragmentInput, frameCount: number): Edge[][] {
  const perFrame: Edge[][] = Array.from({ length: frameCount }, () => []);
  for (const edge of fittingEdges(input)) {
    for (const run of edge.runs) {
      for (let k = run.start; k < run.end; k++) perFrame[k].push(edge);
    }
  }
  return perFrame;
}

// Each atom's starting parent: itself, or its group's lowest atom for a residue-only group (it never splits).
function resetTemplate(group: Int32Array, groups: readonly PlacementGroup[]): Int32Array {
  return Int32Array.from(group, (g, atom) => (groups[g].residueOnly || groups[g].infinite ? groups[g].lowest : atom));
}

// Union by lowest index: a set's root is its lowest atom, so find gives the fragment's name.
function union(parent: Int32Array, a: number, b: number): void {
  const ra = find(parent, a);
  const rb = find(parent, b);
  if (ra < rb) parent[rb] = ra;
  else if (rb < ra) parent[ra] = rb;
}

function find(parent: Int32Array, atom: number): number {
  let x = atom;
  while (parent[x] !== x) {
    parent[x] = parent[parent[x]];
    x = parent[x];
  }
  return x;
}

// A raw run decides when it reaches m or touches a file boundary. In other runs the last decision
// holds for W frames inclusive of its decision frame, then the current raw partition takes over.
function debouncePartitions(raw: Int32Array[], m: number, window: number): Int32Array[] {
  const settled: Int32Array[] = [];
  let last = -Infinity;
  let start = 0;
  while (start < raw.length) {
    let end = start + 1;
    while (end < raw.length && sameLabels(raw[end], raw[start])) end++;
    const decided = start === 0 || end === raw.length || end - start >= m;
    for (let k = start; k < end; k++) {
      if (decided) last = k;
      settled.push(k - last < window ? raw[last] : raw[k]);
    }
    start = end;
  }
  return settled;
}

function sameLabels(a: Int32Array, b: Int32Array): boolean {
  return a.every((value, atom) => value === b[atom]);
}

// Each group's members in ascending atom order.
function membersOfGroups(group: Int32Array, groupCount: number): Int32Array[] {
  const lists: number[][] = Array.from({ length: groupCount }, () => []);
  for (let atom = 0; atom < group.length; atom++) lists[group[atom]].push(atom);
  return lists.map((list) => Int32Array.from(list));
}

// Per frame, a map from group id to its members' fragment ids. Frames with equal partitions share one map.
function partitionMaps(settled: Int32Array[], members: Int32Array[], groupCount: number): Map<number, Int32Array>[] {
  const maps: Map<number, Int32Array>[] = [];
  let last: Int32Array | undefined;
  let lastMap = new Map<number, Int32Array>();
  for (const labels of settled) {
    if (last === undefined || !sameLabels(labels, last)) {
      lastMap = new Map<number, Int32Array>();
      for (let g = 0; g < groupCount; g++) {
        lastMap.set(
          g,
          Int32Array.from(members[g], (atom) => labels[atom]),
        );
      }
      last = labels;
    }
    maps.push(lastMap);
  }
  return maps;
}
