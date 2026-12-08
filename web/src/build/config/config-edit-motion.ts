// Part of the config edits: the shared machinery is in config-edit-draft.ts, read it first.
//
// Motion: how bonds and polyhedra form and break in a trajectory (config.motion). Both settings are
// the schema's: the hysteresis is a fraction from 0 to 1 and the debounce is a whole number of frames, and a value outside
// them is refused at its key (config.ts motionConfig).
import { type SceneConfig } from "./config";
import { type DraftRow, editDraft } from "./config-edit-draft";

// The band by which a bond's break distance exceeds its form distance, as a fraction (0.05 is 5 %).
export function setHysteresis(config: SceneConfig, hysteresis: number): SceneConfig {
  return editMotion(config, { hysteresis });
}

// The frames a form or a break must last to count: a state change that reverses within this many frames is ignored.
export function setDebounce(config: SceneConfig, debounce: number): SceneConfig {
  return editMotion(config, { debounce });
}

// Keep centered (motion.keep_centered): each frame is moved so the main molecule's center of mass sits at the display box's
// center. Written as a choice, so it wins over the structure kind's default from then on.
export function setKeepCentered(config: SceneConfig, centered: boolean): SceneConfig {
  return editMotion(config, { keep_centered: centered });
}

function editMotion(config: SceneConfig, fields: DraftRow): SceneConfig {
  return editDraft(config, (draft) => ({ ...draft, motion: { ...draft.motion, ...fields } }));
}
