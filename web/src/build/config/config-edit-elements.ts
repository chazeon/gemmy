// Part of the config edits: the shared machinery is in config-edit-draft.ts, read it first.
//
// Elements, by key: a key is a species label, the label's own entry in `elements`.

import { type Color } from "@/core/model/ids";
import { type SceneConfig } from "./config";
import { type Draft, type DraftRow, editDraft, requireRadius } from "./config-edit-draft";

export function setElementVisible(config: SceneConfig, key: string, visible: boolean): SceneConfig {
  return editElement(config, key, { visible });
}

export function setElementColor(config: SceneConfig, key: string, color: Color): SceneConfig {
  return editElement(config, key, { color: [...color] });
}

export function setElementRadius(config: SceneConfig, key: string, radius: number): SceneConfig {
  requireRadius(radius, `elements.${key}.radius`);
  return editElement(config, key, { radius });
}

// The labels all take this visibility (the eye of an element folder), in one edit.
export function setLabelsVisible(config: SceneConfig, keys: readonly string[], visible: boolean): SceneConfig {
  return editDraft(config, (draft) => {
    const elements = { ...draft.elements };
    for (const key of keys) elements[key] = { ...elementBase(draft, key), visible };
    return { ...draft, elements };
  });
}

// The label gives up its own value of a field (a reset), so the field follows its element again. An entry left with no
// field goes with it.
export function clearLabelField(config: SceneConfig, key: string, field: "color" | "radius"): SceneConfig {
  return editDraft(config, (draft) => {
    const { [field]: _own, ...rest } = elementBase(draft, key);
    const { [key]: _entry, ...others } = draft.elements;
    return { ...draft, elements: Object.keys(rest).length === 0 ? others : { ...others, [key]: rest } };
  });
}

// An edit sets the fields it names in the key's own entry (a new entry holds only those), so the other fields stay with the
// layers styleOf reads after the entry: the element's style, the scheme's, then "default".
function editElement(config: SceneConfig, key: string, fields: DraftRow): SceneConfig {
  return editDraft(config, (draft) => ({
    ...draft,
    elements: { ...draft.elements, [key]: { ...elementBase(draft, key), ...fields } },
  }));
}

// The entry a key has, or nothing.
function elementBase(draft: Draft, key: string): DraftRow {
  return Object.hasOwn(draft.elements, key) ? draft.elements[key] : {};
}
