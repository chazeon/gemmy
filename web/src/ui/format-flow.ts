// The format card's flow for a structure whose name takes no format: the card asks (askFormat, ui/home.ts), its Open sets the
// tab's format and loads the tab again (the same host the type map uses), and Cancel says the file was not opened. Once the
// attempt is no longer current, Open and Cancel do nothing.
import { hasTypes } from "../scene/source";
import type { Attempt } from "./attempts";
import { askFormat, fail } from "./home";
import type { FormatNeeded } from "./format-needed";
import type { MapHost, MapTab } from "./type-map-flow";

export function askForFormat<T extends MapTab>(tab: T, needs: FormatNeeded, attempt: Attempt, host: MapHost<T>): void {
  askFormat({
    fileName: needs.fileName,
    size: tab.source.kind === "structure" ? tab.source.file.size : undefined,
    guess: needs.guess,
    chosen: needs.chosen,
    error: needs.reason ?? undefined,
    apply: (format) => {
      if (attempt.current()) applyFormat(tab, format, host);
    },
    cancel: () => {
      if (attempt.current()) fail(`${needs.fileName} was not opened: its format is not known.`);
    },
  });
}

function applyFormat<T extends MapTab>(tab: T, format: string, host: MapHost<T>): void {
  if (!hasTypes(tab.source)) return;
  tab.source = { ...tab.source, format };
  host.reload(tab);
}
