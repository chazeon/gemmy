// Sharing the view and the selection: the page's address (#view=...&sel=...), restored when the first scene is shown, and the
// Copy link item of the menu. The address is written when the camera and the selection have stopped changing, quietly
// (replaceState). The selection is in the address only for a scene that has one (sceneLink), as docs/ui.md says.
import { addressOf } from "@/build/selection/address";
import { setView, viewNow } from "@/view/camera/view";
import {
  type Address,
  decodeAddress,
  encodeAddress,
  poseOf,
  type ViewPose,
  viewFromPose,
} from "@/view/camera/viewhash";
import { type Message } from "@/view/page/message";
import { lens, loaded } from "@/view/state";
import { committedDocument } from "./committed";
import { writeLink } from "./copy-link-note";
import { selection, selectionFound } from "./picking";
import { showRotated } from "./views";

const SETTLE_MS = 200; // the address is written once the camera and the selection have been still for a read this long

// The camera as the address describes it.
const currentPose = (): ViewPose => poseOf(viewNow(), loaded.value.extent);

// The address of the selection's own copy on the frame on show, with its stored refs, for a scene with an address (sceneLink) and an
// atom, bond or polyhedron selected; else null. A cluster has no address. While the selection is not drawn there are no refs to
// write, so the address it last had stays.
let lastSelected: { entity: string; address: string } | null = null;
function selectionAddress(): string | null {
  if (sceneLink === null) return null;
  const selected = selection.peek();
  if (selected === null || selected.collection === "clusters") return null;
  const found = selectionFound();
  const sampled = committedDocument();
  if (found === null || sampled === null) return lastSelected?.entity === selected.entity ? lastSelected.address : null;
  const address = addressOf(sampled.document, selected.collection, found.instance);
  if (address !== null) lastSelected = { entity: selected.entity, address };
  return address;
}

// The address as the camera and the selection now are.
const addressNow = (): string => encodeAddress(currentPose(), selectionAddress());

// The camera goes to the pose: the state it gives for this structure (view/camera/viewhash.ts viewFromPose: an orthographic
// eye's distance is not used, a perspective one is the zoom). A pose with no usable direction shows the default view.
// The address then holds the pose as shown, so a bad address is replaced by the good one.
export function applyPose(pose: ViewPose): void {
  const next = viewFromPose(pose, loaded.value.extent, lens.value);
  if (!next) {
    showRotated();
    return;
  }
  setView(next);
  writeAddress(addressNow());
}

// The address the page opened with is for the first scene shown; it is taken once, so a scene opened later keeps its own.
let pending: Address = decodeAddress(location.hash.slice(1));
export function takePendingAddress(): Address {
  const taken = pending;
  pending = { pose: null, selection: null };
  return taken;
}

// The address, written as the camera's view and selection. replaceState: no history entry, and no page reload.
function writeAddress(text: string): void {
  const url = new URL(location.href);
  url.hash = text;
  history.replaceState(history.state, "", url.href);
}

// Writes the address when the camera and the selection have stopped: the address is read every SETTLE_MS and written once two
// reads in a row agree and differ from what the address holds. A drag, a glide or a pick therefore writes once, at its end.
// Started once a scene is shown, from the address it shows, so the address is not rewritten before there is anything to describe.
let watching = false;
// The address the watch last wrote, or started from. An address now differing from it is a write the watch has yet to make.
let written = "";
export function watchView(): void {
  if (watching) return;
  watching = true;
  written = addressNow();
  let previous = written;
  setInterval(() => {
    const now = addressNow();
    if (now === previous && now !== written) {
      written = now;
      writeAddress(now);
    }
    previous = now;
  }, SETTLE_MS);
}

// Whether an address write is due: the watch runs and the address now is not the one it last wrote. The browser tests read
// it (test-hooks.ts) to wait for the write, not for time.
export function addressWriteDue(): boolean {
  return watching && addressNow() !== written;
}

// The address that opens the scene shown (linkOf in view/scene/source.ts), or null for an embedded or dropped scene, which
// no link can carry: then Copy link gives the view only, which opens this page. A scene with a link carries its selection too.
let sceneLink: string | null = null;
export function setSceneLink(link: string | null): void {
  sceneLink = link;
}

export function copyLink(): void {
  const url = new URL(sceneLink ?? location.href);
  url.hash = addressNow();
  const said: Message =
    sceneLink === null
      ? {
          title: "Copied the view only",
          detail: "An embedded or local scene cannot go in a link, so the link opens this page at this view.",
        }
      : { title: "Copied the link", detail: "This scene, at this view and selection." };
  writeLink(url.href, said);
}
