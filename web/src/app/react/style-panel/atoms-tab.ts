// The tab the Atoms section shows (Elements or Labels), kept per browser under ATOMS_TAB_KEY as the color scheme is
// (color-scheme.ts). A stored value that names neither tab reads as Elements.
import { signal } from "@preact/signals-core";
import { remembered } from "@/core/lib/storage";

// Which tab the Atoms section shows.
export type AtomsTab = "elements" | "labels";

const ATOMS_TAB_KEY = "gemmy.atoms-tab";

function storedTab(raw: string | null): AtomsTab {
  return raw === "labels" ? "labels" : "elements";
}

const stored = remembered<AtomsTab>(ATOMS_TAB_KEY, storedTab);
export const atomsTab = signal(stored.read());

export function chooseAtomsTab(tab: AtomsTab): void {
  atomsTab.value = tab;
  stored.write(tab);
}
