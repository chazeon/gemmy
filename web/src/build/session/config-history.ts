// The config history of a tab: one revision per user commit, undo and redo over them. A commit
// equal by value to the current config adds nothing; a commit after an undo drops the redo tail. The history keeps at
// most HISTORY_LIMIT revisions, the oldest dropped first. Each revision keeps its config's session rule ids (rule-ids.ts),
// so undo and redo bring the ids back with the config. Pure: no DOM, no workers.

import { type SceneConfig } from "@/build/config/config";
import { sameValue } from "@/core/lib/same-value";
import {
  type ConfigHistory,
  type ConfigRevision,
  type Edited,
  type RuleChange,
  type RuleIds,
  type StyleIds,
} from "@/core/model/session";
import { applyRuleChanges, type IdSets, NO_IDS } from "./rule-ids";

export const HISTORY_LIMIT = 200;

// The history of a config as opened: that config is revision 0, and it is the one shown. Its rules take their ids in file order
// within each list (the geometry rules, then the style rules of each kind).
export function historyOf(config: SceneConfig): ConfigHistory<SceneConfig> {
  const { ids, styleIds, nextId } = applyRuleChanges(NO_IDS, openingChanges(config), 0);
  return { revisions: [{ config, ids, styleIds }], at: 0, nextId };
}

// The changes that add a config's rules, each at its own list and index: the geometry rules are the config's bonds and polyhedra,
// the style rules its bond_styles and polyhedron_styles, and a cluster list is one list.
function openingChanges(config: SceneConfig): RuleChange[] {
  const added = (list: "bonds" | "bondStyles" | "polyhedra" | "polyhedronStyles" | "clusters", count: number) =>
    Array.from({ length: count }, (_, index): RuleChange => ({ kind: "add", at: { list, index } }));
  return [
    ...added("bonds", config.bonds.length),
    ...added("bondStyles", config.bond_styles.length),
    ...added("polyhedra", config.polyhedra.length),
    ...added("polyhedronStyles", config.polyhedron_styles.length),
    ...added("clusters", config.clusters.length),
  ];
}

function shownRevision<Config>(history: ConfigHistory<Config>): ConfigRevision<Config> {
  return history.revisions[history.at]!;
}

// The config the history shows.
export function current<Config>(history: ConfigHistory<Config>): Config {
  return shownRevision(history).config;
}

// The session rule ids of the config the history shows: the document's lists, each in config order.
export function currentIds<Config>(history: ConfigHistory<Config>): RuleIds {
  return shownRevision(history).ids;
}

// The session ids of the style rules the history shows (bond_styles and polyhedron_styles).
export function currentStyleIds<Config>(history: ConfigHistory<Config>): StyleIds {
  return shownRevision(history).styleIds;
}

function canUndo<Config>(history: ConfigHistory<Config>): boolean {
  return history.at > 0;
}

function canRedo<Config>(history: ConfigHistory<Config>): boolean {
  return history.at < history.revisions.length - 1;
}

// A user commit: the config becomes the newest revision, unless it equals the shown one. Its rule ids follow the rule changes
// the edit made to the shown revision's ids (the edit's changes).
export function commit(
  history: ConfigHistory<SceneConfig>,
  { config, changes }: Edited<SceneConfig>,
): ConfigHistory<SceneConfig> {
  const shown = shownRevision(history);
  if (sameValue(config, shown.config)) return history;
  const sets: IdSets = { ids: shown.ids, styleIds: shown.styleIds };
  const { ids, styleIds, nextId } = applyRuleChanges(sets, changes, history.nextId);
  const kept = [...history.revisions.slice(0, history.at + 1), { config, ids, styleIds }];
  const revisions = kept.slice(Math.max(0, kept.length - HISTORY_LIMIT));
  return { revisions, at: revisions.length - 1, nextId };
}

// Steps back one revision; the same history when there is none before the shown one.
export function undo<Config>(history: ConfigHistory<Config>): ConfigHistory<Config> {
  if (!canUndo(history)) return history;
  return { ...history, at: history.at - 1 };
}

// Steps forward one revision; the same history when there is none after the shown one.
export function redo<Config>(history: ConfigHistory<Config>): ConfigHistory<Config> {
  if (!canRedo(history)) return history;
  return { ...history, at: history.at + 1 };
}
