// What one decode reads with: the batch's first frame (FrameIndex, 0-based, which numbers a failure), the reader, the type map,
// the timesteps of the batch's frames (null for a format with none), and the rows' coordinate form (POSCAR only).
import { type FrameIndex } from "@/core/model/ids";
import { type FormatName } from "@/core/model/trajectory";
import { type TypeChoice } from "../read-prep";
import { type ReaderEntry } from "../readers";

export interface DecodeOptions {
  readonly lean: boolean; // Decoder.decode's
  readonly name: string; // the file's name, for the errors a read names
  readonly format: FormatName;
  readonly first: FrameIndex;
  readonly reader: ReaderEntry;
  readonly typeChoice: TypeChoice | undefined;
  readonly timesteps: readonly number[] | null;
  readonly coordinates: "direct" | "cartesian";
}

// The timesteps of the frames from frame `first` on, or null when the batch has none.
export function timestepsFrom(options: DecodeOptions, first: FrameIndex): readonly number[] | null {
  if (options.timesteps === null) return null;
  return options.timesteps.slice(first - options.first);
}
