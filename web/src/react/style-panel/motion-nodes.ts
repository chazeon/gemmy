// The Motion section as plain data: how bonds and polyhedra form and break in a trajectory (config.motion,
// compile/config-edit-motion.ts), under a "Bonds over time" folder. Both controls are numbers; the hysteresis is shown as a
// percentage and the debounce in whole frames. Each has its schema default, which its reset dot returns to (field-reset.ts).
import type { SceneConfig } from "../../compile/config";
import { setDebounce, setHysteresis } from "../../compile/config-edit-motion";
import { playback } from "../../playback/model";
import type { Apply } from "../../ui/style-panel-model";
import type { PaneNode } from "./pane-model";

// The hysteresis's top, in percent. It must equal MAX_TUNED_HYSTERESIS × 100 in compile/connectivity.ts, the bake's
// tuning limit, so every value the panel offers is one the bake tunes for. Keep the two equal.
export const MAX_HYSTERESIS_PERCENT = 20;
// The debounce's top, in frames: a blip longer than this is no blip, and the panel offers no more.
const MAX_DEBOUNCE_FRAMES = 20;
// The schema's defaults (compile/config.ts motionConfig): a 5 % band, and state changes that reverse within 3 frames.
const DEFAULT_HYSTERESIS_PERCENT = 5;
const DEFAULT_DEBOUNCE_FRAMES = 3;

// Loop first, then "Bonds over time": the rules of when a bond is kept in a trajectory. Its folder is open, and holds the
// two numbers.
export function motionNodes(config: SceneConfig, apply: Apply): PaneNode[] {
  return [
    // A preference of this browser, not a config key: it does not go through apply, so it is not in the config, the export
    // or the undo.
    {
      kind: "checkbox",
      label: "Loop",
      value: playback.endMode.peek() === "loop",
      commit: (loop) => playback.setEndMode(loop ? "loop" : "once"),
    },
    { kind: "folder", title: "Bonds over time", expanded: true, children: bondNodes(config, apply) },
  ];
}

function bondNodes(config: SceneConfig, apply: Apply): PaneNode[] {
  return [
    {
      kind: "number",
      label: "Hysteresis (%)",
      value: Math.round(config.motion.hysteresis * 100),
      min: 0,
      max: MAX_HYSTERESIS_PERCENT,
      step: 1,
      default: DEFAULT_HYSTERESIS_PERCENT,
      commit: (percent) => apply(() => setHysteresis(config, percent / 100)),
    },
    {
      kind: "number",
      label: "Ignore blips",
      unit: "frames",
      value: config.motion.debounce,
      min: 0,
      max: MAX_DEBOUNCE_FRAMES,
      step: 1,
      default: DEFAULT_DEBOUNCE_FRAMES,
      commit: (frames) => apply(() => setDebounce(config, frames)),
    },
  ];
}
