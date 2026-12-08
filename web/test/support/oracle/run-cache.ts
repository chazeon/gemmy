// The one cache of a run (phase-4 contract §5.1, R23 decision 3): what the caller holds between edits of one read, so an edit does
// no more work than its class asks. The candidates are kept with the identity they were searched under (the read generation,
// and a hash of everything the search and the machines read), and the machines' runs with the candidates and options they
// settled from. A stage reuses its entry when the one it would build matches: an edit of the candidate-class fields, the atoms'
// names or the periodic axes changes the identity and searches the resident frames again, a tuning edit (h, m) keeps the
// candidates when h is within their reach (canReuse) and settles the machines again, and an assembly edit changes neither, so
// the settled machine runs stay.

import { type SceneConfig } from "@/build/config/config";
import { type Periodic } from "@/build/engine/frame-facts";
import { type MachineOptions } from "@/build/engine/machines/hysteresis";
import { type FrameInput, type PairSearch } from "@/build/engine/run-candidates";
import { type RunFrame } from "@/build/engine/run-images";
import { type UnstyledRun } from "@/build/engine/style-run";
import { type Site } from "@/build/rules/sites";
import { type CandidateCache, candidateCacheOf, canReuse, referenceCandidatePolicy } from "./candidates";
import { type Machines, machinesFrom } from "./run-machines";

// The machines of a run with what they were settled from: the candidates (by identity) and the options.
interface MachineEntry {
  from: CandidateCache;
  options: MachineOptions;
  machines: Machines;
}

// What a run keeps between edits. The generation names the read: a new read takes a new cache.
export interface RunCache {
  readonly generation: number;
  candidates: CandidateCache | null;
  machines: MachineEntry | null;
  // The settled run before the join (style-run.ts): its records with their style facts, which a paint edit resolves again.
  unstyled: UnstyledRun | null;
}

export function createRunCache(generation: number): RunCache {
  return { generation, candidates: null, machines: null, unstyled: null };
}

// The candidates of every frame (run-candidates.ts), searched at the reach of h unless the cache holds them, then the
// machines of the bond, cluster and link rules under the options (h and m), unless the cache holds those.
export function settledMachines(
  config: SceneConfig,
  sites: Site[],
  periodic: Periodic,
  frames: readonly RunFrame[],
  search: PairSearch,
  options: MachineOptions,
  cache: RunCache,
): Machines {
  const policy = referenceCandidatePolicy(config, sites, periodic, options.hysteresis);
  const identity = { generation: cache.generation, classHash: policy.classHash };
  if (
    cache.candidates === null ||
    !canReuse(cache.candidates, identity, options.hysteresis, { start: 0, end: frames.length })
  ) {
    const inputs: FrameInput[] = frames.map((frame) => ({ fractional: frame.fractions, lattice: frame.lattice }));
    cache.candidates = candidateCacheOf({ generation: cache.generation, policy, frames: inputs, search });
  }
  const held = cache.machines;
  if (
    held !== null &&
    held.from === cache.candidates &&
    held.options.hysteresis === options.hysteresis &&
    held.options.debounce === options.debounce &&
    held.options.window === options.window
  ) {
    return held.machines;
  }
  const machines = machinesFrom(config, sites, cache.candidates.candidates, options);
  cache.machines = { from: cache.candidates, options, machines };
  return machines;
}
