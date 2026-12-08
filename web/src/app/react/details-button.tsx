// The details button, bottom-right in the corner island: the Info icon, which opens and shuts the details card
// (app/react/selection-card.tsx). It shows as pressed while the card is open. Its shortcut is the i key (app/shell/keyboard.ts), which
// opens and shuts the card the same way. Focus comes back to it when the card shuts (view/page/panels.ts chooseDetails).
import { Info } from "lucide-react";
import { SHORTCUT } from "@/app/shell/keyboard";
import { detailsOpen, toggleDetails } from "@/view/page/panels";
import { ICON } from "./icons";
import { TipButton } from "./tip";
import { useSignal } from "./use-signal";

export function DetailsButton() {
  const open = useSignal(detailsOpen);
  return (
    <TipButton
      id="details-button"
      variant={open ? "secondary" : "ghost"}
      size="icon"
      aria-label="Details"
      aria-controls="info"
      aria-expanded={open}
      tip="Details"
      shortcut={SHORTCUT.info}
      onClick={toggleDetails}
    >
      <Info {...ICON} />
    </TipButton>
  );
}
