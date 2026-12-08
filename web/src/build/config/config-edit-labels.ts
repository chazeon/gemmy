// Part of the config edits: the shared machinery is in config-edit-draft.ts, read it first.
//
// Labels: the element a label stands for, written to `labels.elements` (label -> element symbol).
import { type SceneConfig } from "./config";
import { editDraft } from "./config-edit-draft";

// The label takes this element. Its color and radius follow the element's from then on (the element's style, else the scheme's).
export function setLabelElement(config: SceneConfig, label: string, element: string): SceneConfig {
  return editDraft(config, (draft) => ({
    ...draft,
    labels: { ...draft.labels, elements: { ...draft.labels.elements, [label]: element } },
  }));
}
