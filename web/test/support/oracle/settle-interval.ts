import { rulesOf } from "@/build/engine/assemble";
import { IntervalCore } from "@/build/engine/interval-step";
import { type RunOptions } from "@/build/engine/run";
import { bondReachOf } from "@/build/engine/run-facts";
import { type RunScene } from "@/build/engine/run-types";
import { RunWarnings } from "@/build/engine/run-warnings";
import { rowsOf } from "@/build/engine/sample";
import { type UnstyledRun } from "@/build/engine/style-run";
import { type Vec3 } from "@/core/model/ids";
import { unstyledOf } from "../interval-diagnostics";
import { joinRun, paintRun } from "../whole-run-style";
import { type RunSource, stagesOf } from "./compile-run";
import { settledChanges } from "./interval-stages";
import { createRunCache } from "./run-cache";
import { settleRun } from "./run-facts";
import { bondReaches } from "./run-reach";

export interface IntervalSettle {
  run: RunScene;
  edit(source: RunSource, options: RunOptions, editClass: string): RunScene;
}

// The settled run: the producer's step over every frame, on the settled stages' events (no search of its own: the stages' own
// searches are the cache's). An edit of the paint class resolves the look of the kept records again; any other class settles again
// over the same cache.
export function settleInterval(source: RunSource, options: RunOptions): IntervalSettle {
  const cache = createRunCache(0);
  let kept: UnstyledRun | null = null;
  const settle = (next: RunSource, nextOptions: RunOptions): RunScene => {
    const { prepared, machines, history } = stagesOf(next, nextOptions, cache);
    const settled = settleRun(prepared, machines, history);
    const bondWindow = nextOptions.history ? next.config.motion.window : undefined;
    const core = new IntervalCore(prepared, undefined, { bondWindow });
    const changesAt = settledChanges(settled, core.model.images);
    const warnings = new RunWarnings();
    const { frames, context } = prepared;
    frames.forEach((frame, k) => {
      const translation = [0, 1, 2].map((axis) => context.translation[3 * k + axis]) as Vec3;
      const messages = core.step({
        k,
        lattice: frame.lattice,
        fractions: frame.fractions,
        translation,
        changes: changesAt(k),
      });
      warnings.add(k, machines.far[k], messages);
    });
    const reach = nextOptions.history
      ? bondReaches({ config: next.config, bonds: machines.bonds, far: machines.far, frames }, history.hysteresis)
      : bondReachOf(next.config, 0);
    kept = unstyledOf(core, {
      count: frames.length,
      bondWindow,
      rules: rulesOf(next.config),
      bondReach: reach,
      made_up_box:
        prepared.structure.madeUpCorner === null
          ? null
          : { origin: prepared.structure.madeUpCorner, vectors: rowsOf(frames[0].lattice) },
      source_comment: prepared.structure.comment,
      window: settled.window,
      warnings: warnings.messages(),
      lattice: Float64Array.from(frames.flatMap(({ lattice }) => Array.from(lattice))),
      origin: Float64Array.from(frames.flatMap(({ origin }) => origin)),
      translation: context.translation,
    });
    return joinRun(kept);
  };
  const run = settle(source, options);
  return {
    run,
    edit(next, nextOptions, editClass) {
      if (editClass === "paint" && kept !== null) {
        kept = paintRun(kept, next.config);
        return joinRun(kept);
      }
      return settle(next, nextOptions);
    },
  };
}
