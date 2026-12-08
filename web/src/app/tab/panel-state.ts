// The style panel's state, one PanelState per tab: its folds, its unsent drafts (the Add rows of Bonds and Shapes) and its
// Atoms filter. The shown tab's state is `activePanel`, which the panel reads and writes; app/shell/show-tab.ts sets it when a tab
// comes on the stage (showPanel) and drops a closed tab's state (dropPanel). docs/ui.md "Panel state belongs to its
// tab" has the rule.
import { signal } from "@preact/signals-core";
import { type PanelState } from "@/core/model/session";

// A tab's key: the tab's own object, held weakly so a tab that is gone takes its state with it.
export type TabKey = object;

// The fields a draft or the filter holds, written by setPanelField.
export type PanelField = "bondDraft" | "shapeDraft" | "filter";

const states = new WeakMap<TabKey, PanelState>();
// The tab whose state is active (null when no tab is shown).
let shownKey: TabKey | null = null;

function freshPanel(): PanelState {
  return { folds: new Map<string, boolean>(), bondDraft: null, shapeDraft: null, filter: "" };
}

// The state no tab shows: the panel reads it when no tab is on the stage.
const noTab: PanelState = freshPanel();

// The state of the shown tab. Each write replaces this object (a new snapshot for the hooks that read it), but the
// folds Map is the same object in every snapshot of one tab.
export const activePanel = signal<PanelState>(noTab);

// The state of a tab, made on its first use.
export function panelStateFor(tabKey: TabKey): PanelState {
  let state = states.get(tabKey);
  if (state === undefined) {
    state = freshPanel();
    states.set(tabKey, state);
  }
  return state;
}

// Makes a tab's state the active one: the panel shows its folds, drafts and filter from now on.
export function showPanel(tabKey: TabKey | null): void {
  shownKey = tabKey;
  activePanel.value = tabKey === null ? noTab : panelStateFor(tabKey);
}

// A tab is closed: its state is gone. Closing the shown tab leaves no tab shown.
export function dropPanel(tabKey: TabKey): void {
  states.delete(tabKey);
  if (shownKey === tabKey) showPanel(null);
}

// Writes one draft or the filter of the active state.
export function setPanelField<K extends PanelField>(field: K, value: PanelState[K]): void {
  const next: PanelState = { ...activePanel.value, [field]: value };
  activePanel.value = next;
  if (shownKey !== null) states.set(shownKey, next);
}

// The key of a folder's open state: its fold key when it has one, else its title. The keys are today's; the switch to
// session rule ids is this one function.
export function foldKeyOf(folder: { title: string; foldKey?: string }): string {
  return folder.foldKey ?? folder.title;
}
