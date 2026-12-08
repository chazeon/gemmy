import { checkRefs } from "@/build/compile/selection";
import { resolvedPeriodic } from "@/build/config/config";
import { wholeMoleculesOf } from "@/build/config/config-kind";
import { type Frame } from "@/core/model/frames";
import { batchSearchOf } from "./batch-candidates";
import { keepsCentered, referenceGroup } from "./centering";
import { placementContext } from "./context";
import { boundsOf, windowFor } from "./frame-facts";
import { type PlacementGroups, placementGroups } from "./groups";
import { type MachineOptions } from "./machines/hysteresis";
import {
  frameSourceOf,
  machineOptionsOf,
  membershipPairs,
  type PreparedFrame,
  type RunOptions,
  type StreamSource,
  sitesOf,
} from "./run";
import { type CandidatePolicy, candidatePolicyOf, type SkinSearch } from "./run-candidates";
import { type PreparedRun } from "./run-facts";
import { type RunMeasurement } from "./run-measurement";
import { FrameBuffer } from "./stream-frames";
import { StreamMachines } from "./stream-machines";
import { PartitionStream } from "./stream-partition";
import { type FragmentPartition } from "./types";

export interface FrameOneContext {
  prepared: PreparedRun;
  firstFar: Uint8Array;
  firstLattice: Float64Array;
  fragments: boolean;
}

export interface StreamSeed extends FrameOneContext {
  origin: number;
  skin: SkinSearch;
  machines: StreamMachines;
  machineOptions: MachineOptions;
  partition: PartitionStream;
  frames: FrameBuffer;
}

export function seedStream(
  source: StreamSource,
  firstFrame: Frame,
  options: RunOptions & {
    measurement?: RunMeasurement;
    startFrame?: Frame | PreparedFrame;
    frameOne?: FrameOneContext;
    standalone?: boolean;
    reusePlacement?: boolean;
  },
): StreamSeed {
  const normal = machineOptionsOf(source.config, options);
  const machineOptions = options.measurement?.fullHistory ? { ...normal, window: Infinity } : normal;
  const tuning = { ...machineOptions, measurement: options.measurement };
  if (options.frameOne !== undefined)
    return startWithContext(options.frameOne, options.startFrame ?? firstFrame, { source, ...tuning });
  const { config, structure } = source;
  const periodic = resolvedPeriodic(config.cell, structure.pbc);
  const refs = checkRefs(config, structure.pbc, structure.madeUpCorner !== null);
  const sites = sitesOf(structure, source.labels, config);
  const missing = [...refs.highlight, ...refs.displacements, ...(refs.select === null ? [] : [refs.select])].find(
    ({ index }) => index >= sites.length,
  );
  if (missing !== undefined)
    throw new Error(`atom ${missing.index} does not exist; the structure has ${sites.length} atoms`);
  const centered = keepsCentered("run", config, structure);
  // Saved placement leaves only frame-one reference wrapping to seed when centering is off.
  const reuse = options.reusePlacement && !centered;
  const start = reuse || options.startFrame?.index === 0 ? (options.startFrame ?? firstFrame) : firstFrame;
  const { first, candidates, ...seeded } = firstRow(source, start, { sites, periodic, tuning });
  const { frames, machines } = seeded;
  const placement = reuse
    ? { group: new Int32Array(), offset: new Int32Array(), groups: [], wholeMolecules: false }
    : placementGroups({ config, structure, periodic, neighbors: membershipPairs(first, candidates.pairs) });
  const frame = frames.at(0);
  const fragments =
    !reuse && (options.history || options.standalone === true) && (centered || wholeMoleculesOf(config, structure));
  const partition = new PartitionStream(placement, machineOptions, fragments);
  partition.advance(1, { frames, machines, finishing: false });
  const centeredPartition = centered ? referencePartition(placement, partition) : null;
  const context = placementContext({
    kind: "run",
    config,
    structure,
    periodic,
    placement,
    bounds: boundsOf(windowFor(config, periodic)),
    frames: [first.fractions],
    far: [frame.far],
    partition: centeredPartition,
    centeringWindow: options.history ? machineOptions.window : Infinity,
  });
  const seed: StreamSeed = {
    origin: reuse ? start.index : firstFrame.index,
    firstFar: frame.far,
    firstLattice: reuse ? firstFrame.cell.lattice : first.lattice,
    fragments,
    prepared: { config, structure, sites, periodic, context, frames: [], refs, vectors: source.vectors },
    ...seeded,
    machineOptions,
    partition,
  };
  return options.startFrame === undefined || options.startFrame.index === seed.origin
    ? seed
    : startWithContext(seed, options.startFrame, { source, ...machineOptions });
}

function referencePartition(placement: PlacementGroups, partition: PartitionStream): FragmentPartition | null {
  const reference = referenceGroup(placement);
  if (reference.group === null) return null;
  const version = partition.versionAt(0);
  return [new Map([[reference.group, Int32Array.from(reference.members, (atom) => version.atoms[atom])]])];
}

// Restart the geometric stages on the lead-in with file-head placement and references.
function startWithContext(
  frameOne: FrameOneContext,
  start: Frame | PreparedFrame,
  { source, ...tuning }: SeedTuning & { source: StreamSource },
): StreamSeed {
  const machineOptions = { ...tuning, beginsFile: start.index === 0 };
  const {
    first: _,
    candidates: __,
    ...seeded
  } = firstRow(source, start, { ...frameOne.prepared, tuning: machineOptions });
  const partition = new PartitionStream(frameOne.prepared.context, machineOptions, frameOne.fragments);
  if (start.index === 0) partition.advance(1, { ...seeded, finishing: false });
  return {
    ...frameOne,
    origin: start.index,
    ...seeded,
    machineOptions,
    partition,
  };
}

type SeedTuning = MachineOptions & { measurement?: RunMeasurement };
type FirstRow = Pick<PreparedRun, "sites" | "periodic"> & { tuning: SeedTuning };
function firstRow(source: StreamSource, start: Frame | PreparedFrame, { sites, periodic, tuning }: FirstRow) {
  const policy = candidatePolicyOf(source.config, sites, periodic, tuning.hysteresis);
  const skin = searchOf(policy, source.search);
  const searched = "candidates" in start;
  const first = searched ? start.source : frameSourceOf(start);
  const candidates = searched ? start.candidates : skin.next({ fractional: first.fractions, lattice: first.lattice });
  const machines = new StreamMachines(source.config, sites, tuning);
  machines.step(0, candidates, searched ? undefined : skin);
  const frames = new FrameBuffer();
  frames.push(first, candidates);
  return { first, candidates, skin, machines, frames };
}

export function searchOf(policy: CandidatePolicy, search: StreamSource["search"]): SkinSearch {
  return search.batch === undefined ? search.skin!(policy, search) : batchSearchOf(policy, search);
}

export function frameOneContext({ prepared, firstFar, firstLattice, fragments }: StreamSeed): FrameOneContext {
  return { prepared, firstFar, firstLattice, fragments };
}
