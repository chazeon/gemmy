// The shapes the streaming image stages share (phase-4 contract §2, §3, R50): a unit (an atom placed alone, or a fragment placed by
// its center), the raw runs of its images, the timeline of what it is on each frame, and the events that the debounce publishes.

import { type Vec3 } from "@/core/model/ids";

// A raw run of one image of a unit: it is on from its start and holds while the hold test passes. `state` is the debounce's
// verdict: undecided (0), retained (1), or removed (2). `end` is Infinity while the run is open.
export interface RawRun {
  shift: Vec3;
  key: number | bigint;
  start: number;
  end: number;
  state: 0 | 1 | 2;
  // A restart within the debounce fills this pending gap.
  gapOpen: boolean;
  // Infinity while the start test passes; otherwise the frame of the last passing start test.
  lastStart: number;
}

// What a unit is from a frame on: its members, the shift that wraps its position into the cell (the copy flags read it), and
// whether it has candidates at all (an atom that is far, or a fragment whose members all are, has none).
export interface Snap {
  from: number;
  members: Int32Array;
  wrap: Vec3;
  live: boolean;
}

export interface RetainedImage {
  shift: Vec3;
  members: Int32Array | null;
  siteIds: Int32Array;
}

// A unit combines geometry decisions with the cursor that publishes its retained images.
export function newUnit(identity: { id: number; key: number; centered: boolean; members: Int32Array }) {
  return {
    ...identity,
    dirty: true,
    valid: false,
    expiry: Infinity,
    runs: [] as RawRun[],
    open: [] as RawRun[],
    gaps: new Map<RawRun["key"], RawRun>(),
    snaps: [] as Snap[],
    far: false,
    farEnd: -1,
    retained: new Map<RawRun["key"], RetainedImage>(),
    contrib: new Map<number, boolean>(),
    cursor: 0,
    debounced: 0,
    fallback: null as RawRun | null,
  };
}

export type Unit = ReturnType<typeof newUnit>;

// An image run of a unit that the debounce has kept, starting or ending on a frame.
export interface ImageEvent {
  unit: Unit;
  shift: Vec3;
  key: number | bigint;
  on: boolean;
}

export const OPEN = Number.POSITIVE_INFINITY;
