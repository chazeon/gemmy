// The run graph (phase-4 contract §5, the order and flush): one ordered pass over a whole run. Read → per-frame candidates and
// far masks → the rules' machines → frame-1 placement groups → fragments → the placement context with the partition and t(k)
// → image runs → epochs and hull occurrences → per-frame assembly (run-facts.ts) → the merge into segments (run-assemble.ts).
// Each stage reads only the settled outputs of the stages before it. Without history (`history: false`) the run uses h = 0,
// m = 0, no fragments and a hull per frame; compileFrame is frame k of that run alone, which the run must equal (§7).

import { checkRefs } from "@/build/compile/selection";
import { resolvedPeriodic } from "@/build/config/config";
import { placementContext } from "@/build/engine/context";
import { boundsOf, windowFor } from "@/build/engine/frame-facts";
import { placementGroups } from "@/build/engine/groups";
import {
  frameSourceOf,
  machineOptionsOf,
  membershipPairs,
  NO_HISTORY,
  type RunOptions,
  type StreamSource,
  sitesOf,
} from "@/build/engine/run";
import { bondReachOf, type PreparedRun } from "@/build/engine/run-facts";
import { type RunFrames, type RunScene } from "@/build/engine/run-types";
import { RunWarnings } from "@/build/engine/run-warnings";
import { structureKindOf } from "@/build/schemes/structure-kind";
import { type Scene } from "@/core/model/scene";
import { joinRun, paintRun } from "../whole-run-style";
import { mergeFrames } from "./run-assemble";
import { createRunCache, type RunCache, settledMachines } from "./run-cache";
import { frameDocument, frameDraft, type HistorySettings, settleRun, unsplitPartition } from "./run-facts";
import { fragmentPartition } from "./run-fragments";
import { type Machines, machinesFrom } from "./run-machines";
import { bondReaches } from "./run-reach";

export interface RunSource extends StreamSource {
  frames: RunFrames;
}

// The run's stages before the image runs and epochs: the prepared run, its machines and the history settings.
export interface Stages {
  prepared: PreparedRun;
  machines: Machines;
  history: HistorySettings;
}

// The stages before the image runs and epochs (§5 order): the refs checked (before any search), candidates and machines,
// frame-1 groups, fragments, the placement context with the partition and t(k).
export function stagesOf(source: RunSource, options: RunOptions, cache: RunCache): Stages {
  const { config, structure } = source;
  const periodic = resolvedPeriodic(config.cell, structure.pbc);
  const refs = checkRefs(config, structure.pbc, structure.madeUpCorner !== null);
  const frames = source.frames.map(frameSourceOf);
  const sites = sitesOf(structure, source.labels, config);
  const machineOptions = machineOptionsOf(config, options);
  const machines = settledMachines(config, sites, periodic, frames, source.search, machineOptions, cache);
  const placement = placementGroups({
    structure,
    config,
    periodic,
    neighbors: membershipPairs(frames[0], machines.candidates[0].pairs),
  });
  const partition = options.history
    ? fragmentPartition({
        placement,
        bonds: machines.bonds,
        far: machines.far,
        frameCount: frames.length,
        debounce: machineOptions.debounce,
        window: machineOptions.window,
      })
    : unsplitPartition(placement.group, frames.length);
  const context = placementContext({
    kind: "run",
    config,
    structure,
    periodic,
    placement,
    bounds: boundsOf(windowFor(config, periodic)),
    frames: frames.map((frame) => frame.fractions),
    far: machines.far,
    partition,
    centeringWindow: options.history ? machineOptions.window : Infinity,
  });
  return {
    prepared: { config, structure, sites, periodic, context, frames, vectors: source.vectors, refs },
    machines,
    history: { ...machineOptions, partition, withHistory: options.history },
  };
}

// The run scene (§5.2): the stages, then one document per frame, merged by instance key. The warnings the frames raise are
// collected once each. The cache is the caller's, held between the edits of one read (run-cache.ts): a stage whose inputs the
// edit left alone is not run again. `edit` is the class the page gave the edit (R27.4: the engine sits below the session): a
// paint edit runs only the styling pass over the unstyled run the cache holds (style-run.ts), with no search, machine, topology
// or assembly work, and gives the run under the new look; any other class runs the stages, each reusing what the cache holds
// under the identity it would build.
export type OracleEdit = "none" | "paint" | "assembly" | "tuning" | "candidate";

export function compileRun(
  source: RunSource,
  options: RunOptions,
  cache: RunCache = createRunCache(0),
  edit: OracleEdit = "candidate",
): RunScene {
  if (edit === "paint" && cache.unstyled !== null) {
    cache.unstyled = paintRun(cache.unstyled, source.config);
    return joinRun(cache.unstyled);
  }
  const { prepared, machines, history } = stagesOf(source, options, cache);
  const settled = settleRun(prepared, machines, history);
  const warnings = new RunWarnings();
  const drafts = prepared.frames.map((_, k) => {
    const messages: string[] = [];
    const draft = frameDraft(k, settled, messages);
    warnings.add(k, machines.far[k], messages);
    return draft;
  });
  const [first] = drafts;
  cache.unstyled = mergeFrames(drafts, source.frames, {
    rules: first.doc.rules,
    bondGeometry: options.history ? { window: source.config.motion.window, frames: prepared.frames } : undefined,
    bondReach: options.history
      ? bondReaches(
          { config: source.config, bonds: machines.bonds, far: machines.far, frames: prepared.frames },
          history.hysteresis,
        )
      : bondReachOf(source.config, 0),
    made_up_box: first.doc.made_up_box,
    source_comment: first.doc.source_comment,
    window: settled.window,
    translation: prepared.context.translation,
    warnings: warnings.messages(),
    kind: structureKindOf(source.structure),
  });
  return joinRun(cache.unstyled);
}

// Frame k without history (§7, R11.6): the run's placement context (frame-1 membership, offsets, reference and t(k) from every
// frame) with frame k's facts alone, h = 0, m = 0, a hull per frame and no fragments.
export function compileFrame(k: number, source: RunSource): Scene {
  const { prepared, machines } = stagesOf(source, { hysteresis: 0, debounce: 0, history: false }, createRunCache(0));
  const { context } = prepared;
  const one: PreparedRun = {
    ...prepared,
    frames: [prepared.frames[k]],
    context: { ...context, frameCount: 1, translation: context.translation.slice(3 * k, 3 * k + 3) },
  };
  const frameMachines = machinesFrom(prepared.config, prepared.sites, [machines.candidates[k]], NO_HISTORY);
  const settled = settleRun(one, frameMachines, {
    hysteresis: 0,
    debounce: 0,
    partition: unsplitPartition(context.group, 1),
    withHistory: false,
  });
  return frameDocument(0, settled, []);
}
