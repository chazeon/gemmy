// Puts a run's installed publication on the stage (phase-4 contract R37.1, R38.3, R43.4). The tab's session calls it for each publication
// the page's run makes (app/tab/trajectory-load.ts, through the `showPublication` the tab gives it); the presenter then draws the
// publication at the play head (app/stage/presenter.ts, trajectory-motion.ts).
import { type Vec3 } from "@/core/model/ids";
import { type RunPublication } from "@/view/draw-data/run-publication";
import { refreshSlots, type SlotMeshes } from "@/view/scene/slot-meshes";
import { loaded, requestRender } from "@/view/state";
import { reframeScene, swapScene } from "./stage";

// The bounds a new read is framed from (view/scene/bounds.ts).
export interface Framing {
  center: Vec3;
  extent: number;
}

// A publication with the layout on show is the same run grown (a delta): its new slots get meshes, and the presenter draws it at the
// head. Any other is a new layout (a first opening, a replaced, restyled or settled run) and is loaded whole under the bounds on show,
// so an edit or a growing run keeps the camera (R43.4): the structure's head document framed it. A new read (`framing`) is framed
// from its own bounds.
export function installPublication(publication: RunPublication, framing: Framing | null): void {
  const scene = loaded.peek();
  if (framing !== null) reframeScene(publication, framing);
  else if (scene.publication?.layout === publication.layout) {
    refreshSlots(scene.drawn as SlotMeshes, publication.layout);
    scene.publication = publication;
    requestRender();
  } else {
    swapScene(publication);
  }
}
