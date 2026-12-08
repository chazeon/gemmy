// Part of the config edits: the shared machinery is in config-edit-draft.ts, read it first.
//
// Cell: the window (the display box) and the periodic flags. The axes a, b and c of the cell are the config's fractional
// axes along the unit cell's vectors. In a box and in the periodic flags they are given in
// that tuple order.

import { type Range, type Vec3 } from "@/core/model/ids";
import { type Axis, type SceneConfig } from "./config";
import { type DraftRow, editDraft } from "./config-edit-draft";

// Where each axis sits in the periodic flags, and in a corner of the box.
const AXIS_POSITION: Readonly<Record<Axis, number>> = { a: 0, b: 1, c: 2 };

// The display box of one axis (a, b and c), as fractions of the unit cell; null gives the axis back
// the whole cell.
export function setBox(config: SceneConfig, axis: Axis, range: Range | null): SceneConfig {
  return editDraft(config, (draft) => ({
    ...draft,
    cells: { ...draft.cells, box: boxWithAxis(draft.cells.box, axis, range) },
  }));
}

// The whole display box in one edit: `from` and `to` are its low and high corners, as fractions of the unit cell (a, b, c in
// that order). An axis that spans the whole cell (0 to 1) is left out, as setBox(null) leaves it out.
export function setBoxEnds(config: SceneConfig, ends: { from: Vec3; to: Vec3 }): SceneConfig {
  return editDraft(config, (draft) => ({ ...draft, cells: { ...draft.cells, box: boxOf(ends) } }));
}

// The periodic flag of one axis (a, b and c); the flags are stored as [a, b, c]. `current` is the flags
// the cell has now (resolvedPeriodic: the config's, or the file's pbc when the config leaves them out), so the edit writes all
// three and the config no longer leaves them to the file.
export function setPeriodic(
  config: SceneConfig,
  axis: Axis,
  periodic: boolean,
  current: readonly boolean[],
): SceneConfig {
  const position = AXIS_POSITION[axis];
  return editDraft(config, (draft) => ({
    ...draft,
    cells: { ...draft.cells, periodic: current.map((flag, index) => (index === position ? periodic : flag)) },
  }));
}

// Keep molecules whole (cells.whole_molecules): place each molecule by its center instead of each atom on its own.
export function setWholeMolecules(config: SceneConfig, whole: boolean): SceneConfig {
  return editDraft(config, (draft) => ({ ...draft, cells: { ...draft.cells, whole_molecules: whole } }));
}

// The box with one axis set to `range`, or with the axis removed (the whole cell) when range is null.
function boxWithAxis(box: DraftRow, axis: Axis, range: Range | null): DraftRow {
  const others = Object.fromEntries(Object.entries(box).filter(([name]) => name !== axis));
  return range === null ? others : { ...others, [axis]: [...range] };
}

// The box of two corners: each axis with its low and high, except the axes that span the whole cell.
function boxOf(ends: { from: Vec3; to: Vec3 }): DraftRow {
  const box: DraftRow = {};
  for (const axis of ["a", "b", "c"] as const) {
    const position = AXIS_POSITION[axis];
    const low = ends.from[position];
    const high = ends.to[position];
    if (low !== 0 || high !== 1) box[axis] = [low, high];
  }
  return box;
}
