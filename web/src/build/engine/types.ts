// The engine's shared types: the data its helpers pass each other (phase-4 contract, §8). Types only, no logic.
// Vec3 is the scene document's tuple (core/model/ids.ts). Section numbers name docs/plans/phase-4-contract.md.

import { type Vec3 } from "@/core/model/ids";

// A structure is one frame; a run is a trajectory the reader accepted, however many frames ("Structure and run").
export type SourceKind = "structure" | "run";

// A half-open run of frame indices [start, end) (§2, debounce of images).
export interface Run {
  start: number;
  end: number;
}

// An atom's image: the file index of the atom and its integer cell shift n (§2, images).
export interface AtomImage {
  atom: number;
  n: [number, number, number];
}

// The key of an AtomImage. Its format is set by the helper that makes it (§2, §5), never by a caller.
export type ImageKey = string;

// A placement group's record (§3): its id is its index in PlacementContext.groups.
export interface PlacementGroup {
  // The group's lowest atom (file index): the walk's start and the group's name in the fragment partition (§3).
  lowest: number;
  // Winding on frame 1: an edge's offsets disagree, so its atoms are placed alone (§3, "Winding").
  infinite: boolean;
  // Built from residues alone, with no bonds: it never splits into fragments (§3, "Dissociation").
  residueOnly: boolean;
}

// What the window, grouping and centering read about the source, built once per read (§1.2, §3, §5).
// Per-atom arrays are indexed by the file index; 3-vectors are flat, atom-major (3·N entries).
export interface PlacementContext {
  kind: SourceKind;
  // Atom count N and frame count (1 for a structure).
  atomCount: number;
  frameCount: number;
  // The shift that wrapped each atom into the cell on frame 1 (§1.2): refs resolve through it. 3·N ints, 0 on open axes.
  wrapShift: Int32Array;
  // The membership group id of each atom (dense index into groups) (§3, "Membership"). N entries.
  group: Int32Array;
  // Each atom's offset o within its group (§3, "Offsets"). 3·N ints.
  offset: Int32Array;
  // The groups, indexed by group id (§3).
  groups: PlacementGroup[];
  // The reference group's id: the largest finite group of two or more atoms, ties to the lowest atom; null when there is none
  // and the reference is every atom (§3, "Keep centered", R7).
  reference: number | null;
  // The keep-centered target as fractions per axis (§3, "Keep centered"); null when keep-centered is off.
  centerTarget: Vec3 | null;
  // The run's translation t(k) in fractions, per frame, flat (3·frameCount). Empty for a structure (§3).
  translation: Float64Array;
}

// The dissociation's partition of molecules into fragments (§3, "Dissociation"). Indexed by frame k, then group id:
// the fragment id (the lowest atom of the part) of each member, in ascending atom index order. A group that never
// splits maps to its single id on every frame.
export type FragmentPartition = ReadonlyArray<ReadonlyMap<number, Int32Array>>;

// The committed sample the canvas shows now (§6.4): the revisions it was drawn under, the frame and the
// effective interpolation alpha. Picking, the card and exports read it; it is never the requested play head time.
export interface CommittedSample {
  topologyRevision: number;
  styleRevision: number;
  // The frame, 0-based (frame indices in arrays stay 0-based, CLAUDE.md).
  k: number;
  // The interpolation toward frame k+1 used by the effective sample; 0 on a stepping interval (§2, changing cells).
  alphaEff: number;
  // The preceding block's record frame when k has coordinates but no installed records.
  recordsK?: number;
}
