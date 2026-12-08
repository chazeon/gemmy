// The BatchHeader of a decoded run: the format, its atom count and columns, the triplet its positions are in, and the
// fields its frames carry (a field is present when the decode filled it).
import { type BatchHeader, type CoordinateTriplet, type DecodedFrames } from "../read-types";

export function headerOf(
  format: string,
  atomCount: number,
  columns: readonly string[] | null,
  triplet: CoordinateTriplet,
  frames: DecodedFrames,
): BatchHeader {
  return {
    format,
    atomCount,
    columns,
    triplet,
    fields: {
      imageFlags: frames.imageFlags !== null,
      ids: frames.ids !== null,
      timesteps: frames.timesteps !== null,
      names: frames.names !== null,
      elements: frames.elements !== null,
      types: frames.types !== null,
    },
  };
}
