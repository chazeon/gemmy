// The keyboard help's open state: the ? key (app/shell/keyboard.ts) and the ? button toggle it, and React draws the panel
// (src/app/react/help.tsx). It is a popup of the panel table (view/page/panels.ts), so it opens in the corner with the details card (one
// of the two at a time) and shuts any other popup.
import { PANELS, setPanel } from "@/view/page/panels";

export const helpOpen = PANELS.help.open;

export function showHelp(open: boolean): void {
  setPanel("help", open);
}

export function toggleHelp(): void {
  showHelp(!helpOpen.value);
}
