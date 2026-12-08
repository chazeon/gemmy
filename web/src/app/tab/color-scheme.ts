// The color scheme choice this browser remembers: Auto (the default: each structure takes the scheme of its kind,
// build/schemes/structure-kind.ts), or one registered scheme (schemes/) for every structure. It is kept per browser under
// COLOR_SCHEME_KEY, as the outline width is (outline-scale.ts), and a stored id that no longer names a scheme reads as Auto.
// It only seeds the config of a structure opened alone (app/tab/structure-load.ts): the config's own `scheme` table is what a tab
// follows, and what undo, export and import carry.
import { signal } from "@preact/signals-core";
import {
  type ColorSchemeChoice,
  DEFAULT_COLOR_SCHEME_CHOICE,
  isColorSchemeChoice,
} from "@/build/schemes/color-schemes";
import { remembered } from "@/core/lib/storage";

const COLOR_SCHEME_KEY = "gemmy.color-scheme";

// The choice a stored value gives: Auto for anything that names no choice, so a scheme removed from the registry (or a
// value from another page) falls back to Auto.
export function storedChoice(raw: string | null): ColorSchemeChoice {
  return isColorSchemeChoice(raw) ? raw : DEFAULT_COLOR_SCHEME_CHOICE;
}

const stored = remembered<ColorSchemeChoice>(COLOR_SCHEME_KEY, storedChoice);
// The choice a new tab starts with.
export const colorScheme = signal(stored.read());

// The choice is kept for the next new tab.
export function chooseColorScheme(choice: ColorSchemeChoice): void {
  colorScheme.value = choice;
  stored.write(choice);
}
