// The dock's View section: the scene's Show toggles and the outline width (view-nodes.ts), drawn in the dock's frame. It is the
// dock's first section, on every tab: these settings apply to any scene, a structure's or a plain one's.

import { outlineScale } from "@/view/page/outline-scale";
import { outlines, showAtoms, showAxes, showBonds, showDisplayBox, showShapes, showUnitCell } from "@/view/state";
import { DockSection } from "../inspector/dock-section";
import { useSignal } from "../use-signal";
import { StylePane } from "./pane";
import { viewNodes } from "./view-nodes";

export function ViewSection() {
  // The section reads the signals, so the pane shows a change made anywhere, the keyboard included.
  const atoms = useSignal(showAtoms);
  const bonds = useSignal(showBonds);
  const shapes = useSignal(showShapes);
  const shownOutlines = useSignal(outlines);
  const unitCell = useSignal(showUnitCell);
  const displayBox = useSignal(showDisplayBox);
  const axes = useSignal(showAxes);
  const scale = useSignal(outlineScale);
  return (
    <DockSection id="view" title="View">
      <StylePane
        nodes={viewNodes({ atoms, bonds, shapes, outlines: shownOutlines, unitCell, displayBox, axes, scale })}
      />
    </DockSection>
  );
}
