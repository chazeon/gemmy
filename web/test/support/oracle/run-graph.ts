import { type FrameCandidates } from "@/build/engine/run-candidates";
import { pairDistance } from "@/build/engine/run-graph";
import { type RunFrame } from "@/build/engine/run-images";
import { type Run } from "@/build/engine/types";
import { type Neighbor, type NeighborGraph } from "@/build/rules/bonds";
import { type Shift } from "@/build/rules/lattice";
import { type PairKey, pairKey } from "../machines/distances";
import { type LinkRuns } from "../machines/links";
import { type PairRuns } from "../machines/rules";

// The stages the graph reads: the frames (lattice and fractions), the candidates, and the bond, cluster and link machines.
export interface GraphStages {
  frames: readonly RunFrame[];
  candidates: readonly FrameCandidates[];
  bonds: readonly PairRuns[];
  clusters: readonly PairRuns[];
  links: readonly LinkRuns[];
}

// Whether half-open runs hold frame k.
export function holds(runs: readonly Run[] | undefined, k: number): boolean {
  return runs?.some((run) => run.start <= k && k < run.end) ?? false;
}

// The canonical pair of a pair key "i|j|S0,S1,S2" (machines/distances.ts).
function parsePairKey(key: PairKey): { i: number; j: number; S: Shift } {
  const [i, j, shift] = key.split("|");
  const [s0, s1, s2] = shift.split(",").map(Number);
  return { i: Number(i), j: Number(j), S: [s0, s1, s2] };
}

// Python's tuple order on (index, shift), as bonds.ts sorts the static graph.
function compareNeighbors(a: Neighbor, b: Neighbor): number {
  if (a.index !== b.index) return a.index - b.index;
  for (let axis = 0; axis < 3; axis++) {
    if (a.shift[axis] !== b.shift[axis]) return a.shift[axis] - b.shift[axis];
  }
  return 0;
}

// Frame k's neighbor graph: the candidates, then each edge a bond, cluster or link machine holds on k that the candidates
// lack (its distance from the frame's positions). Edges with a far end are absent. Each undirected edge gives one entry per
// direction, with -S on the reverse, and each list is sorted by (index, shift).
export function graphOn(stages: GraphStages, k: number): NeighborGraph {
  const far = new Set(stages.candidates[k].far);
  const edges = new Map<PairKey, { i: number; j: number; S: Shift; distance: number }>();
  const add = (i: number, j: number, S: Shift, distance: () => number) => {
    if (far.has(i) || far.has(j)) return;
    const key = pairKey(i, j, S);
    if (!edges.has(key)) edges.set(key, { i, j, S, distance: distance() });
  };
  const pairs = stages.candidates[k].pairs;
  for (let p = 0; p < pairs.i.length; p++) {
    const i = pairs.i[p];
    const j = pairs.j[p];
    const S: Shift = [pairs.shift[3 * p], pairs.shift[3 * p + 1], pairs.shift[3 * p + 2]];
    add(i, j, S, () => pairDistance(stages.frames[k], { i, j, S }));
  }
  for (const machine of [...stages.bonds, ...stages.clusters]) {
    if (!holds(machine.runs, k)) continue;
    const { i, j, S } = parsePairKey(machine.pair);
    add(i, j, S, () => pairDistance(stages.frames[k], { i, j, S }));
  }
  for (const link of stages.links) {
    if (!holds(link.runs, k)) continue;
    const S = [0, 1, 2].map((axis) => link.ligand.n[axis] - link.center.n[axis]) as Shift;
    const i = link.center.atom;
    const j = link.ligand.atom;
    add(i, j, S, () => pairDistance(stages.frames[k], { i, j, S }));
  }
  const graph: NeighborGraph = new Map();
  const push = (from: number, to: number, shift: Shift, distance: number) => {
    const list: Neighbor[] = graph.get(from) ?? [];
    list.push({ index: to, shift, distance });
    graph.set(from, list);
  };
  for (const { i, j, S, distance } of edges.values()) {
    push(i, j, S, distance);
    push(j, i, [-S[0], -S[1], -S[2]], distance);
  }
  for (const list of graph.values()) list.sort(compareNeighbors);
  return graph;
}
