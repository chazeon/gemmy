// The inspector's structure sections as plain data: each section is a list of nodes (folders, controls and buttons), each
// control with the value it shows and the commit that applies a change through the compile/config-edit-*.ts files. Nothing here imports
// a UI library: tweakpane-adapter.ts draws the nodes, and the node test reads them. A commit throws ConfigError for an edit
// the config refuses, and the apply it is given reports that to the section.
import type { Histogram } from "../../compile/pair-distances";
import type { Span } from "../../ui/style-panel-model";

// The color dot before a folder's name: one color, or two (`second`) that split it down the middle.
export interface Swatch {
  rgba: Rgba;
  dim: boolean;
  second?: Rgba;
}

// A color as a color picker holds it: channels from 0 to 1, alpha last.
export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface Choice<T extends string> {
  text: string;
  value: T;
}

// The nodes of a section. A value control shows `value` and calls `commit` with the new value; the adapter commits only when
// a change ends (a slider's drag is not a commit), so a commit runs one edit.
export type PaneNode =
  // A folder: its title, and a summary of its state that the adapter shows after the title while the folder is shut.
  | {
      kind: "folder";
      title: string;
      summary?: string;
      // What the open state is kept under, when the title is not enough (the same title on two tabs); the title otherwise.
      foldKey?: string;
      // Where a rule came from, for the rows that have an origin: a detected rule (automatic) or the user's own (manual).
      // The adapter draws it as an icon at the start of the summary.
      origin?: "automatic" | "manual";
      // The color dot before the name, and whether the item is hidden (the dot is then drawn faded).
      swatch?: Swatch;
      // The eye before the name: whether the item is shown, and the commit that shows or hides it (the folder does not fold).
      visible?: { value: boolean; commit(next: boolean): void };
      // An add row (New bond, New shape): drawn with a "+" and in the muted color, so it reads as an action.
      draft?: true;
      // A folder a filter leaves out: it stays in the pane (so the pane keeps its structure and a focused field its focus) and
      // is not drawn.
      hidden?: boolean;
      expanded: boolean;
      children: PaneNode[];
    }
  | { kind: "button"; title: string; commit(): void }
  // A muted line of text that is no control (the Cell section's made-up-box line): drawn as Tweakpane's read-only text blade.
  | { kind: "note"; text: string }
  // Tabs (Tweakpane's tab blade): each page holds nodes of its own. `selected` is the page shown when the pane is built; a
  // click on a tab commits its index, and the pane keeps showing the page the user chose.
  | { kind: "tabs"; pages: { title: string; children: PaneNode[] }[]; selected: number; commit(index: number): void }
  // A read-only labeled row (the Selection's readout): the value is shown, never edited.
  | { kind: "readonly"; label: string; value: string }
  // Three numbers on one row (the adapter draws Tweakpane's point control): the cell's a, b and c.
  | {
      kind: "point3d";
      label: string;
      value: [number, number, number];
      min?: number;
      max?: number;
      step: number;
      // Per number, whether it is disabled (dimmed, and its box takes no input): a point row's box on a non-periodic axis.
      disabled?: [boolean, boolean, boolean];
      // Per number, its tooltip (null for none): the display box's box on a non-periodic axis says that the box cuts.
      titles?: [string | null, string | null, string | null];
      commit(next: [number, number, number]): void;
    }
  // `roomy`: the row gives its label 40 px more (the value cell is narrower, a checkbox needing little), for a label that is
  // longer than the label column.
  | { kind: "checkbox"; label: string; value: boolean; roomy?: true; commit(next: boolean): void }
  // Tick boxes on one row, each with its label (the Periodic row's a, b, c). Each item has its own value and commit.
  | {
      kind: "checks";
      label: string;
      items: { label: string; value: boolean; commit(next: boolean): void }[];
    }
  // A color. `alpha` is whether the color takes transparency (the config's color fields do): its picker then has an alpha
  // slider and its hex has eight digits, whatever the color's alpha is now. Not a property of the value.
  // `default`, where the field has one, is the value a reset returns it to (a dot marks a value that differs from it).
  // `mixed` marks a field of a group whose members do not all take the group's value (an element's labels): the label reads "mixed".
  | {
      kind: "color";
      label: string;
      value: Rgba;
      alpha: boolean;
      default?: Rgba;
      mixed?: boolean;
      commit(next: Rgba): void;
    }
  // A number: a plain field, its bounds only limit the commit. With `toggle`, a checkbox leads the row: its own value and commit, and the number is
  // dimmed and disabled while it is off (the number keeps its value). A toggle and its number share one row.
  | {
      kind: "number";
      label: string;
      value: number;
      min?: number;
      max?: number;
      step: number;
      toggle?: { value: boolean; commit(next: boolean): void };
      // A word after the box (Ignore blips: "frames"), drawn by the page's style, not part of the value.
      unit?: string;
      default?: number;
      mixed?: boolean;
      commit(next: number): void;
    }
  // Two whole numbers on one row, the lower then the upper (a cluster's min_size and max_size): the boxes sit on a point
  // row's grid (field-sizes.ts). A null upper is no limit, and its box is empty. `default`, where the field has one, is what a
  // reset returns it to (a dot marks a value that differs from it).
  | {
      kind: "sizes";
      label: string;
      value: [number, number | null];
      min: number;
      step: number;
      default?: [number, number | null];
      commit(next: [number, number | null]): void;
    }
  // A window; with a histogram (the distances the window can take) the adapter draws it as a range slider over the bars.
  | {
      kind: "interval";
      label: string;
      value: Span;
      min: number;
      max: number;
      step: number;
      histogram?: Histogram;
      mixed?: boolean;
      commit(next: Span): void;
    }
  // A text field. `live` commits on every keystroke (a filter), not when the field's edit ends (Tweakpane's change).
  | { kind: "text"; label: string; value: string; live?: boolean; commit(next: string): void }
  | { kind: "list"; label: string; value: string; options: readonly Choice<string>[]; commit(next: string): void };

// The nodes that hold a value (everything but a folder and a button).
// The nodes that hold no value: every other node is a value node.
const NON_VALUE_KINDS = ["folder", "button", "note", "checks", "tabs"] as const;
export type ValueNode = Exclude<PaneNode, { kind: (typeof NON_VALUE_KINDS)[number] }>;

export function isValueNode(node: PaneNode): node is ValueNode {
  return !(NON_VALUE_KINDS as readonly string[]).includes(node.kind);
}

// Whether a number differs from its default. The tolerance is a thousandth of the field's step, so a value a step away
// always counts as changed and float noise never does.
const DEFAULT_TOLERANCE = 1e-3;
const COLOR_TOLERANCE = 1e-6;

export function isChangedFromDefault(node: ValueNode): boolean {
  if (node.kind === "number" && node.default !== undefined)
    return Math.abs(node.value - node.default) > node.step * DEFAULT_TOLERANCE;
  if (node.kind === "color" && node.default !== undefined) {
    const { value, default: fallback } = node;
    return (["r", "g", "b", "a"] as const).some(
      (channel) => Math.abs(value[channel] - fallback[channel]) > COLOR_TOLERANCE,
    );
  }
  if (node.kind === "sizes" && node.default !== undefined) {
    const [low, high] = node.value;
    const [defaultLow, defaultHigh] = node.default;
    return low !== defaultLow || high !== defaultHigh;
  }
  return false;
}

// The nodes in the order a tree walk meets them (a folder, then its children): the adapter keeps one binding per node.
export function flattenPane(nodes: readonly PaneNode[]): PaneNode[] {
  return nodes.flatMap((node) => {
    if (node.kind === "folder") return [node, ...flattenPane(node.children)];
    if (node.kind === "tabs") return [node, ...flattenPane(node.pages.flatMap((page) => page.children))];
    return [node];
  });
}

// The shape of a description without its values and commits: when two descriptions have the same key, the adapter writes
// the new values into the controls it has, and keeps the folders and the focus as they are. A folder's title is part of
// the shape, because the adapter writes values only: a title that changed (the Selection's atom, a polyhedron's ligands)
// needs a rebuild.
export function structureKey(nodes: readonly PaneNode[]): string {
  return JSON.stringify(nodes.map(shapeOf));
}

function shapeOf(node: PaneNode): unknown {
  switch (node.kind) {
    case "folder":
      return { kind: node.kind, title: node.title, expanded: node.expanded, children: node.children.map(shapeOf) };
    case "button":
      return { kind: node.kind, title: node.title };
    case "note":
      return { kind: node.kind, text: node.text };
    case "tabs":
      return {
        kind: node.kind,
        pages: node.pages.map((page) => ({ title: page.title, children: page.children.map(shapeOf) })),
      };
    case "readonly":
      return { kind: node.kind, label: node.label };
    case "checks":
      return { kind: node.kind, label: node.label, items: node.items.map((item) => item.label) };
    case "point3d":
      return {
        kind: node.kind,
        label: node.label,
        min: node.min,
        max: node.max,
        step: node.step,
        disabled: node.disabled,
        titles: node.titles,
      };
    case "number":
      return {
        kind: node.kind,
        label: node.label,
        min: node.min,
        max: node.max,
        step: node.step,
        toggle: node.toggle !== undefined,
        unit: node.unit,
        hasDefault: node.default !== undefined,
      };
    case "color":
      return { kind: node.kind, label: node.label, hasDefault: node.default !== undefined };
    case "sizes":
      return {
        kind: node.kind,
        label: node.label,
        min: node.min,
        step: node.step,
        hasDefault: node.default !== undefined,
      };
    case "interval":
      return {
        kind: node.kind,
        label: node.label,
        min: node.min,
        max: node.max,
        step: node.step,
        histogram: node.histogram,
      };
    case "list":
      return { kind: node.kind, label: node.label, options: node.options };
    default:
      return { kind: node.kind, label: node.label };
  }
}
