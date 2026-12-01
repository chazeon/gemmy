// What a structure may ask of the card before it opens: the elements of its labels that have none (a PDB or GRO atom whose
// name and element column name no element). LabelsNeeded says which labels, with their atom counts; LabelsPrompt is what
// the card draws (react/labels-form.tsx). Open is never blocked: a label left without an element is drawn as unknown.
import type { LabelCount } from "../structure/label-elements";

export class LabelsNeeded extends Error {
  constructor(
    readonly fileName: string,
    readonly labels: LabelCount[],
  ) {
    super(`${fileName}: the labels ${labels.map((entry) => entry.label).join(", ")} have no element`);
  }
}

export interface LabelsPrompt {
  fileName: string;
  // The file's size in bytes, when the page has the file; the format's name in the readers table.
  size?: number;
  format?: string;
  labels: LabelCount[];
  // Opens the file with these picks (label to element symbol); a label with no pick is left out.
  apply(elements: Record<string, string>): void;
  cancel(): void;
}
