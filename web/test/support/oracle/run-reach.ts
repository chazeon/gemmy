import { type SceneConfig } from "@/build/config/config";
import { bondReachOf } from "@/build/engine/run-facts";
import { type RunFrame } from "@/build/engine/run-images";
import { type Shift } from "@/build/rules/lattice";
import { cartesianInto } from "@/core/geom/lattice";
import { type Vec3 } from "@/core/model/ids";
import { type PairKey } from "../machines/distances";
import { type PairRuns } from "../machines/rules";

// What the reach reads of a run: the config's bond rules, the settled bond machines with the far masks, and the frames.
export interface ReachStages {
  config: SceneConfig;
  bonds: readonly PairRuns[];
  far: readonly Uint8Array[];
  frames: readonly RunFrame[];
}

// The canonical pair "i|j|S0,S1,S2" of a machine (machines/distances.ts).
function parsedPair(key: PairKey): { i: number; j: number; shift: Shift } {
  const [i, j, shift] = key.split("|");
  const [s0, s1, s2] = shift.split(",").map(Number);
  return { i: Number(i), j: Number(j), shift: [s0, s1, s2] };
}

// The distance of a pair's atoms on a frame (Float64, from the frame's fractions), as the run's graph draws it.
function lengthOn(frame: RunFrame, pair: { i: number; j: number; shift: Shift }): number {
  const { i, j, shift } = pair;
  const fraction = [0, 1, 2].map(
    (axis) => frame.fractions[3 * j + axis] + shift[axis] - frame.fractions[3 * i + axis],
  ) as Vec3;
  const out = new Float64Array(3);
  cartesianInto(fraction, 0, frame.lattice, out, 0);
  return Math.hypot(out[0], out[1], out[2]);
}

// Each bond rule's reach, in rules.bonds order. A bond with a far end is not drawn, so it does not count.
export function bondReaches(stages: ReachStages, hysteresis: number): number[] {
  const reaches = bondReachOf(stages.config, hysteresis);
  for (const { pair, rule, runs } of stages.bonds) {
    const ends = parsedPair(pair);
    for (const { start, end } of runs) {
      for (let k = start; k < end; k++) {
        if (stages.far[k][ends.i] === 1 || stages.far[k][ends.j] === 1) continue;
        reaches[rule] = Math.max(reaches[rule], lengthOn(stages.frames[k], ends));
      }
    }
  }
  return reaches;
}
