// The undo and redo keys (docs/ui.md "Undo and redo"): Ctrl or Cmd with Z undoes, with Shift too it redoes, and Ctrl with Y
// redoes. A key with Alt, a key a control has handled, and a key typed into a text field are not ours. The caller says whether
// the focus is in a text field (app/shell/keyboard.ts), so this rule reads only the event and needs no DOM.

export type HistoryStep = "undo" | "redo";

// The parts of a keyboard event the rule reads (a KeyboardEvent has them all).
export interface HistoryKey {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly defaultPrevented: boolean;
}

// The step the key asks for, or null when the key is not a history key here.
export function historyStepOf(event: HistoryKey, inTextField: boolean): HistoryStep | null {
  if (event.defaultPrevented || inTextField || event.altKey) return null;
  const key = event.key.toLowerCase();
  if (key === "z" && (event.ctrlKey || event.metaKey)) return event.shiftKey ? "redo" : "undo";
  if (key === "y" && event.ctrlKey && !event.metaKey && !event.shiftKey) return "redo";
  return null;
}
