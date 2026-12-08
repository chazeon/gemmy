// The note a load shows once (app/shell/show-tab.ts): the warnings its compile raised, and, when a saved type map was used for the file,
// the map with its Undo action. With both, the map is one of the counted notes, so the warnings are not swallowed and Undo stays.

import { type AppliedMap } from "@/app/tab/read-input";
import { countedNotes, type NoteInput } from "@/view/page/message";

export function loadNote(
  applied: AppliedMap | undefined,
  warnings: readonly string[],
  undo: () => void,
): NoteInput | null {
  if (applied === undefined) return warnings.length === 0 ? null : countedNotes("Loaded", warnings);
  const action = { label: "Undo", run: undo };
  if (warnings.length === 0) {
    return {
      title: `Used the saved type map "${applied.preset}"`,
      detail: `For ${applied.fileName}.`,
      action,
    };
  }
  return {
    ...countedNotes("Loaded", [`Used the saved type map "${applied.preset}" for ${applied.fileName}.`, ...warnings]),
    action,
  };
}
