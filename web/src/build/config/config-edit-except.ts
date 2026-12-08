// Part of the config edits: the shared machinery is in config-edit-draft.ts, read it first.
//
// The atoms a geometry rule leaves out (`except`, docs/design/cascade.md), for a bond, a polyhedron or a cluster rule.

import { type Edited } from "@/core/model/session";
import { type SceneConfig } from "./config";
import { editRule, type RuleAddress } from "./config-edit-draft";

// The rule's except names (labels or element symbols). No names writes no `except`.
export function setRuleExcept(config: SceneConfig, address: RuleAddress, names: string[]): Edited<SceneConfig> {
  return editRule(config, address, { except: names.length === 0 ? null : [...names] });
}
