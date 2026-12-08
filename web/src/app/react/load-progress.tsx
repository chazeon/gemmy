// The load progress (docs/ui.md "Load progress"): a determinate bar while the file's bytes are read, else a spinner with the
// stage's name. It is drawn in the card for a new tab, or under the toolbar island for a reload, by the placement the load
// gave (view/page/load-progress.ts). Under reduced motion the spinner does not turn, as the player bar's does not.
import { Loader2 } from "lucide-react";
import { Progress } from "@/app/react/ui/progress";
import { cn } from "@/core/lib/utils";
import { loadView, type ProgressPlacement, percentRead, progressText } from "@/view/page/load-progress";
import { ICON_SMALL } from "./icons";
import { useSignal } from "./use-signal";

export function LoadProgress({ placement }: { placement: ProgressPlacement }) {
  const view = useSignal(loadView);
  if (view === null || view.placement !== placement) return null;
  const text = progressText(view);
  return (
    <div
      data-testid="load-progress"
      data-stage={view.stage}
      data-placement={placement}
      className={cn("text-xs text-muted-foreground", placement === "card" ? "w-full" : "message-progress px-3 py-1.5")}
    >
      {view.bytes !== null ? (
        <>
          <p>{text}</p>
          <Progress
            className="mt-1.5 h-1"
            value={percentRead(view.bytes.read, view.bytes.size)}
            aria-label={view.stage}
          />
        </>
      ) : (
        <p aria-busy="true" className="flex items-center gap-2">
          <Loader2 {...ICON_SMALL} aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
          <span>{text}</span>
        </p>
      )}
    </div>
  );
}
