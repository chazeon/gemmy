// The View folders' header summaries as plain functions of the ticks (view-nodes.ts): pure, so the node tests run them
// (web/test/react/style-panel-model.test.ts).

export interface ViewValues {
  atoms: boolean;
  bonds: boolean;
  shapes: boolean;
  outlines: boolean;
  unitCell: boolean;
  displayBox: boolean;
  axes: boolean;
  scale: number;
}

// The Visible boxes header: "Unit cell · Display box" when both are on, the one that is on, or "None" when neither is.
export function boxesSummary(values: Pick<ViewValues, "unitCell" | "displayBox">): string {
  return joinShown([
    ["Unit cell", values.unitCell],
    ["Display box", values.displayBox],
  ]);
}

// The Visible objects header: the shown items joined by " · " in their order ("Atoms · Bonds · Shapes" when all are on),
// or "None" when none is.
export function objectsSummary(values: Pick<ViewValues, "atoms" | "bonds" | "shapes">): string {
  return joinShown([
    ["Atoms", values.atoms],
    ["Bonds", values.bonds],
    ["Shapes", values.shapes],
  ]);
}

// The labels that are on, joined by " · " in their order, or "None" when none is.
function joinShown(items: readonly (readonly [string, boolean])[]): string {
  const shown = items.filter(([, on]) => on).map(([label]) => label);
  return shown.length === 0 ? "None" : shown.join(" · ");
}
