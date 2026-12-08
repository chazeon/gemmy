// Part of the config edits: the shared machinery is in config-edit-draft.ts, read it first.
//
// Element styles: the style of every label of an element, written to `element_styles` (keyed by element symbol). A label that
// sets the same field in `elements` keeps its own (style-resolve.ts styleOf).

import { type Color } from "@/core/model/ids";
import { type SceneConfig } from "./config";
import { type DraftRow, editDraft, requireRadius } from "./config-edit-draft";

export function setElementStyleColor(config: SceneConfig, element: string, color: Color): SceneConfig {
  return editElementStyle(config, element, { color: [...color] });
}

export function setElementStyleRadius(config: SceneConfig, element: string, radius: number): SceneConfig {
  requireRadius(radius, `element_styles.${element}.radius`);
  return editElementStyle(config, element, { radius });
}

// The element's style gives up its own value of a field (a reset), so the field follows the scheme again. An entry left with no
// field goes with it.
export function clearElementStyleField(config: SceneConfig, element: string, field: "color" | "radius"): SceneConfig {
  return editDraft(config, (draft) => {
    const { [field]: _own, ...rest } = draft.element_styles[element] ?? {};
    const { [element]: _entry, ...others } = draft.element_styles;
    return { ...draft, element_styles: Object.keys(rest).length === 0 ? others : { ...others, [element]: rest } };
  });
}

export function setElementStyleVisible(config: SceneConfig, element: string, visible: boolean): SceneConfig {
  return editElementStyle(config, element, { visible });
}

// An element's style with the given fields set; its other fields stay as they are.
function editElementStyle(config: SceneConfig, element: string, fields: DraftRow): SceneConfig {
  return editDraft(config, (draft) => {
    const styles = draft.element_styles;
    return { ...draft, element_styles: { ...styles, [element]: { ...styles[element], ...fields } } };
  });
}
