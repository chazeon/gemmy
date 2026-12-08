// The read's private hand-offs: the header a batch is cut under, the coordinate triplet R3
// chooses, what a decoder gives back, and the normalizer's context and state. Private to the read: trajectory/ (layer 4)
// imports them, nothing else builds them. The types only; the functions that fill them are the read's stages.

import { type AtomTable, type ResidueRecord } from "@/core/model/atoms";
import { type InputConvention } from "@/core/model/config";
import { type Cell, type CellKind, type Frame } from "@/core/model/frames";
import { type Bool3, type FrameIndex } from "@/core/model/ids";
import { type FormatName, type ReadFailure } from "@/core/model/trajectory";
import { type FrameRef } from "@/read/scan/types";
import { type IdIndex } from "./normalize/ids";
import { type TypeChoice } from "./read-prep";
import { type PartialSite } from "./structure";
import { type TextColumn } from "./text-column";
import { type BondRuleWindow, type UnwrapForest } from "./unwrap-forest";

// R3's coordinate triplet, as the batch header names it. Fractional formats are scaled.
export interface CoordinateTriplet {
  readonly name: string;
  readonly scaled: boolean;
  readonly wrapping: "wrapped" | "unwrapped" | "unspecified"; // unspecified: the format cannot say (extended XYZ)
}

// The governing header of a batch: a batch never spans a change of it, so each batch has one header.
export interface BatchHeader {
  readonly format: FormatName;
  readonly atomCount: number;
  readonly columns: readonly string[] | null; // dump and extended XYZ columns
  readonly triplet: CoordinateTriplet; // R3's choice from the columns (chooseTriplet), made before decoding
  readonly fields: {
    readonly imageFlags: boolean;
    readonly ids: boolean;
    readonly timesteps: boolean;
    readonly names: boolean;
    readonly elements: boolean;
    readonly types: boolean;
  };
}

// A batch of frames: a cut that never spans a change of governing header, so a decoder returns one header per header run
// it finds in it. The cutter that fills it is the 1b cutter (the splitting at a header change).
export interface Batch {
  readonly first: FrameIndex;
  readonly refs: readonly FrameRef[] | null; // text formats
  readonly steps: { readonly from: number; readonly to: number } | null; // binary formats
  // `from` in the bytes form: the file offset of bytes[0].
  readonly payload:
    | { readonly file: Blob; readonly from: number; readonly to: number }
    | { readonly bytes: Uint8Array; readonly from: number };
  readonly governingHeader: Uint8Array | null; // a header outside the batch's span (a fixed-cell XDATCAR's)
  readonly bytes: number; // for credit accounting
}

// What a decoder gives back: flat arrays in the run's triplet, with no policy applied.
export interface DecodedFrames {
  readonly count: number; // frames decoded: a valid prefix of the batch
  // Why this run's frames ended early, at frame first + count; null when they ended cleanly. A decode result also carries it
  // as its own `failure` (the batch's), so a failure with no run before it (the batch's first frame) has a place.
  readonly failure: ReadFailure | null;
  readonly lattice: Float64Array; // 9 per frame
  readonly origin: Float64Array; // 3 per frame
  readonly pbc: Uint8Array; // 3 per frame
  readonly coords: Float64Array; // 3 per atom per frame, in the header's triplet
  readonly imageFlags: Int32Array | null; // 3 per atom per frame
  readonly ids: TextColumn | null; // per atom per frame, the id as the file writes it, read in place (text-column.ts)
  readonly names: readonly string[] | null; // per atom per frame where the format stores them per frame (R16); else frame 1 only (atom-length, null in later batches)
  readonly elements: readonly string[] | null; // per atom per frame, separate evidence from names (R8-R13)
  readonly types: Int32Array | null; // per atom per frame
  readonly typeLabels: ReadonlyMap<number, string> | null; // LAMMPS type labels, frame 1
  readonly massComments: ReadonlyMap<number, string> | null; // LAMMPS Masses comments, frame 1
  readonly residues: readonly ResidueRecord[] | null; // frame 1
  readonly residueOf: Int32Array | null; // frame 1
  readonly masses: Float64Array | null; // frame 1
  readonly partial: readonly PartialSite[] | null; // a CIF's partly occupied sites (partial.ts), frame 1; null for a file that is no CIF
  readonly timesteps: Float64Array | null;
}

// One header run of a batch's decode: the header the run is read under, and its frames.
export interface DecodedRun {
  readonly header: BatchHeader;
  readonly frames: DecodedFrames;
}

// What decode gives back: the runs, in order, and the failure that ended the batch (null when it finished). When a run's
// frames ended with it, it is that run's `frames.failure` too; when no run holds it (the batch's first frame failed, or
// the next run's columns name no coordinate triplet), it is here alone.
export interface DecodeResult {
  readonly runs: readonly DecodedRun[];
  readonly failure: ReadFailure | null;
}

// A decoder is made once per read and keeps what every batch needs (the type choice, the topology, an open chemfiles
// reader, so an XTC's header is scanned once). The scanner does not record a dump frame's columns, so a batch may span a
// header change: decode returns one DecodedRun per header run, in order, and the failure that ends them. Files read whole (PDB,
// GRO, CIF, POSCAR, a data file) go through decodeWhole.
export interface DecodeSetup {
  readonly format: FormatName;
  readonly name: string;
  readonly typeChoice: TypeChoice | null; // the LAMMPS type map, when one applies
  readonly topology: { readonly bytes: Uint8Array; readonly format: FormatName } | null;
  readonly coordinates: "direct" | "cartesian" | null; // a POSCAR or XDATCAR's row form
}

export interface Decoder {
  readonly backend: "fastatoms" | "chemfiles";
  // `lean` leaves out the names of a later frame of a dump whose atoms are typed and have no element column (a frame's name is
  // its type's label, which the normalizer compares as the type, so the names are a string per atom per frame that only the
  // text of a failure reads); a decoder with no such names gives them as it always does.
  decode(batch: Batch, lean?: boolean): Promise<DecodeResult>;
  decodeWhole(bytes: Uint8Array): Promise<DecodedRun>; // a failure is the run's own frames.failure
  close(): void; // releases the open reader
}

// The part of the config the read needs (normalizationChoices in the normalizer; not declared here).
export interface NormalizationChoices {
  readonly periodic: Bool3 | null; // cells.periodic
  readonly convention: InputConvention | null; // input.convention
  readonly bondRules: readonly BondRuleWindow[]; // the config's bond rules: the unwrap walk links them too
}

// Fixed by the head, and used by every later batch.
export interface NormalizeContext {
  readonly atoms: AtomTable;
  readonly ids: IdIndex | null; // frame 1's id index: every frame's rows are placed by it
  readonly names: readonly string[] | null; // frame 1's names as decoded, in canonical order: later frames are compared with them (R16)
  readonly cellKind: CellKind;
  readonly madeUpBox: Cell | null;
  readonly periodic: Bool3; // choices.periodic, else frame 1's
  readonly convention: InputConvention;
  readonly forest: UnwrapForest;
}

// What the normalizer keeps between batches, so a read can checkpoint and go on. Both frames are the last ones read.
export interface NormalizeState {
  readonly last: Frame | null;
  readonly lastExact: Frame | null;
}
