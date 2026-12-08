// The serve page (gemmy serve): its status events (the message line, the Render item of the Export menu), the
// follow note, and the server's new versions, which reload the live tab while it is the one shown (loader.ts
// reloadLive). A file's tab pauses the following; choosing the live tab again resumes it.

import { type PageNames } from "@/core/model/session";
import { settingsJson } from "@/view/export/settings";
import { note, STAY, setStanding } from "@/view/page/message";
import { nameOf } from "@/view/scene/source";
import { currentView, renderView } from "./export";
import { addressShown } from "./home";
import { onTabChange, reloadLive } from "./loader";

// What the server reports on each status event (serve.py, _status_locked).
interface RenderStatus {
  enabled: boolean; // a Blender render is set up for this server
  state: string; // "rendering" while Blender works, else "idle"
  output: string; // the image's file name
  time: string | null; // when the last good render finished (HH:MM:SS); null before the first
  error: string | null;
}
interface ServeStatus {
  version: string | null;
  error: string | null; // the last compile's error, if the last compile failed
  render: RenderStatus;
}

// The notes that are not about a render in progress go after this long.
const LIVE_TOAST_MS = 3000;

export function startLive(page: PageNames): void {
  addressShown.value = false; // a serve page has no loader for an address (app/shell/home.ts)
  followNote(page);
  // The first status only records the render's time: an old render is not reported as updated.
  let renderedAt: string | null | undefined;
  const showStatus = (status: ServeStatus): void => {
    const r = status.render;
    renderView.value = r.enabled ? sendRenderView : null; // the menu's item shows when Blender is set up
    setStanding(
      "error",
      status.error ? { title: "The scene did not compile", detail: status.error, kind: "error" } : null,
    );
    setStanding("blender", r.error ? { title: "Blender failed", detail: r.error, kind: "error" } : null);
    // The progress is a standing message of its own, so a timed note (an Undo, say) is not replaced by it. It is cleared
    // by name when the render finishes or fails.
    if (r.state === "rendering") setStanding("render", { title: `Rendering ${r.output}…` });
    else {
      setStanding("render", null);
      if (r.time && r.time !== renderedAt && renderedAt !== undefined)
        note({ title: `${r.output} updated`, ms: LIVE_TOAST_MS });
    }
    renderedAt = r.time;
  };

  // Live mode: the server pushes a status on every change; a new version reloads the live tab if it is shown.
  const events = new EventSource("events");
  events.addEventListener("status", (e) => {
    const status: ServeStatus = JSON.parse(e.data);
    showStatus(status);
    void reloadLive(status.version); // a failed reload is the loader's note, with its Retry (loader.ts reloadShown)
  });
}

// The follow note says how to get the server's scene back, whenever another tab is the one shown (an info message).
function followNote(page: PageNames): void {
  onTabChange((source) => {
    setStanding(
      "follow",
      source.kind === "live"
        ? null
        : { title: `Showing ${nameOf(source)}`, detail: `Choose ${page.name} to follow the server again.` },
    );
  });
}

// The serve-only Export item: it sends the view's settings (the camera and the cell box are what the server takes),
// and the server renders them with Blender. The menu shows the item when Blender is set up (app/shell/export.ts renderView).
async function sendRenderView(): Promise<void> {
  try {
    const response = await fetch("render-view", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: settingsJson(currentView()),
    });
    const reply = (await response.json()) as { error?: string };
    if (response.ok) note({ title: "Render queued with this view", ms: LIVE_TOAST_MS });
    else note({ title: "Could not use this view", detail: reply.error, ms: STAY, kind: "error" });
  } catch (error) {
    note({ title: "Could not use this view", detail: String(error), ms: STAY, kind: "error" });
  }
}
