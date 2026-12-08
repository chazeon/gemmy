// What a read asks the card. A read that needs an answer throws a Needs that
// carries a NeedsInput: the tab's read node fails with it (app/tab/read-graph.ts) and this value holds what the card
// draws. A types question holds its paused read (`paused`) and `resume`, which the node keeps: the next read is `resume` with
// the answers, and the file is not read again. A format or label-elements answer is set and the read runs again from it. The
// prompts (what the forms in react/ draw) are the questions with the file's size and format name and the callbacks that
// answer or decline.

import { Needs } from "@/core/graph/spec";
import { type Scene } from "@/core/model/scene";
import { type Answers, type InputNeed } from "@/core/model/session";
import { type TypeMap, type TypePreset, type TypeSignature } from "@/core/model/trajectory";
import { type TypesPause } from "@/read/structure/head";
import { type LabelCount } from "@/read/structure/label-elements";
import { chemfilesReaderFor, formatLabel as labelOfFormat, readerFor } from "@/read/structure/readers";
import { type StructureModel } from "./structure-model";
import { type TrajectoryRequest } from "./trajectory-request";

// What a structure's compile left for the page to say: a saved map that was used (the message line offers Undo), and a map the
// user gave that read (it is kept as a preset, once the tab is shown).
export interface AppliedMap {
  preset: string;
  fileName: string;
}
export interface LearnedMap {
  fileName: string;
  signature: TypeSignature;
  types: TypeMap;
}

// A paused read's continuation: the load's rest, run with the answers and the signal of the run that resumes it.
export type Resume = (answers: Answers, signal: AbortSignal) => Promise<Loaded>;

// A loaded scene and the title it is shown under (a gist's title is its file, which only the load knows). A structure
// also has its model, and the notes its load raised.
export interface Loaded {
  doc: Scene;
  name: string;
  model?: StructureModel;
  warnings?: string[];
  applied?: AppliedMap;
  learned?: LearnedMap;
  trajectory?: TrajectoryRequest;
  // A live scene's served version, the one it was read at (app/shell/show-tab.ts stamps it on the stage when the load succeeds).
  version?: string | null;
}

// The question a read asks. `fileName` is the file the question is about (a binary trajectory's types are its topology's). A
// types question holds the unresolved types, the presets that match and the census of the frame read; a map that does not read
// is the question again, with `error` and `draft` for the form.
export type NeedsInput = { readonly fileName: string } & (
  | {
      readonly need: "types";
      readonly unresolved: number[];
      readonly suggested: TypePreset[];
      readonly counts: Readonly<Record<number, number>>;
      readonly framed: boolean;
      readonly draft?: TypeMap;
      readonly error?: string;
      readonly paused?: TypesPause;
      // The rest of the load with the answers (their types): it reads no file again.
      readonly resume?: Resume;
    }
  | {
      readonly need: "format";
      // The format the file's head points to (null when it says nothing), and the format the user chose when that one did not read.
      readonly guess: string | null;
      readonly chosen: string | null;
      readonly error?: string;
    }
  | {
      readonly need: "label-elements";
      readonly labels: LabelCount[];
    }
);

// A read that needs an answer throws it: the read node fails with the question (app/tab/read-graph.ts).
export function needInput(question: NeedsInput): never {
  throw new Needs(question.need, question);
}

// The name the card shows for a file's format: the one the user chose, else the one its name takes.
export function formatNameOf(chosen: string | undefined, fileName: string): string | undefined {
  if (chosen !== undefined) return labelOfFormat(chosen);
  return (readerFor(fileName) ?? chemfilesReaderFor(fileName))?.label;
}

// What a form draws for the question of `N`: the question, the file's size in bytes (when the page has the file), the
// format's name, and `apply` with the answer, or `cancel`.
type Prompt<N extends InputNeed, Answer> = Omit<Extract<NeedsInput, { need: N }>, "paused" | "resume"> & {
  size?: number;
  format?: string;
  apply(answer: Answer): void;
  cancel(): void;
};

export type TypePrompt = Prompt<"types", TypeMap>;
export type FormatPrompt = Prompt<"format", string>;
export type LabelsPrompt = Prompt<"label-elements", Record<string, string>>;
export type CardPrompt = TypePrompt | FormatPrompt | LabelsPrompt;
