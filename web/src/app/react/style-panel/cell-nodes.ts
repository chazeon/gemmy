// The Cell section as plain data (docs/ui.md, "Style panel: the window model"): the periodic axes, the made-up-box line, the
// Display box folder (From, To and Reset box) and Whole molecules (cells.whole_molecules, "Keep molecules whole").

import { type Apply, boxOf } from "@/app/react/style-panel/style-panel-model";
import { type SceneConfig } from "@/build/config/config";
import { setBox, setBoxEnds, setPeriodic, setWholeMolecules } from "@/build/config/config-edit-cell";
import { type PaneNode } from "./pane-model";

const CELL_AXES = ["a", "b", "c"] as const;
const BOX_STEP = 0.05;
const MADE_UP_NOTE = "No cell in the file: the box is made up around the atoms.";

// The two corners of the display box: From is its lower end on each axis, To its upper end.
type BoxEnd = "from" | "to";
type Triple = [number, number, number];
type Flags = [boolean, boolean, boolean];

// `periodic` is the flags the cell has (resolvedPeriodic): the config's, or the file's pbc when the config leaves them out.
// `madeUp` is whether the structure's cell was made up around its atoms. `whole` is whether molecules are kept whole now: the
// config's choice, or the structure kind's when it leaves the choice out (wholeMoleculesOf).
export function cellNodes(
  config: SceneConfig,
  periodic: Flags,
  madeUp: boolean,
  whole: boolean,
  apply: Apply,
): PaneNode[] {
  return [
    periodicNode(config, periodic, apply),
    ...(madeUp ? [{ kind: "note", text: MADE_UP_NOTE } as const] : []),
    {
      kind: "folder",
      title: "Display box",
      expanded: true,
      children: [
        boxCornerNode(config, periodic, "from", apply),
        boxCornerNode(config, periodic, "to", apply),
        resetNode(config, apply),
      ],
    },
    {
      kind: "checkbox",
      label: "Whole molecules",
      roomy: true,
      value: whole,
      commit: (next) => apply(() => setWholeMolecules(config, next)),
    },
  ];
}

// One row with an a, b, c tick box per axis; each axis keeps its own commit.
function periodicNode(config: SceneConfig, periodic: Flags, apply: Apply): PaneNode {
  return {
    kind: "checks",
    label: "Periodic",
    items: CELL_AXES.map((axis, index) => ({
      label: CELL_AXES[index],
      value: periodic[index],
      commit: (flag: boolean) => apply(() => setPeriodic(config, axis, flag, periodic)),
    })),
  };
}

// One corner of the display box, in fractions of the cell. On an axis that is not periodic the box cuts, and its number says so.
function boxCornerNode(config: SceneConfig, periodic: Flags, which: BoxEnd, apply: Apply): PaneNode {
  const other: BoxEnd = which === "from" ? "to" : "from";
  const corner = (next: Triple) =>
    which === "from" ? { from: next, to: boxEnds(config, other) } : { from: boxEnds(config, other), to: next };
  return {
    kind: "point3d",
    label: which === "from" ? "From" : "To",
    value: boxEnds(config, which),
    step: BOX_STEP,
    titles: periodic.map((flag, index) =>
      flag ? null : `${CELL_AXES[index]} is not periodic: the display box cuts`,
    ) as [string | null, string | null, string | null],
    commit: (next) => apply(() => setBoxEnds(config, corner(next))),
  };
}

function resetNode(config: SceneConfig, apply: Apply): PaneNode {
  return {
    kind: "button",
    title: "Reset box",
    commit: () => {
      if (isBoxed(config)) apply(() => CELL_AXES.reduce((edit, axis) => setBox(edit, axis, null), config));
    },
  };
}

// The display box's corner on each axis, in a, b, c order.
function boxEnds(config: SceneConfig, which: BoxEnd): Triple {
  const end = which === "from" ? 0 : 1;
  return CELL_AXES.map((axis) => boxOf(config, axis)[end]) as Triple;
}

function isBoxed(config: SceneConfig): boolean {
  return CELL_AXES.some((axis) => config.cell.box[axis] !== undefined);
}
