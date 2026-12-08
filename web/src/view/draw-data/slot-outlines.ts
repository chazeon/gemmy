// The unit cell's outline and the display box's, at a committed sample (phase-4 contract R37.4, R49.4): the two boxes are lines on the
// CPU, twelve edges each, so they are written here from the sampler's cell and window, not placed by the shader. The display box
// follows the atoms with a visible sphere on an uncut open axis, so its extent is the extent of those atoms' fractions, found from the
// frames' own numbers (an atom's fraction, its shift and the translation) without the positions.
import { rowsOf, sampledBox, sampledCell } from "@/build/engine/sample";
import { type Vec3 } from "@/core/model/ids";
import { type DrawSource, writeBoxEdges } from "./slot-update";

const AXES = 3;

// The lowest and highest fraction on each axis of the atoms drawn as a sphere, at the sample, or no atoms when none is drawn.
function visibleExtent({ layout, frames, sample }: DrawSource, translation: Vec3): [Vec3, Vec3][] {
  const { k, alphaEff } = sample;
  const from = frames.at(k)!.positions;
  const to = alphaEff === 0 ? from : frames.at(k + 1)!.positions;
  const low: Vec3 = [Infinity, Infinity, Infinity];
  const high: Vec3 = [-Infinity, -Infinity, -Infinity];
  let any = false;
  for (const index of layout.atomSpheres) {
    if (!layout.shown[index]) continue;
    const slot = layout.slots[index];
    if (slot.kind !== "instance" || slot.form.kind !== "sphere") continue;
    const { atom, n } = layout.points[slot.form.center.point].image!;
    any = true;
    for (let axis = 0; axis < AXES; axis++) {
      const at = AXES * atom + axis;
      const start = from.fractions[at] + from.imageFlags[at];
      const end = to.fractions[at] + to.imageFlags[at];
      const fraction = start + (end - start) * alphaEff + n[axis] + translation[axis];
      if (fraction < low[axis]) low[axis] = fraction;
      if (fraction > high[axis]) high[axis] = fraction;
    }
  }
  return any ? [[low, high]] : [];
}

// Writes the layout's two outlines for the sample. Two points stand for the visible atoms: the box only reads their extremes.
export function writeOutlines(source: DrawSource): void {
  const { layout, sample, frames } = source;
  const cell = sampledCell(layout.run, sample, frames);
  writeBoxEdges({ origin: [0, 0, 0], vectors: rowsOf(cell.lattice) }, layout.cellOutline);
  const uncut = layout.run.window.kinds.some((kind) => kind === "uncut");
  const visible = uncut ? visibleExtent(source, cell.translation).flat() : [];
  writeBoxEdges(sampledBox(layout.run, cell.lattice, visible), layout.displayOutline);
}
