import { type CheckedRef, type FileAtoms } from "@/build/compile/selection";
import { type BondRule, type ClusterRule, type PolyhedronRule, type SceneConfig } from "@/build/config/config";
import { wholeMoleculesOf } from "@/build/config/config-kind";
import { draftFacts } from "@/build/engine/assemble-frame";
import { nFromRef } from "@/build/engine/context";
import { type FrameFacts, type Hull, limitsOf, windowFor } from "@/build/engine/frame-facts";
import { maxDistanceOf, type PreparedRun } from "@/build/engine/run-facts";
import { type FrameDraft } from "@/build/engine/style-facts";
import { placedPosition } from "@/build/engine/transform";
import { type FragmentPartition } from "@/build/engine/types";
import { type Window } from "@/build/engine/window";
import { bondCutoff, siteAt } from "@/build/rules/bonds";
import { type LatticeRows, type Shift } from "@/build/rules/lattice";
import { type PairRule, type PairTest } from "@/build/rules/pair-test";
import { polyhedronName } from "@/build/rules/polyhedra";
import { addShifts, image, type Site } from "@/build/rules/sites";
import { type Vec3 } from "@/core/model/ids";
import { type Scene } from "@/core/model/scene";
import { SelectionError } from "@/read/structure/atom-identity";
import { directedKey, pairKey } from "../machines/distances";
import { type Epochs, epochsOf, occurrenceAt } from "./run-epochs";
import { graphOn, holds } from "./run-graph";
import { type ImageRuns, imageRunsOf } from "./run-images";
import { type Machines } from "./run-machines";

// The history's settings: hysteresis h and debounce m (§5), the fragment partition of the run (run-fragments.ts), and whether
// the run keeps history. Without history the epochs give one hull occurrence per frame (each keyed 0 | 0).
export interface HistorySettings {
  hysteresis: number;
  debounce: number;
  partition: FragmentPartition;
  withHistory: boolean;
}

// The run's settled stages (§5, R11): what runFacts reads. The image runs of each atom and the epochs with their hull
// occurrences; the machines and the prepared run are kept beside them.
export interface RunSettled {
  prepared: PreparedRun;
  machines: Machines;
  images: ImageRuns[][];
  epochs: Epochs;
  window: Window;
}

// The run's epoch and image stages (§5, R11) on the machines under the history settings: the image runs of each atom, and the
// epochs with their hull occurrences (one occurrence per frame when the run keeps no history).
export function settleRun(prepared: PreparedRun, machines: Machines, history: HistorySettings): RunSettled {
  const { config, structure, context, frames } = prepared;
  const window = windowFor(config, prepared.periodic);
  return {
    prepared,
    machines,
    window,
    images: imageRunsOf({
      context,
      partition: history.partition,
      frames,
      far: machines.far,
      wholeMolecules: wholeMoleculesOf(config, structure),
      window,
      limits: limitsOf(config),
      eps: config.cell.eps,
      hysteresis: history.hysteresis,
      maxDistance: maxDistanceOf(config),
      debounce: history.debounce,
      holdWindow: history.withHistory ? config.motion.window : 1,
    }),
    epochs: epochsOf({
      frameCount: frames.length,
      links: machines.links,
      far: machines.far,
      positions: frames.map((frame) => frame.fractions),
      lattices: frames.map((frame) => frame.lattice),
      rules: config.polyhedra,
      perFrame: !history.withHistory,
      window: history.withHistory ? config.motion.window : 1,
    }),
  };
}

// The facts of frame k of a settled run (R11): sites at p(k) + n + t(k), the placed images (copy from the image runs, R12.3),
// the graph, the machines' pair test, the refs (through frame 1's wrap, R11.3) and the epoch hulls.
export function runFacts(k: number, settled: RunSettled): FrameFacts {
  const { prepared, machines, epochs, window } = settled;
  const { config, sites, context } = prepared;
  const frame = prepared.frames[k];
  const translation = [0, 1, 2].map((axis) => context.translation[3 * k + axis]) as Vec3;
  const cell = rowsOf(frame.lattice);
  const far = new Set(machines.candidates[k].far);
  const base = (atom: number): Site => {
    const fractional = [0, 1, 2].map((axis) => frame.fractions[3 * atom + axis] + translation[axis]) as Vec3;
    const position = placedPosition(fractional, [0, 0, 0], { lattice: frame.lattice, translation: [0, 0, 0] });
    return { ...sites[atom], fractional, position, shift: [0, 0, 0], copy: false };
  };
  const byIndex = new Map<number, Site>();
  for (let atom = 0; atom < sites.length; atom++) {
    if (!far.has(atom)) byIndex.set(atom, base(atom));
  }
  const placed: Site[] = [];
  settled.images.forEach((images, atom) => {
    for (const run of images) {
      if (!holds(run.runs, k)) continue;
      placed.push({ ...image(base(atom), run.n, cell), copy: holds(run.copies, k) });
    }
  });
  return {
    byIndex,
    file: { count: sites.length, far: { cutoff: bondCutoff(config), atoms: Int32Array.from(far) } } satisfies FileAtoms,
    cell,
    periodic: prepared.periodic,
    window,
    wrapShift: context.wrapShift,
    placed,
    graph: graphOn(
      {
        frames: prepared.frames,
        candidates: machines.candidates,
        bonds: machines.bonds,
        clusters: machines.clusters,
        links: machines.links,
      },
      k,
    ),
    test: pairTestOn(settled, k),
    refs: prepared.refs,
    resolveRef: (ref) => refSite(ref, settled, byIndex, cell),
    hullAt: (center, rule) => hullOn(center, rule, { config, epochs, k, byIndex, cell }),
  };
}

// The pair test on frame k (R11.2): a bond or cluster pair is drawn when its machine holds on k, a polyhedron link when its
// directed link does. The rule's kind is read from its config list.
function pairTestOn(settled: RunSettled, k: number): PairTest {
  const { config } = settled.prepared;
  const { machines } = settled;
  const bondRuns = new Map(machines.bonds.map((pair) => [`${pair.pair}#${pair.rule}`, pair.runs]));
  const clusterRuns = new Map(machines.clusters.map((pair) => [`${pair.pair}#${pair.rule}`, pair.runs]));
  const linkRunsByKey = new Map(machines.links.map((link) => [link.key, link.runs]));
  return (rule: PairRule, a: Site, b: Site, shift: Shift): boolean => {
    const bond = config.bonds.indexOf(rule as BondRule);
    if (bond >= 0) return holds(bondRuns.get(`${pairKey(a.index, b.index, shift)}#${bond}`), k);
    const cluster = config.clusters.indexOf(rule as ClusterRule);
    if (cluster >= 0) return holds(clusterRuns.get(`${pairKey(a.index, b.index, shift)}#${cluster}`), k);
    const polyhedron = config.polyhedra.indexOf(rule as PolyhedronRule);
    const key = directedKey({ atom: a.index, n: [0, 0, 0] }, { atom: b.index, n: shift });
    return holds(linkRunsByKey.get(`${key}#${polyhedron}`), k);
  };
}

// The site a ref names: the atom's site moved to the image the ref names through frame 1's wrap (R11.3, never by wrapping the
// current frame's site).
function refSite(ref: CheckedRef, settled: RunSettled, byIndex: Map<number, Site>, cell: LatticeRows): Site {
  const { index, shift: refShift } = ref;
  const site = byIndex.get(index);
  if (site === undefined) {
    const count = settled.prepared.sites.length;
    throw new SelectionError(
      index < count
        ? `atom ${index} is far outside the cell and not drawn`
        : `atom ${index} does not exist; the structure has ${count} atoms`,
    );
  }
  const { wrapShift } = settled.prepared.context;
  const wrap: Vec3 = [wrapShift[3 * index], wrapShift[3 * index + 1], wrapShift[3 * index + 2]];
  return image(site, nFromRef(refShift ?? [0, 0, 0], wrap), cell);
}

// The hull at a center image on frame k: the epoch occurrence that covers k, its ligands at the center's shift plus each
// ligand's S (R11.3). Its faces index the occurrence's ligand order, and its polyhedron key carries its epoch and hull.
function hullOn(
  center: Site,
  rule: PolyhedronRule,
  frame: { config: SceneConfig; epochs: Epochs; k: number; byIndex: Map<number, Site>; cell: LatticeRows },
): Hull {
  const ruleIndex = frame.config.polyhedra.indexOf(rule);
  const occurrence = occurrenceAt(frame.epochs.get(`${center.index}#${ruleIndex}`) ?? [], frame.k);
  if (occurrence === undefined) return { spec: null, warning: null, occurrence: { epoch: "0", hull: "0" } };
  const ligands = occurrence.ligands.map((ligand) =>
    image(siteAt(frame.byIndex, ligand.atom), addShifts(center.shift, ligand.shift), frame.cell),
  );
  const name = polyhedronName(rule, ligands.length);
  return {
    spec: { center, ligands, faces: occurrence.faces, rule, ruleIndex, name },
    warning: null,
    occurrence: { epoch: occurrence.epoch, hull: occurrence.hull },
  };
}

// A lattice's nine numbers as rows (the cell vectors).
function rowsOf(lattice: Float64Array): LatticeRows {
  return [
    [lattice[0], lattice[1], lattice[2]],
    [lattice[3], lattice[4], lattice[5]],
    [lattice[6], lattice[7], lattice[8]],
  ];
}

// The one-frame document of frame k of a settled run: the stages (§4, 5 to 13) on runFacts. The messages the stages raise
// are added to warnings.
export function frameDocument(k: number, settled: RunSettled, warnings: string[]): Scene {
  return frameDraft(k, settled, warnings).doc;
}

// The same with the style facts of the frame's records beside the document (style-facts.ts).
export function frameDraft(k: number, settled: RunSettled, warnings: string[]): FrameDraft {
  const { prepared } = settled;
  return draftFacts(runFacts(k, settled), {
    config: prepared.config,
    structure: prepared.structure,
    origin: prepared.frames[k].origin,
    vectors: prepared.vectors,
    warnings,
  });
}

// The fragment partition with no split (run-fragments.ts): every group keeps its lowest atom as its one id on every frame.
// group is the atoms' group ids (placement.group); the atoms of a group are in ascending order, so the first is the lowest.
export function unsplitPartition(group: Int32Array, frameCount: number): FragmentPartition {
  const members = new Map<number, number[]>();
  group.forEach((g, atom) => {
    const list = members.get(g);
    if (list === undefined) members.set(g, [atom]);
    else list.push(atom);
  });
  const labels = new Map<number, Int32Array>();
  for (const [g, atoms] of members) {
    labels.set(
      g,
      Int32Array.from(atoms, () => atoms[0]),
    );
  }
  return Array.from({ length: frameCount }, () => labels);
}
