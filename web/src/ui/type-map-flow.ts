// The LAMMPS type map flow of a structure tab: the card's form when the file's types have no element, its Apply (the map
// is cut to the unresolved types and the tab is loaded again with it) and Cancel, and the Undo of a saved map that was used
// (ui/load-note.ts words the note; Undo turns automatic matching off for that tab). It is written against the narrow tab shape and the host
// that reloads a tab, so the loader (ui/loader.ts) passes its tabs in and this module does not import it.
import { hasTypes, type Source } from "../scene/source";
import { chemfilesReaderFor, formatLabel as labelOfFormat, readerFor } from "../structure/readers";
import { type TypeMap, restrictMap } from "../structure/types";
import type { Attempt } from "./attempts";
import { askTypes, fail } from "./home";
import type { TypesNeeded } from "./types-needed";

export interface MapTab {
  source: Source;
  // Undo was used on this tab: its next load asks for the map rather than applying a saved one.
  autoMatchOff: boolean;
}

export interface MapHost<T extends MapTab> {
  // Loads the tab again, with its source as it now is.
  reload(tab: T): void;
}

// What the form shows with the prompt: the user's draft and why the map did not read.
export interface MapProblem {
  error: string;
  draft?: TypeMap;
}

// The card asks for a structure's types. The prompt belongs to `attempt`: once that attempt is no longer current (the
// selection or the load changed), Apply and Cancel do nothing.
export function askForTypes<T extends MapTab>(
  tab: T,
  needs: TypesNeeded,
  attempt: Attempt,
  host: MapHost<T>,
  problem?: MapProblem,
): void {
  const file = tab.source.kind === "structure" ? tab.source.file : undefined;
  askTypes({
    fileName: needs.fileName,
    size: file?.size,
    format: formatLabel(tab.source, needs.fileName),
    unresolved: needs.unresolved,
    suggested: needs.suggested,
    counts: needs.counts,
    framed: needs.framed,
    draft: problem?.draft,
    error: problem?.error,
    apply: (map) => {
      if (attempt.current()) applyTypes(tab, needs, map, host);
    },
    cancel: () => {
      if (attempt.current()) fail(`${needs.fileName} was not opened: its LAMMPS types have no element.`);
    },
  });
}

// The format the file row names: the one the user chose on the format card, else the one the file's name takes.
function formatLabel(source: Source, fileName: string): string | undefined {
  if (source.kind === "structure" && source.format !== undefined) return labelOfFormat(source.format);
  return (readerFor(fileName) ?? chemfilesReaderFor(fileName))?.label;
}

function applyTypes<T extends MapTab>(tab: T, needs: TypesNeeded, map: TypeMap, host: MapHost<T>): void {
  if (!hasTypes(tab.source)) return;
  tab.source = { ...tab.source, types: restrictMap(map, needs.unresolved) };
  host.reload(tab);
}

export function undoAppliedMap<T extends MapTab>(tab: T, host: MapHost<T>): void {
  if (!hasTypes(tab.source)) return;
  tab.autoMatchOff = true;
  tab.source = { ...tab.source, types: undefined };
  host.reload(tab);
}
