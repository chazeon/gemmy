// The View section as plain data: the page's own settings for the scene, not a structure's, so the section shows on every
// tab. The Outlines row is the outlines' toggle, with the outline width's number box beside it (the toggle and the width
// are separate commits); the axes are a checkbox. Two folders follow: Visible boxes (the unit cell and the display box) and
// Visible objects (atoms, bonds, shapes). Each folder's header sums up its ticks. The values are read from the signals by
// the section (view-section.tsx), so a change made anywhere shows here.

import { chooseOutlineScale, DEFAULT_SCALE, OUTLINE_RANGE } from "@/view/page/outline-scale";
import { outlines, showAtoms, showAxes, showBonds, showDisplayBox, showShapes, showUnitCell } from "@/view/state";
import { type PaneNode } from "./pane-model";
import { boxesSummary, objectsSummary, type ViewValues } from "./view-summaries";

export const VISIBLE_BOXES_TITLE = "Visible boxes";
export const VISIBLE_OBJECTS_TITLE = "Visible objects";

export function viewNodes(values: ViewValues): PaneNode[] {
  return [
    {
      kind: "number",
      label: "Outlines",
      value: values.scale,
      ...OUTLINE_RANGE,
      default: DEFAULT_SCALE,
      toggle: { value: values.outlines, commit: (on) => (outlines.value = on) },
      commit: chooseOutlineScale,
    },
    { kind: "checkbox", label: "Axes", value: values.axes, commit: (on) => (showAxes.value = on) },
    {
      kind: "folder",
      title: VISIBLE_BOXES_TITLE,
      summary: boxesSummary(values),
      expanded: false,
      children: [
        { kind: "checkbox", label: "Unit cell", value: values.unitCell, commit: (on) => (showUnitCell.value = on) },
        {
          kind: "checkbox",
          label: "Display box",
          value: values.displayBox,
          commit: (on) => (showDisplayBox.value = on),
        },
      ],
    },
    {
      kind: "folder",
      title: VISIBLE_OBJECTS_TITLE,
      summary: objectsSummary(values),
      expanded: false,
      children: [
        { kind: "checkbox", label: "Atoms", value: values.atoms, commit: (on) => (showAtoms.value = on) },
        { kind: "checkbox", label: "Bonds", value: values.bonds, commit: (on) => (showBonds.value = on) },
        { kind: "checkbox", label: "Shapes", value: values.shapes, commit: (on) => (showShapes.value = on) },
      ],
    },
  ];
}
