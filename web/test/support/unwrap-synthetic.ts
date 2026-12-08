// Test-only (R17): a synthetic trajectory of `elements`' atoms, given as each frame's wrapped fractional coordinates, unwrapped
// the two ways: frame after frame as the read does (`chain`), and in batches of `perBatch` frames, each from its own first
// frame as a parse worker's pass 1 does (`batches`: the first frame as read, then one step after another). `forest` is frame 1's, as plain arrays. Used by unwrap-forest.test.ts.
import { type Vec3 } from "../../src/core/model/ids";
import { unwrapStep } from "../../src/read/structure/normalize/unwrap";
import { type Structure } from "../../src/read/structure/structure";
import { forestOf } from "./trajectory-read";

export function unwrapSynthetic(
  elements: string[],
  lattice: [Vec3, Vec3, Vec3],
  pbc: [boolean, boolean, boolean],
  frames: number[][],
  perBatch: number,
) {
  const raws = frames.map((frame) => Float64Array.from(frame));
  const structure: Structure = {
    comment: "synthetic",
    lattice,
    pbc,
    madeUpCorner: null,
    origin: [0, 0, 0],
    atoms: elements.map((element, k) => ({
      element,
      fractional: [frames[0][3 * k], frames[0][3 * k + 1], frames[0][3 * k + 2]] as Vec3,
      styleKey: element,
    })),
    partial: [],
  };
  const forest = forestOf(structure);
  const chain = [raws[0].slice()];
  for (let k = 1; k < raws.length; k++) chain.push(unwrapStep(chain[k - 1], raws[k], pbc, forest));
  const batches: number[][][] = [];
  for (let at = 0; at < raws.length; at += perBatch) {
    const batch = raws.slice(at, at + perBatch);
    const unwrapped = [batch[0].slice()];
    for (let k = 1; k < batch.length; k++) unwrapped.push(unwrapStep(unwrapped[k - 1], batch[k], pbc, forest));
    batches.push(unwrapped.map((frame) => Array.from(frame)));
  }
  return {
    forest: {
      order: Array.from(forest.order),
      parent: Array.from(forest.parent),
      molecule: Array.from(forest.molecule),
      size: Array.from(forest.size),
    },
    chain: chain.map((frame) => Array.from(frame)),
    batches,
  };
}
