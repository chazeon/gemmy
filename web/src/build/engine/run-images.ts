import { type Vec3 } from "@/core/model/ids";
import { type FrameCell, fromAxes } from "./transform";
import { type PlacementContext } from "./types";
import { atomShiftTests, centerShiftTests, type ShiftTest, type Window } from "./window";

// One frame of the run: its lattice L_k (rows the cell vectors) and its fractions p(k), flat and atom-major (3·N).
export interface RunFrame {
  lattice: Float64Array;
  fractions: Float64Array;
}

// A unit on one frame: its key (an atom alone, or a fragment's lowest atom), its members and whether it is centered.
export interface UnitOnFrame {
  key: number;
  members: number[];
  centered: boolean;
}

// The atoms of each group, in ascending file order.
export function membersByGroup(group: Int32Array, groupCount: number): number[][] {
  const lists: number[][] = Array.from({ length: groupCount }, () => []);
  for (let atom = 0; atom < group.length; atom++) lists[group[atom]].push(atom);
  return lists;
}

// Which atoms are placed alone and which groups are placed by their centers (§3): a group is placed by its center when
// whole molecules are on, it is finite, and it has two or more atoms.
export function unitPlan(context: PlacementContext, wholeMolecules: boolean, byGroup: number[][]) {
  const alone: number[] = [];
  const centered: number[] = [];
  byGroup.forEach((members, g) => {
    if (wholeMolecules && !context.groups[g].infinite && members.length >= 2) centered.push(g);
    else alone.push(...members);
  });
  return { alone, centered };
}

// A unit's position and candidates on frame k, or null when it has none: a fragment needs a non-far member, an atom alone
// must not be far.
export function candidatesOf(
  unit: UnitOnFrame,
  frame: RunFrame,
  far: Uint8Array,
  context: PlacementContext,
  cell: FrameCell,
  test: { window: Window; eps: number; band: Vec3 },
): { position: Vec3; tests: ShiftTest[] } | null {
  const { window, eps, band } = test;
  if (!unit.centered) {
    const [atom] = unit.members;
    if (far[atom] === 1) return null;
    const position = fromAxes((axis) => frame.fractions[3 * atom + axis] + cell.translation[axis]);
    return { position, tests: atomShiftTests(position, window, eps, band) };
  }
  const live = unit.members.filter((atom) => far[atom] === 0);
  if (live.length === 0) return null;
  const position = fromAxes(
    (axis) =>
      live.reduce((sum, atom) => sum + frame.fractions[3 * atom + axis] + context.offset[3 * atom + axis], 0) /
        live.length +
      cell.translation[axis],
  );
  return { position, tests: centerShiftTests(position, window, eps, band) };
}
