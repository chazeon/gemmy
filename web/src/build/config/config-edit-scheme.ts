// Part of the config edits: the shared machinery is in config-edit-draft.ts, read it first.
//
// The color schemes: the `scheme` table (which scheme the atoms take, how bonds are colored), and the one action that
// returns every color the reader wrote to the scheme.
import { type SceneConfig } from "./config";
import { type DraftRow, editDraft } from "./config-edit-draft";

// The scheme the atoms take: "auto" or a scheme id. A scheme change writes this and nothing else.
export function setSchemeAtoms(config: SceneConfig, atoms: string): SceneConfig {
  return editScheme(config, { atoms });
}

// How bonds are colored: "atoms" (two halves in the end atoms' colors), "gray" or "white".
export function setSchemeBonds(config: SceneConfig, bonds: SceneConfig["scheme"]["bonds"]): SceneConfig {
  return editScheme(config, { bonds });
}

function editScheme(config: SceneConfig, fields: DraftRow): SceneConfig {
  return editDraft(config, (draft) => ({ ...draft, scheme: { ...(draft.scheme as DraftRow | undefined), ...fields } }));
}

// The table without any color: an entry left with no field goes with it.
function withoutColors(table: Record<string, DraftRow>): Record<string, DraftRow> {
  return Object.fromEntries(
    Object.entries(table).flatMap(([key, entry]) => {
      const { color: _color, ...rest } = entry;
      return Object.keys(rest).length === 0 ? [] : [[key, rest]];
    }),
  );
}

// Reset colors to scheme: every color leaves `element_styles`, `elements` and the bond and shape rules (polyhedra and
// clusters), so atoms, bonds and shapes follow the scheme again. One edit, so one undo restores them.
export function clearColors(config: SceneConfig): SceneConfig {
  return editDraft(config, (draft) => ({
    ...draft,
    elements: withoutColors(draft.elements),
    element_styles: withoutColors(draft.element_styles),
    bonds: draft.bonds.map(({ color: _bond, ...rule }) => rule),
    polyhedra: draft.polyhedra.map(({ color: _polyhedron, ...rule }) => rule),
    clusters: draft.clusters.map(({ color: _cluster, ...rule }) => rule),
  }));
}
