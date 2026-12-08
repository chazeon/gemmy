// Edits of a scene config: the style panel's way to change a config (docs/archive/stage6-panel.md, section 1). Each edit is a
// plain function that returns a new config and never changes its input. Its result goes through the schema, so a config
// an edit returns is one Python accepts. A refused edit throws ConfigError with the key path of the problem, which the
// panel shows. Edits work on the config's file form (configToData), so the schema fills the defaults and the key paths
// are the ones the user wrote (`bonds.0.max`, not `bonds.0.max_distance`).
//
// This file is the machinery the concept files share: the file form the edits change (Draft), the rule lists and their
// index checks, and the helpers that write a changed draft back through the schema. The concept files are
// config-edit-elements, -labels, -bonds, -polyhedra, -clusters, -except, -detection, -cell and -motion.
//
// A rule edit also says which rule it added, removed or moved (RuleChange). It returns the config with those changes (Edited), so
// the history keeps each rule's session id with the config; the panel and the runtime pass the pair along.
import { type Edited, type RuleChange, type RuleKind, type RuleSlot } from "@/core/model/session";
import { parseSceneConfig, type SceneConfig } from "./config";
import { ConfigError } from "./config-errors";
import { configToData } from "./config-export";

// A config in its file form (configToData): plain rows under the names the file uses (min and max, cells). An edit
// changes a copy of it, and the schema reads the copy back, so the defaults are filled and any error names its key.
interface CellDraft {
  periodic?: boolean[];
  box: DraftRow;
  [key: string]: unknown;
}

export interface Draft {
  elements: Record<string, DraftRow>;
  element_styles: Record<string, DraftRow>;
  cells: CellDraft;
  bonds: DraftRow[];
  polyhedra: DraftRow[];
  clusters: DraftRow[];
  motion: DraftRow;
  labels: { elements: DraftRow; [key: string]: unknown };
  [key: string]: unknown;
}

export type DraftRow = Record<string, unknown>;

export function editDraft(config: SceneConfig, change: (draft: Draft) => Draft): SceneConfig {
  return editWithChanges(config, (draft) => ({ draft: change(draft), changes: [] })).config;
}

// An edit that changes rule rows: `changes` names the rows it added, removed or moved, in the order it applied them.
export function editWithChanges(
  config: SceneConfig,
  change: (draft: Draft) => { draft: Draft; changes: RuleChange[] },
): Edited<SceneConfig> {
  // The file form leaves out an empty element_styles table; the edits read it as empty.
  const draft = { element_styles: {}, ...configToData(config) } as Draft;
  const edited = change(draft);
  return { config: parseSceneConfig(edited.draft), changes: edited.changes };
}

// A rule's address: its list and its index there. The one type for a row lookup, a check, a movement and a removal.
export interface RuleAddress {
  readonly list: RuleKind;
  readonly index: number;
}

// A rule's distance window: its min and max, as the file writes them (min_distance and max_distance in the config).
export interface DistanceWindow {
  readonly min: number;
  readonly max: number;
}

export function editRule(config: SceneConfig, address: RuleAddress, fields: DraftRow): Edited<SceneConfig> {
  return editWithChanges(config, (draft) => {
    const { list } = address;
    const before = draft[list];
    const rows = changeRow(before, address, (row) => ({ ...row, ...fields }));
    return { draft: { ...draft, [list]: rows }, changes: movesOf(address, before, rows) };
  });
}

export function addRule(config: SceneConfig, list: RuleKind, row: DraftRow): Edited<SceneConfig> {
  return editWithChanges(config, (draft) => {
    const rows = [...draft[list], row];
    const at = slotOf({ list, index: rows.length - 1 }, rows);
    return { draft: { ...draft, [list]: rows }, changes: [{ kind: "add", at }] };
  });
}

export function removeRule(config: SceneConfig, address: RuleAddress): Edited<SceneConfig> {
  return editWithChanges(config, (draft) => {
    const { list, index } = address;
    checkRuleIndex(draft[list], address);
    const at = slotOf(address, draft[list]);
    const rows = draft[list].filter((_row, position) => position !== index);
    return { draft: { ...draft, [list]: rows }, changes: [{ kind: "remove", at }] };
  });
}

// The move a changed row makes: a window that a style rule gains (or loses) moves it to the other list of its kind.
function movesOf(address: RuleAddress, before: DraftRow[], after: DraftRow[]): RuleChange[] {
  const from = slotOf(address, before);
  const to = slotOf(address, after);
  if (from.list === to.list && from.index === to.index) return [];
  return [{ kind: "move", from, to }];
}

// The slot of a row of a draft list: a bond or polyhedron row with a window is a geometry rule, at its place among the window rows;
// without one it is a style rule, at its place among the style rows (config-export.ts ruleList writes the window rows first, in
// their order). A cluster row is in the one list, at its own index. The rows are counted in the order they have, so a row
// that an edit has just moved between the two parts is counted in its new part.
function slotOf(address: RuleAddress, rows: DraftRow[]): RuleSlot {
  const { list, index } = address;
  if (list === "clusters") return { list, index };
  const windowed = (row: DraftRow) => row.min !== undefined && row.min !== null;
  const before = rows.slice(0, index);
  if (windowed(rows[index]!)) return { list, index: before.filter(windowed).length };
  const styles = list === "bonds" ? "bondStyles" : "polyhedronStyles";
  return { list: styles, index: before.filter((row) => !windowed(row)).length };
}

// The rows with the one at `index` changed; the others keep their place.
export function changeRow(rows: DraftRow[], address: RuleAddress, change: (row: DraftRow) => DraftRow): DraftRow[] {
  checkRuleIndex(rows, address);
  return rows.map((row, position) => (position === address.index ? change(row) : row));
}

function checkRuleIndex(rows: DraftRow[], { list, index }: RuleAddress): void {
  if (!Number.isInteger(index) || index < 0 || index >= rows.length) {
    throw new ConfigError(
      `${list}.${index}: there is no rule at this index (the config has ${rows.length} in ${list})`,
    );
  }
}

export function ruleFieldPath(list: RuleKind, index: number, field: string): string {
  return `${list}.${index}.${field}`;
}

// The schema takes any float radius. A negative one has no meaning, so the edit refuses it with the key of the radius.
export function requireRadius(radius: number, path: string): void {
  if (!Number.isFinite(radius) || radius < 0) {
    throw new ConfigError(`${path}: Input should be a finite number greater than or equal to 0`);
  }
}
