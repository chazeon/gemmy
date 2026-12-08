// Startup: the page's scenes become its tabs and the first is shown; with none, the start screen (the home tab). A live
// page (gemmy serve) also follows the server, through its status events. After that the viewer runs on its own. Each
// part of the page is wired here, in order.
import { mountOverlay } from "@/app/react/overlay";
import "@/view/render/draw";
import { startFrames } from "@/view/render/loop";
import "@/view/render/triad";
import { installCaptureApi } from "@/app/shell/capture-api";
import { wireKeyboard } from "@/app/shell/keyboard";
import { startLive } from "@/app/shell/live";
import { openServed, openSources, startTabs } from "@/app/shell/loader";
import { attachOpeners } from "@/app/shell/openers";
import { wirePicking } from "@/app/stage/picking";
import { releasePivot } from "@/app/stage/pivot";
import { createPresenterState, presentFrame } from "@/app/stage/presenter";
import { wireStage } from "@/app/stage/stage";
import { errorText } from "@/core/errors";
import { type Source } from "@/core/model/session";
import { wireFlyKeys } from "@/view/camera/fly";
import { captureMode } from "@/view/page/capture";
import { byId, pageName } from "@/view/page/dom";
import { note, STAY } from "@/view/page/message";
import { warmTrajectory } from "@/view/scene/motion-client";
import { checkScene } from "@/view/scene/read";
import { parseSources } from "@/view/scene/source";

const embedded = document.getElementById("scene-data")!.textContent!.trim();
const mode = document.querySelector<HTMLMetaElement>('meta[name="gemmy-mode"]')?.content;
const page = pageName.peek();

// The scenes the page opens: its own (embedded in the page, checked here, or live from gemmy serve), else what the address asks for
// (?scene= or ?gist=), else none, and the start screen shows (the home tab). A scene of another schema version is refused with its
// reason, which the start screen shows (app/shell/loader.ts startTabs).
function pageSources(): Source[] {
  if (embedded) return [{ kind: "embedded", doc: checkScene(JSON.parse(embedded)), page }];
  if (mode === "live") return [{ kind: "live", page }];
  return parseSources(location.search, location.href);
}

// The page comes in at once, not piece by piece: the stage and the controls stay hidden (body.booting, page.html) until
// the first tab is shown and the fonts are in, then fade in together (style.css). A slow scene is not waited for past
// REVEAL_LATEST_MS, so its loading message shows. The reveal is one step: it shows the page and sets data-ready, which starts
// the slides (style.css: --slide-duration is 0 until then, so a dock restored as open is simply there).
const REVEAL_LATEST_MS = 800;
async function revealWhenReady(firstTab: Promise<void>): Promise<void> {
  const ready = firstTab.then(() => document.fonts.ready);
  await Promise.race([ready, new Promise((done) => setTimeout(done, REVEAL_LATEST_MS))]);
  // after the frame that draws the first tab
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  document.body.classList.remove("booting");
  document.documentElement.setAttribute("data-ready", "");
}

// Capture mode (view/page/capture.ts) is the stage alone: no overlay, and none of the page's inputs.
if (!captureMode) {
  warmTrajectory();
  mountOverlay(byId("overlay"));
  wirePicking(releasePivot);
  wireKeyboard();
  wireFlyKeys();
}
wireStage();
const presenter = createPresenterState();
startFrames(() => presentFrame(presenter));
// The live page's own status comes first, so its follow note hears the first tab shown.
if (mode === "live") startLive(page);
// The openers ask whether the page can compile. That answer never throws, but a failure while the openers are set up
// must not stop the page from starting: it is shown, and the page goes on.
if (!captureMode) {
  try {
    attachOpeners({ openSources, openServed });
  } catch (error) {
    note({ title: "The page could not set up its file openers", detail: errorText(error), ms: STAY, kind: "error" });
  }
}
const firstTab = startTabs(pageSources);
const revealed = revealWhenReady(firstTab);
if (captureMode) {
  installCaptureApi(revealed);
}
