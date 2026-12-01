// The runs of the atoms whose own image is inside the display box, over a trajectory (docs/plans/motion.md §10.7j, with
// motion-wander.ts, which finds the images that wander in). Pure: nothing is changed.
import { COORDS } from "../geom/axes";
import type { Vec3 } from "../types";
import type { FrameArrays } from "../trajectory/coordinator";
import type { SceneConfig } from "./config";
import { debounceRuns, type Interval } from "./connectivity";
import { insideBoxWithin, resolveBox } from "./lattice";
import type { MoleculeScan } from "./motion-molecules";
import type { Steps } from "./slice";

// A box atom to read: its atom in the trajectory, the fraction it is tested by on frame 0 in the trajectory's cell (its own, or
// its molecule's center), and its molecule's index (-1 for none).
export interface BoxAtom {
  atom: number;
  start: Vec3;
  group: number;
}

// The runs of each atom's own image (no whole-cell shift) while it is inside the display box, debounced as the wander images
// are, one list per atom of `atoms` in order: a box atom that is not held by its bonds is alive on these
// (motion-topology.ts). The frames move an atom by its displacement since frame 0. Like the wander scan, the frames are the
// outer loop: each frame's array is read in order, once, and every atom is read on it; a run is closed when its atom goes out.
export function* insideBoxRunsSteps(
  atoms: readonly BoxAtom[],
  frames: readonly FrameArrays[],
  config: SceneConfig,
  scan: MoleculeScan,
): Steps<Interval[][]> {
  const box = resolveBox(config.cell.box);
  const eps = config.cell.eps;
  const [x, y, z] = box;
  const offsets = Int32Array.from(atoms, ({ atom }) => atom * COORDS);
  const starts = Float64Array.from(atoms.flatMap(({ start }) => start));
  const groups = Int32Array.from(atoms, ({ group }) => group);
  const zero = frames[0].fractional;
  const means = scan.scratch();
  // The frame each atom's open run began on, or NO_RUN while the atom is outside.
  const began = new Int32Array(atoms.length).fill(NO_RUN);
  const runs: Interval[][] = atoms.map(() => []);
  for (let k = 0; k < frames.length; k++) {
    const current = frames[k].fractional;
    scan.displacementsInto(current, zero, means);
    for (let p = 0; p < offsets.length; p++) {
      const at = offsets[p];
      const s = p * COORDS;
      const g = 3 * groups[p];
      const fx = starts[s] + (groups[p] < 0 ? current[at] - zero[at] : means[g]);
      const fy = starts[s + 1] + (groups[p] < 0 ? current[at + 1] - zero[at + 1] : means[g + 1]);
      const fz = starts[s + 2] + (groups[p] < 0 ? current[at + 2] - zero[at + 2] : means[g + 2]);
      const inside = insideBoxWithin(fx, x, eps) && insideBoxWithin(fy, y, eps) && insideBoxWithin(fz, z, eps);
      if (inside && began[p] === NO_RUN) began[p] = k;
      else if (!inside && began[p] !== NO_RUN) {
        runs[p].push({ start: began[p], end: k });
        began[p] = NO_RUN;
      }
    }
    yield;
  }
  return runs.map((list, p) => {
    if (began[p] !== NO_RUN) list.push({ start: began[p], end: frames.length });
    return debounceRuns(list, config.motion.debounce, frames.length);
  });
}

const NO_RUN = -1;
