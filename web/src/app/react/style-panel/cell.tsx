// The Cell section: the periodic switches, the display box and Keep molecules whole, built as pane
// nodes (pane-model.ts, cellNodes) and drawn by Tweakpane in the dock's frame (app/react/inspector/dock-section.tsx).
import { DockSection } from "../inspector/dock-section";
import { cellNodes } from "./cell-nodes";
import { StylePane, useEdits } from "./pane";
import { type SectionProps } from "./props";

export function CellSection(props: SectionProps) {
  const apply = useEdits(props);
  return (
    <DockSection id="cell" title="Cell">
      <StylePane nodes={cellNodes(props.config, props.periodic, props.madeUp, props.whole, apply)} />
    </DockSection>
  );
}
