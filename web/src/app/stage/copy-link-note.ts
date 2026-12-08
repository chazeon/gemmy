// The clipboard write of Copy link and the note it leaves on the message line (share.ts copyLink): the browser's refusal
// leaves a warning, and a write it takes leaves the note for five seconds. The warning stays until the next note
// (docs/ui.md), so it takes no time of its own.
import { type Message, note } from "@/view/page/message";

const NOTE_MS = 5000;

export function writeLink(url: string, said: Message): void {
  const refused = () =>
    note({ title: "Could not copy the link", detail: "The browser refused the clipboard.", kind: "warning" });
  try {
    navigator.clipboard.writeText(url).then(() => note({ ...said, ms: NOTE_MS }), refused);
  } catch {
    refused();
  }
}
