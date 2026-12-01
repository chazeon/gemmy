// Draws the inspector's section nodes (pane-model.ts) with Tweakpane, the only module that imports it. One pane holds the
// nodes. A change of structure (a rule added or removed, a name changed) rebuilds the pane; a change of values only writes
// the new values into the bindings, so an open folder and a focused control stay as they are. Tweakpane reports a change
// with `last` false while a drag runs; only the change that ends (last true) is committed.
import * as EssentialsPlugin from "@tweakpane/plugin-essentials";
import { Pane, type TpPluginBundle } from "tweakpane";
import {
  type PaneNode,
  type ValueNode,
  flattenPane,
  isChangedFromDefault,
  isValueNode,
  structureKey,
} from "./pane-model";
import { fromHex, toHex } from "./color-hex";
import { showFolderHeader } from "./folder-header";
import { type FieldChecks, mountFieldChecks, showFieldChecks } from "./field-checks";
import { mountFieldReset, showFieldReset } from "./field-reset";
import { type FieldSizes, mountFieldSizes, readFieldSizes, showFieldSizes } from "./field-sizes";
import {
  type FieldToggle,
  mountFieldToggle,
  showFieldToggle,
  showPointDisabled,
  showPointTitles,
  showUnit,
} from "./field-toggle";
import { keepBarInPlace } from "./tab-anchor";
import { WriteGate, sameValue } from "./tweakpane-commit";
import { rangeHistogramBundle } from "./tweakpane-range-histogram";

// The part of Tweakpane's API this file uses. A pane and a folder both take controls.
interface Container {
  addBinding(target: object, key: string, params: Record<string, unknown>): Bound;
  addButton(params: { title: string }): { on(event: "click", handler: () => void): unknown };
  addFolder(params: { title: string; expanded: boolean }): Folder;
  addTab(params: { pages: { title: string }[] }): Tab;
  addBlade(params: Record<string, unknown>): {
    element: HTMLElement;
    on(event: "click", handler: (ev: { index: number[] }) => void): unknown;
  };
}
interface Bound {
  element: HTMLElement;
  on(event: "change", handler: (ev: { value: unknown; last: boolean }) => void): unknown;
}
interface Tab {
  element: HTMLElement;
  pages: (Container & { selected: boolean })[];
  on(event: "select", handler: (ev: { index: number }) => void): unknown;
}
interface Folder extends Container {
  title: string;
  expanded: boolean;
  element: HTMLElement;
  on(event: "fold", handler: (ev: { expanded: boolean }) => void): unknown;
}
// Tweakpane's typings reach a pane's methods through @tweakpane/core, which is not in web/node_modules, so the part of a
// pane this file uses is declared here.
interface PaneApi extends Container {
  refresh(): void;
  dispose(): void;
  registerPlugin(bundle: TpPluginBundle): void;
}

// One Tweakpane control, with the node it shows. The node is replaced on every sync, so a handler always calls the latest
// commit. `holder` is the object the binding reads and writes (its `value`).
interface Slot {
  node: PaneNode;
  holder?: { value: unknown };
  folder?: Folder;
  // A tabs node's blade: the tab on show follows the node's `selected` (the Atoms, Bonds and Shapes sections share one choice).
  tabs?: Tab;
  // A number's toggle (field-toggle.ts) and the row it sits in.
  toggle?: { toggle: FieldToggle; row: HTMLElement };
  // A checks row's checkboxes (field-checks.ts).
  checks?: FieldChecks;
  // A sizes row's two boxes (field-sizes.ts).
  sizes?: FieldSizes;
  // The reset button of a field that has a default (field-reset.ts).
  reset?: HTMLButtonElement;
  // The label cell of a color or number row, where "mixed" is written (showMixed).
  label?: HTMLElement;
  // The point row of a point3d node (its disabled boxes are written to it, field-toggle.ts).
  point?: HTMLElement;
}

// How long a folder flashes after a reveal (style.css, .dock-flash).
const FLASH_MS = 1000;
// The lines a note (a muted text row) has room for.
const NOTE_ROWS = 2;

// Whether each folder is open, by its title (a rule's name, which is its key). Kept here, not in the pane, so a rebuild (a
// rule added or removed) keeps the folders the user opened, and a section that is shut and opened again keeps them too.
const folds = new Map<string, boolean>();

export class PaneAdapter {
  private pane: PaneApi | null = null;
  private slots: Slot[] = [];
  private key = "";
  private readonly gate = new WriteGate();
  // A folder to reveal once the nodes that hold it are drawn (a saved rule's folder, which lands after the save's render).
  private pendingReveal: { key: string; focus: boolean } | null = null;

  constructor(private readonly host: HTMLElement) {}

  sync(nodes: readonly PaneNode[]): void {
    const key = structureKey(nodes);
    const pending = this.pendingReveal;
    this.pendingReveal = null;
    // The writes and the refresh are not user edits: Tweakpane reports the values they set as changes (tweakpane-commit.ts).
    this.gate.run(() => {
      if (this.pane === null || key !== this.key) this.rebuild(nodes, key);
      else this.writeValues(nodes);
      this.pane?.refresh();
    });
    if (pending !== null) this.showFolder(pending.key, pending.focus);
  }

  // Shows the folder with this key: it opens (the user's fold is kept by the key too), comes into view, and flashes for a
  // second (style.css, .dock-flash): a static tint when the reader asks for no motion.
  reveal(key: string, focus: boolean): void {
    if (!this.showFolder(key, focus)) this.pendingReveal = { key, focus };
  }

  // Opens, scrolls to and flashes the folder with this key, and focuses its title when `focus` (a saved draft's rule).
  // False when no folder has it (yet).
  private showFolder(key: string, focus: boolean): boolean {
    // The same title can be on two tabs: the one on show is the one to reveal.
    const named = this.slots.filter(
      (slot) => slot.node.kind === "folder" && (slot.node.foldKey === key || slot.node.title === key),
    );
    const slot = named.find((entry) => entry.folder?.element.offsetParent !== null) ?? named[0];
    const folder = slot?.folder;
    if (folder === undefined) return false;
    folds.set(slot.node.kind === "folder" ? (slot.node.foldKey ?? slot.node.title) : key, true);
    folder.expanded = true;
    const element = folder.element;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    element.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
    if (focus) element.querySelector<HTMLElement>(".tp-fldv_b")?.focus({ preventScroll: true });
    // A flash already running is restarted, so a second pick of the same object flashes again.
    element.classList.remove("dock-flash");
    void element.offsetWidth;
    element.classList.add("dock-flash");
    window.setTimeout(() => element.classList.remove("dock-flash"), FLASH_MS);
    return true;
  }

  dispose(): void {
    // Taking the pane down unselects its tabs, which Tweakpane reports as a change: it is not a commit.
    this.gate.run(() => this.pane?.dispose());
    this.pane = null;
    this.slots = [];
    this.key = "";
  }

  private rebuild(nodes: readonly PaneNode[], key: string): void {
    this.dispose();
    const pane = new Pane({ container: this.host }) as unknown as PaneApi;
    pane.registerPlugin(EssentialsPlugin);
    // Registered after the essentials, so Tweakpane asks it first: it takes only the intervals that carry a histogram.
    pane.registerPlugin(rangeHistogramBundle);
    this.pane = pane;
    this.key = key;
    this.slots = mountNodes(pane, nodes, this.gate);
    // A draft row that has just appeared is brought into view (its folder is drawn where the rule will land).
    const draft = this.slots.find((slot) => slot.node.kind === "folder" && slot.node.draft === true);
    draft?.folder?.element.scrollIntoView({ block: "nearest" });
  }

  private writeValues(nodes: readonly PaneNode[]): void {
    const flat = flattenPane(nodes);
    this.slots.forEach((slot, index) => {
      const node = flat[index];
      slot.node = node;
      if (slot.folder !== undefined && node.kind === "folder") showFolderHeader(slot.folder, node);
      if (slot.tabs !== undefined && node.kind === "tabs") slot.tabs.pages[node.selected].selected = true;
      if (slot.label !== undefined && (node.kind === "color" || node.kind === "number" || node.kind === "interval"))
        showMixed(slot.label, node.label, node.mixed === true);
      if (slot.holder !== undefined && isValueNode(node)) slot.holder.value = tweakValue(node);
      if (slot.checks !== undefined && node.kind === "checks") showFieldChecks(slot.checks, node.items);
      if (slot.sizes !== undefined && node.kind === "sizes") showFieldSizes(slot.sizes, node.value);
      if (slot.reset !== undefined && isValueNode(node)) showFieldReset(slot.reset, isChangedFromDefault(node));
      if (slot.point !== undefined && node.kind === "point3d" && node.disabled !== undefined)
        showPointDisabled(slot.point, node.disabled);
      if (slot.toggle !== undefined && node.kind === "number" && node.toggle !== undefined)
        showFieldToggle(slot.toggle.toggle, slot.toggle.row, node.toggle.value);
    });
  }
}

// The nodes of a container, in order. A run of buttons (the detect actions) is one row of the essentials' button grid, so
// the buttons sit side by side; each button keeps its own slot, so its node is still refreshed by writeValues.
function mountNodes(container: Container, nodes: readonly PaneNode[], gate: WriteGate): Slot[] {
  const slots: Slot[] = [];
  for (let start = 0; start < nodes.length; ) {
    const node = nodes[start];
    if (node.kind !== "button") {
      slots.push(...mountNode(container, node, gate));
      start++;
      continue;
    }
    let end = start;
    while (end < nodes.length && nodes[end].kind === "button") end++;
    const run: Slot[] = nodes.slice(start, end).map((button) => ({ node: button }));
    const grid = container.addBlade({
      view: "buttongrid",
      size: [run.length, 1],
      cells: (x: number) => ({ title: run[x].node.kind === "button" ? run[x].node.title : "" }),
    });
    grid.on("click", (ev) => {
      const target = run[ev.index[0]].node;
      if (target.kind === "button") target.commit();
    });
    slots.push(...run);
    start = end;
  }
  return slots;
}

function mountNode(container: Container, node: PaneNode, gate: WriteGate): Slot[] {
  const slot: Slot = { node };
  if (node.kind === "folder") {
    const foldKey = node.foldKey ?? node.title;
    const folder = container.addFolder({ title: node.title, expanded: folds.get(foldKey) ?? node.expanded });
    folder.on("fold", (ev) => folds.set(foldKey, ev.expanded));
    showFolderHeader(folder, node);
    slot.folder = folder;
    return [slot, ...mountNodes(slot.folder, node.children, gate)];
  }
  if (node.kind === "tabs") {
    const tab = container.addTab({ pages: node.pages.map((page) => ({ title: page.title })) });
    tab.pages[node.selected].selected = true;
    slot.tabs = tab;
    tab.on("select", (ev) => {
      if (slot.node.kind !== "tabs" || !gate.accepts()) return;
      const { commit } = slot.node;
      keepBarInPlace(tab.element, () => commit(ev.index));
    });
    return [slot, ...node.pages.flatMap((page, index) => mountNodes(tab.pages[index], page.children, gate))];
  }
  if (node.kind === "button") {
    container.addButton({ title: node.title }).on("click", () => {
      if (slot.node.kind === "button") slot.node.commit();
    });
    return [slot];
  }
  if (node.kind === "checks") {
    const blade = container.addBlade({ view: "separator" });
    slot.checks = mountFieldChecks(blade.element, node.label, node.items, (index, on) => {
      const current = slot.node;
      if (gate.accepts() && current.kind === "checks") current.items[index].commit(on);
    });
    showFieldChecks(slot.checks, node.items);
    return [slot];
  }
  if (node.kind === "sizes") {
    const blade = container.addBlade({ view: "separator" });
    const sizes = mountFieldSizes(blade.element, node.label, () => {
      const current = slot.node;
      if (!gate.accepts() || current.kind !== "sizes") return;
      const next = readFieldSizes(sizes, current.min);
      if (next === null) showFieldSizes(sizes, current.value);
      else if (!sameValue(next, current.value)) current.commit(next);
    });
    slot.sizes = sizes;
    showFieldSizes(sizes, node.value);
    if (node.default !== undefined) {
      // The reset dot sits in the row's gutter; its click commits the default, as the number's does.
      slot.reset = mountFieldReset(sizes.row, () => {
        const current = slot.node;
        if (current.kind === "sizes" && current.default !== undefined) current.commit(current.default);
      });
      showFieldReset(slot.reset, isChangedFromDefault(node)); // hidden at its default from the first draw
    }
    return [slot];
  }
  if (node.kind === "note") {
    // A muted line of text: Tweakpane's read-only text blade with no label, so it spans the row.
    const holder = { value: node.text };
    container
      .addBinding(holder, "value", { readonly: true, multiline: true, rows: NOTE_ROWS, label: "" })
      .element.classList.add("gemmy-note");
    return [slot];
  }
  slot.holder = { value: tweakValue(node) };
  const binding = container.addBinding(slot.holder, "value", bindingParams(node));
  binding.on("change", (ev) => {
    if (ev.last && gate.accepts() && isValueNode(slot.node)) commitValue(slot.node, ev.value);
  });
  // A live text field (the label filter) commits each keystroke; Tweakpane's change comes only when the edit ends.
  if (node.kind === "text" && node.live === true) {
    binding.element.querySelector("input")?.addEventListener("input", (event) => {
      const current = slot.node;
      if (current.kind === "text") current.commit((event.target as HTMLInputElement).value);
    });
  }
  if (node.kind === "point3d" && node.disabled !== undefined) {
    slot.point = binding.element;
    showPointDisabled(binding.element, node.disabled);
  }
  if (node.kind === "point3d" && node.titles !== undefined) showPointTitles(binding.element, node.titles);
  if (node.kind === "number" && node.unit !== undefined) showUnit(binding.element, node.unit);
  if (node.kind === "checkbox" && node.roomy === true) binding.element.classList.add("gemmy-roomy");
  if (node.kind === "number" && node.toggle !== undefined) {
    const row = binding.element;
    const toggle = mountFieldToggle(row, (on) => {
      const current = slot.node;
      if (gate.accepts() && current.kind === "number" && current.toggle !== undefined) current.toggle.commit(on);
    });
    slot.toggle = { toggle, row };
    showFieldToggle(toggle, row, node.toggle.value);
  }
  if (node.kind === "number" || node.kind === "color" || node.kind === "interval") {
    slot.label = binding.element.querySelector<HTMLElement>(".tp-lblv_l") ?? undefined;
    if (slot.label !== undefined) showMixed(slot.label, node.label, node.mixed === true);
  }
  if ((node.kind === "number" || node.kind === "color") && node.default !== undefined) {
    // The dot hangs in the row's gutter, so it is the row that takes it.
    slot.reset = mountFieldReset(binding.element, () => {
      const current = slot.node;
      if (current.kind === "number" && current.default !== undefined) current.commit(current.default);
      else if (current.kind === "color" && current.default !== undefined) current.commit(current.default);
    });
    showFieldReset(slot.reset, isChangedFromDefault(node)); // hidden at its default from the first draw
  }
  return [slot];
}

// A field of a group whose members do not all take its value reads "mixed" after its label (the label cell is written, so a
// change of the mark does not rebuild the pane).
function showMixed(cell: HTMLElement, label: string, mixed: boolean): void {
  cell.textContent = mixed ? `${label} (mixed)` : label;
  cell.title = mixed ? "Some labels set their own value" : "";
}

// What a binding holds: an interval is Tweakpane's {min, max} object, the other controls hold their value as it is.
function tweakValue(node: ValueNode): unknown {
  switch (node.kind) {
    case "interval":
      return { min: node.value[0], max: node.value[1] };
    case "point3d":
      return { x: node.value[0], y: node.value[1], z: node.value[2] };
    case "color":
      return toHex(node.value, node.alpha);
    default:
      return node.value;
  }
}

// The options of a binding. A color is hex text, with the alpha slider when the color takes transparency (the text then
// has eight digits); collapsed until opened. An absent min or max is left out.
function bindingParams(node: ValueNode): Record<string, unknown> {
  const { label } = node;
  switch (node.kind) {
    case "checkbox":
    case "text":
      return { label };
    case "readonly":
      return { label, readonly: true };
    case "color":
      return { label, color: { type: "int", alpha: node.alpha }, expanded: false };
    case "point3d": {
      const axis = {
        step: node.step,
        ...(node.min === undefined ? {} : { min: node.min }),
        ...(node.max === undefined ? {} : { max: node.max }),
      };
      return { label, x: axis, y: axis, z: axis };
    }
    // A number is a plain field: a range would make Tweakpane draw a slider beside it, so the range is applied when the
    // value is committed (commitValue) instead.
    case "number":
      return { label, step: node.step };
    case "interval":
      return { label, min: node.min, max: node.max, step: node.step, histogram: node.histogram };
    case "list":
      return { label, options: node.options };
    // A sizes row is not a binding: mountNode draws it from its own boxes (field-sizes.ts).
    case "sizes":
      return { label };
  }
}

// Hands one committed value to its node. Tweakpane's value has the shape of the control: a {min, max} object for an
// interval, a {r, g, b, a} object for a color, and the plain value otherwise.
function commitValue(node: ValueNode, raw: unknown): void {
  switch (node.kind) {
    // A read-only row never commits: its value is the readout's, written by the refresh.
    case "readonly":
      return;
    case "interval": {
      const { min, max } = raw as { min: number; max: number };
      commitIfChanged(node, [min, max]);
      return;
    }
    case "color": {
      // The text is compared as text, so a text that shows the color already is not an edit.
      const text = raw as string;
      const next = fromHex(text, node.value);
      if (next !== null && !sameValue(text, toHex(node.value, node.alpha))) node.commit(next);
      return;
    }
    case "point3d": {
      const { x, y, z } = raw as { x: number; y: number; z: number };
      commitIfChanged(node, [clampTo(node, x), clampTo(node, y), clampTo(node, z)]);
      return;
    }
    case "checkbox":
      commitIfChanged(node, raw as boolean);
      return;
    case "number":
      commitIfChanged(node, clampTo(node, raw as number));
      return;
    case "text":
    case "list":
      commitIfChanged(node, raw as string);
      return;
    // A sizes row commits from its own boxes (mountNode).
    case "sizes":
      return;
  }
}

// Commits a value only when it differs from the node's: a change that sets the same value is not an edit.
function commitIfChanged<T>(node: { value: T; commit(next: T): void }, next: T): void {
  if (!sameValue(next, node.value)) node.commit(next);
}

// A number held within the node's own bounds (an absent bound does not limit it).
function clampTo(node: { min?: number; max?: number }, value: number): number {
  return Math.min(node.max ?? Infinity, Math.max(node.min ?? -Infinity, value));
}
