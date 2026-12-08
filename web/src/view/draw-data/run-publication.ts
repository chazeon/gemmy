// The unit the page installs of a run (phase-4 contract R37.1, R38.3, R38.4): one read's run at a published frame count, under the
// two revisions it was compiled for. The drawn sample, picking, the card and the exports read only the installed publication.
// The store holds the run, the layout draws it, and the rule ids are the session's lists the run's rules were compiled from.
// A static scene (a loaded Scene, R41.1) is a publication too: its one-frame run, with the loaded document kept beside it.

import { drawingFrame } from "@/build/engine/drawing-store";
import { type RunTags } from "@/build/motion/run-protocol";
import { type Scene } from "@/core/model/scene";
import { type RuleIds } from "@/core/model/session";
import { ExactStore, type PublicationStore } from "./exact-store";
import { oneFrameRunOf } from "./slot-from-scene";
import { layoutOfRun } from "./slot-layout";
import { type SlotLayout } from "./slot-types";

export interface RunPublication {
  readonly read: number;
  readonly configRevision: number;
  readonly styleRevision: number;
  // The page's count of the publications that changed what is drawn but not how it looks (R43.3): the opening, a delta, a replaced
  // or settled run. A restyle keeps it. The committed sample's `topologyRevision` is this number.
  readonly topologyRevision: number;
  // The frames the run covers (the published prefix).
  readonly frames: number;
  readonly store: PublicationStore;
  readonly layout: SlotLayout;
  readonly ruleIds: RuleIds;
  // The loaded document of a static publication, which its committed sample is (R41.1); null for a run read from a structure.
  readonly loaded: Scene | null;
  readonly exactSample?: (frame: number) => { k: number; recordsK?: number; interpolate: boolean };
  readonly prepareDraw?: () => void;
}

export function publicationOf(tags: RunTags, frame: Omit<RunPublication, keyof RunTags>): RunPublication {
  return { ...tags, ...frame };
}

// The rule ids of a scene file: it has no session behind its rules (R43.1).
export const NO_RULE_IDS: RuleIds = { bonds: [], polyhedra: [], clusters: [] };

// The publication of a loaded scene: its one-frame run (slot-from-scene.ts) drawn through the layout, and recorded as static. The
// rule ids are the session's of the tab that compiled the scene, or NO_RULE_IDS for a scene file.
export function publicationOfScene(doc: Scene, ruleIds: RuleIds): RunPublication {
  const { run, frames } = oneFrameRunOf(doc);
  const store = new ExactStore(run, drawingFrame(frames[0]));
  const tags = { read: 0, configRevision: 0, styleRevision: 0, frames: run.frameCount };
  return publicationOf(tags, { topologyRevision: 0, store, layout: layoutOfRun(run, 0, store), ruleIds, loaded: doc });
}
