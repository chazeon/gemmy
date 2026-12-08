// The message line under the toolbar island, attached to it (style.css, .tools-stack). It shows the most important message
// (view/page/message.ts `line`): its sign first (Info, a warning, or an error), the title on one line with an ellipsis, the detail
// under it, muted and smaller, at most two lines (a longer one has "More", which opens the rest in place), and the note's
// action (Undo, say) at the end. Both parts are plain text, marked data-part="title" and data-part="detail". The island
// layer (#ui) lets no pointer through, so the line takes the pointer itself. Only the timed note fades (view/page/message.ts
// `fadingNote`).
import { CircleAlert, Info, type LucideIcon, TriangleAlert } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/app/react/ui/button";
import { cn } from "@/core/lib/utils";
import { fadingNote, type Kind, line, type NoteAction, runNoteAction } from "@/view/page/message";
import { useSignal } from "./use-signal";

const SIGN: Record<Kind, LucideIcon> = { info: Info, warning: TriangleAlert, error: CircleAlert };

// The note's action button. When it is removed while it has the focus (the note expired or was replaced), the focus goes to the
// toolbar's first button, not to the body. The flag is kept by focus and blur; React runs the cleanup before the button
// leaves the page, so the focus is still known there.
function NoteButton({ action }: { action: NoteAction }) {
  const focused = useRef(false);
  useLayoutEffect(
    () => () => {
      if (focused.current) document.querySelector<HTMLElement>("#tools button")?.focus();
    },
    [],
  );
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      className="message-action"
      onClick={runNoteAction}
      onFocus={() => (focused.current = true)}
      onBlur={() => (focused.current = false)}
    >
      {action.label}
    </Button>
  );
}

// The detail: two lines at most; when the text is longer, "More" opens the rest. The text is cut by the CSS clamp, so
// whether it is cut is read from the element after it is drawn (a new text mounts a new Detail: MessageLine keys it), and
// again whenever its width changes, because a narrower line wraps the same text onto more lines.
function Detail({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null || open) return;
    const measure = () => setCut(element.scrollHeight > element.clientHeight + 1);
    measure();
    const widths = new ResizeObserver(measure);
    widths.observe(element);
    return () => widths.disconnect();
  }, [open]);
  return (
    <>
      <div ref={ref} data-part="detail" data-open={open} className="message-detail">
        {text}
      </div>
      {cut && !open && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="message-more pointer-coarse:relative pointer-coarse:before:absolute pointer-coarse:before:-inset-[3px] pointer-coarse:before:content-['']"
          onClick={() => setOpen(true)}
        >
          More
        </Button>
      )}
    </>
  );
}

export function MessageLine() {
  const message = useSignal(line);
  const fading = useSignal(fadingNote);
  if (message === null) return null;
  const Sign = SIGN[message.kind];
  // Only the note on show fades: a standing message is never the faded one.
  const isFading = fading === message;
  // An error is an alert (it asks for attention at once); the other messages are status, read when the page is idle.
  return (
    <div
      id="message"
      role={message.kind === "error" ? "alert" : "status"}
      data-kind={message.kind}
      title={message.title}
      className={cn("message-line hit", isFading && "fade")}
    >
      <Sign className="message-sign" aria-hidden="true" />
      <div className="message-body">
        <span data-part="title" className="message-text">
          {message.title}
        </span>
        {message.detail !== null && <Detail key={message.detail} text={message.detail} />}
      </div>
      {message.action && <NoteButton action={message.action} />}
    </div>
  );
}
