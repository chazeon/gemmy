import { type VectorMap } from "@/build/compile/displacements";
import { type LabelMap } from "@/build/compile/labels";
import { type SceneConfig } from "@/build/config/config";
import { type CheckpointData } from "@/build/engine/block-checkpoint";
import { type RunOptions } from "@/build/engine/run";
import { type RangeFrames, type RunScene, type RunStreamHeader } from "@/build/engine/run-types";
import { type FragmentPaint } from "@/build/engine/style-run";
import { type DrawingPacket } from "@/build/trajectory/drawing-frames";
import { type RunReplay } from "@/build/trajectory/read-replay";
import { type Frame } from "@/core/model/frames";
import { type Vec3 } from "@/core/model/ids";
import { type Structure } from "@/read/structure/structure";
import { type WindowError, type WindowReply } from "./window-protocol";

export interface Revisions {
  configRevision: number;
  styleRevision: number;
}

// Paint advances the style revision. Other edits advance the config revision.
export function editNumber({ configRevision, styleRevision }: Revisions): number {
  return Math.max(configRevision, styleRevision);
}

// Tags identify a tab read, its config and paint revisions, and the frame boundary it has published.
export interface RunTags extends Revisions {
  read: number;
  frames: number;
}

export type Tuning = Pick<RunOptions, "hysteresis" | "debounce">;

export interface RunSetup extends Revisions {
  config: SceneConfig;
  labels: LabelMap;
  vectors: VectorMap | undefined;
  tuning: Tuning;
}

export interface RunOpen {
  kind: "run-open";
  setup: RunSetup;
  structure: Structure;
  first: Frame;
  replay: RunReplay;
}

export interface BatchProgress {
  progress: number;
  consumed: number | null;
}

// A change to the worker’s stage inputs, based on the last sent configuration.
export interface RunEdit extends RunSetup {
  kind: "run-edit";
  base: number;
  shownFrame?: number;
  preview?: MessagePort;
  held?: PreviewSeed;
  restore?: readonly Pick<RunRange, "from" | "to">[];
}

export interface RunInstalled {
  kind: "run-installed";
  read: number;
  frames: number;
}

export interface RunOpened {
  kind: "run-opened";
  tags: RunTags;
  header: RunStreamHeader;
  head: Frame;
  translation: Float64Array;
}

export interface RunFramesDecoded extends BatchProgress {
  kind: "run-frames-decoded";
  tags: RunTags;
  from: number;
  to: number;
  frames: DrawingPacket;
  native?: Frame[];
}

export const RANGE_COLLECTIONS = ["points", "topologies", "atoms", "bonds", "arrows", "polyhedra", "clusters"] as const;
export type RangeCollection = (typeof RANGE_COLLECTIONS)[number];
export type RangeRecord<K extends RangeCollection> = Omit<RunScene[K][number], "segments">;
export type RangePayload<K extends RangeCollection> = RunScene[K][number]["segments"][number]["payload"];

// A definition's ID is first plus its value index. A private block has no hashes.
export interface DefinitionBatch<T> {
  first: number;
  hashes: number[];
  values: T[];
}

export interface SpanColumns<P> {
  // Each row's variant is an id in its producer's payload dictionary; end zero denotes an open span.
  starts: Int32Array;
  ends: Int32Array;
  variants: Int32Array;
  lengths: Float64Array | null;
  definitions: DefinitionBatch<P>;
  used: Int32Array;
}

export interface RangeTable<K extends RangeCollection> extends SpanColumns<RangePayload<K>> {
  // Record ids are indexed in piece order. Offsets include the terminal span offset.
  owners: Int32Array;
  offsets: Int32Array;
  records: DefinitionBatch<RangeRecord<K>>;
  paint?: SpanColumns<unknown> & { offsets: Int32Array };
}

export type PreviewSeed = {
  checkpoint?: { block: CheckpointData; translation: Vec3 };
  bondLengths?: readonly { key: string; rule: number; length: number }[];
  previous: Pick<RunSetup, "config" | "labels" | "vectors">;
};

export type RangeDelta = RangeFrames & { [K in RangeCollection]: RangeTable<K> } & { held?: CheckpointData };

export type RangeAcknowledgement = (error?: unknown) => void;
export type RangeInstallResult = { id: number; error?: string };

// Exact blocks publish independently. The page returns one credit after adopting each piece.
export interface RunRange {
  kind: "run-range";
  delivery?: number;
  tags: RunTags;
  from: number;
  to: number;
  header: RunStreamHeader;
  delta: RangeDelta;
  publisher: number; // A seek singleton uses -from - 1 to keep its definitions separate.
  paint?: FragmentPaint;
}

// A preview can draw only at the shown frame until the corresponding exact block lands.
export type RunProvisional = Omit<RunRange, "kind" | "delivery"> & { kind: "run-provisional" };

export interface RunEdited {
  kind: "run-edited";
  tags: RunTags;
}

export interface RunReadEnded {
  kind: "run-read-ended";
  tags: RunTags;
}

export interface RunSettled {
  kind: "run-settled";
  tags: RunTags;
  error: string | null;
}

// The read failed before accepting a frame. This is the last run message, followed by the job's completion.
export interface RunFailed {
  kind: "run-failed";
  message: string;
}

// A rejected edit leaves the previous config accepted. A failed lane cannot invalidate
// exact pieces that other lanes already completed.
export interface RunEditRejected {
  kind: "run-edit-rejected";
  revision: number;
  error: string;
  validBlocks?: true;
}

export interface RunFrameRequest {
  kind: "run-frame-request";
  id: number;
  first: number;
  last: number;
}

export interface RunCachedFrames {
  kind: "run-cached-frames";
  id: number;
  frames: Frame[];
}

export interface RunPriority {
  kind: "run-priority";
  frame: number;
  seek: boolean;
}

export type RunRequest = RunEdit | RunInstalled | RunPriority | RunCachedFrames;
export type RunReply =
  | RunOpened
  | RunRange
  | RunProvisional
  | RunFramesDecoded
  | RunEdited
  | RunReadEnded
  | RunSettled
  | RunFailed
  | RunEditRejected;
export type RunPost = (reply: RunReply | WindowReply | WindowError, transfer: Transferable[]) => void;
