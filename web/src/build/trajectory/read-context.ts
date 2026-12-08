// What a read of a trajectory file depends on besides the file: built once on the page, passed whole to the worker. Frames,
// store, bake and scans come from one read of these; an edit that changes any of them reads again (the graph's readKey).
import { type BinarySetup } from "@/read/binary/steps";
import { type ReadStructureOptions } from "@/read/structure/read-prep";
import { type NormalizationChoices } from "@/read/structure/read-types";
import { type Structure } from "@/read/structure/structure";

// A binary read's start: the file's setup (read/binary/steps.ts) and frame 1's Structure, the page's own.
export interface BinaryOpen {
  setup: BinarySetup;
  first: Structure;
}

export interface ReadContext {
  // The reader options (the same ones a structure read takes, read/structure/read-prep.ts).
  readonly options: ReadStructureOptions;
  // A binary trajectory (DCD, XTC, TRR): its setup and the first frame's Structure, which the page compiled (null for a text
  // file, which the worker reads itself).
  readonly binary: BinaryOpen | null;
  // What the config says the normalizer does (normalizationChoices): the periodic axes the frames are unwrapped along, the
  // input convention, and the bond rules that link a molecule's atoms for the unwrap (the rules of the read's start).
  readonly choices: NormalizationChoices;
}
