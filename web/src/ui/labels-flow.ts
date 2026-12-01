// The labels card's flow for a structure whose labels have no element: the card asks (askLabels, ui/home.ts), its Open sets
// the tab's picks and loads the tab again (the same host the type map uses), and Cancel says the file was not opened. Once
// the attempt is no longer current, Open and Cancel do nothing.
import { chemfilesReaderFor, formatLabel as labelOfFormat, readerFor } from "../structure/readers";
import { hasTypes, type Source } from "../scene/source";
import type { Attempt } from "./attempts";
import { askLabels, fail } from "./home";
import type { LabelsNeeded } from "./labels-needed";
import type { MapHost, MapTab } from "./type-map-flow";

export function askForLabels<T extends MapTab>(tab: T, needs: LabelsNeeded, attempt: Attempt, host: MapHost<T>): void {
  askLabels({
    fileName: needs.fileName,
    size: tab.source.kind === "structure" ? tab.source.file.size : undefined,
    format: formatLabel(tab.source, needs.fileName),
    labels: needs.labels,
    apply: (elements) => {
      if (attempt.current()) applyLabels(tab, elements, host);
    },
    cancel: () => {
      if (attempt.current()) fail(`${needs.fileName} was not opened: some atoms have no element.`);
    },
  });
}

// The format the file row names: the one the user chose on the format card, else the one the file's name takes.
function formatLabel(source: Source, fileName: string): string | undefined {
  if (hasTypes(source) && source.format !== undefined) return labelOfFormat(source.format);
  return (readerFor(fileName) ?? chemfilesReaderFor(fileName))?.label;
}

function applyLabels<T extends MapTab>(tab: T, elements: Record<string, string>, host: MapHost<T>): void {
  if (!hasTypes(tab.source)) return;
  tab.source = { ...tab.source, labelElements: elements };
  host.reload(tab);
}
