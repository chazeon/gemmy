// The keyboard: arrows turn and tilt (with Shift they move), [ and ] spin, + - and 0 zoom and fit, t cycles the theme,
// ? opens the help, i the details card (view/page/panels.ts), and Esc closes the open popup or else lets go of the selection. W A S D Q E fly
// (view/camera/fly.ts). The arrows and [ ] are held: a tap steps, a hold keeps going (view/camera/fly.ts press). Ctrl or Cmd with Z undoes
// the shown tab's last config change, and Shift with it, or Ctrl with Y, redoes (app/shell/history-keys.ts, docs/ui.md "Undo and redo").
// Keys typed into a field, a slider, a style-panel control or a popover, keys a control has handled, and browser or system
// shortcuts, are left to the page.

import { select } from "@/app/stage/picking";
import { beginRotation, releasePivot } from "@/app/stage/pivot";
import { redoShown, undoShown } from "@/app/tab/tab-runtime";
import { STEP } from "@/core/config";
import {
  FLY,
  flying,
  type Held,
  letGo,
  type Motion,
  panMotion,
  press,
  setShiftHeld,
  turnMotion,
} from "@/view/camera/fly";
import { fit, zoom } from "@/view/camera/view";
import { closestOf } from "@/view/page/dom";
import { closeTopmost, toggleDetails } from "@/view/page/panels";
import { cycleTheme } from "@/view/page/theme";
import { playback } from "@/view/playback/model";
import { toggleHelp } from "./help";
import { historyStepOf } from "./history-keys";
import { card } from "./home";

// The shortcuts as the tooltips and the menu name them, each key one shadcn Kbd cap. The handler below takes the keys
// from its own tables (HELD_KEYS, KEY_ACTIONS); this table is the labels, so a control's tip reads its key from here.
export const SHORTCUT = {
  turnUp: ["↑"],
  turnDown: ["↓"],
  turnLeft: ["←"],
  turnRight: ["→"],
  moveUp: ["Shift", "↑"],
  moveDown: ["Shift", "↓"],
  moveLeft: ["Shift", "←"],
  moveRight: ["Shift", "→"],
  spinCounterclockwise: ["["],
  spinClockwise: ["]"],
  zoomIn: ["+"],
  zoomOut: ["−"],
  fit: ["0"],
  info: ["i"],
  theme: ["t"],
  help: ["?"],
  play: ["Space"],
  stepBack: [","],
  stepForward: ["."],
} as const;

// The keys that move the view while they are held, by key: the arrows turn (with Shift they pan) and [ ] spin.
const HELD_KEYS: Record<string, (shift: boolean) => Motion> = {
  ArrowUp: (shift) => (shift ? panMotion(0, 1) : turnMotion("x", 1)),
  ArrowDown: (shift) => (shift ? panMotion(0, -1) : turnMotion("x", -1)),
  ArrowLeft: (shift) => (shift ? panMotion(-1, 0) : turnMotion("y", 1)),
  ArrowRight: (shift) => (shift ? panMotion(1, 0) : turnMotion("y", -1)),
  "[": () => turnMotion("z", -1),
  "]": () => turnMotion("z", 1),
};
// Each other key's action; a key that shares an action (+ and =, - and _) is listed once per key.
const KEY_ACTIONS: Record<string, () => void> = {
  "+": () => zoom(STEP.zoom),
  "=": () => zoom(STEP.zoom),
  "-": () => zoom(1 / STEP.zoom),
  _: () => zoom(1 / STEP.zoom),
  "0": () => fit(),
  t: cycleTheme, // Auto → Light → Dark
};

// The held keys' presses, by key code: the key's keyup lets its press go.
const presses = new Map<string, Held>();

// The controls that keep their keys: a field, a Tweakpane row or button, a menu or a popover. Both key rules below start from it.
const TYPED_INTO =
  "input, textarea, .tp-lblv, .tp-btnv, [data-slot=dropdown-menu-content], [data-slot=popover-content]";
// Keys typed into a field, a slider (a histogram handle is a role=slider), a Tweakpane row or button, or a menu or popover, or
// that come with a browser or system modifier.
const KEYS_OF_THEIR_OWN = `${TYPED_INTO}, [role=slider]`;

// A key that a control has already handled (preventDefault) is its own, whatever its target.
function isForFieldOrShortcut(e: KeyboardEvent): boolean {
  return e.defaultPrevented || closestOf(e.target, KEYS_OF_THEIR_OWN) !== null || e.metaKey || e.ctrlKey || e.altKey;
}

// The fields the history keys leave alone: a text input (not a checkbox, radio, range or button), a textarea or an editable area,
// where the field's own undo works.
const TEXT_FIELD =
  "input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=button]):not([type=submit]), textarea, [contenteditable]";

// The controls that take Space for themselves (a press): a focused one keeps it, so Space does not also play.
const TAKES_SPACE =
  "button, a[href], [role=button], [role=menuitem], [role=radio], [role=checkbox], [role=switch], [role=option]";
// Where the player's keys are typed: a field, a Tweakpane row, a menu or a popover. A slider is not one of them, so the
// player's keys work with a slider focused (the player's own slider, or a histogram handle).
const TYPES_HERE = `${TYPED_INTO}, select, [contenteditable]`;

// With a trajectory (more than one frame), Space plays and pauses, and the comma and period keys step a frame back and
// forward, as in video players. The arrows keep turning the view (docs/ui.md, Player bar). Returns whether the key was the
// player's; it runs before the other keys, and leaves a key a control has handled, or a key typed into a field, alone.
function playbackKey(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
  if (!playback.hasTrajectory.peek()) return false;
  if (closestOf(e.target, TYPES_HERE) !== null) return false;
  if (e.key === " ") {
    if (closestOf(e.target, TAKES_SPACE) !== null) return false;
    // Holding Space repeats the key: the repeats are consumed, so a hold does not toggle at the repeat rate.
    if (!e.repeat) playback.toggle();
    return true;
  }
  if (e.key === "," || e.key === ".") {
    playback.step(e.key === "." ? 1 : -1);
    return true;
  }
  return false;
}

// A held key starts its press on its first keydown. The OS auto-repeat after it is the same press, so it is ignored. A
// turn starts its pivot rule first (app/stage/pivot.ts); a pan does not turn. Returns whether the key is one of these.
function pressHeldKey(e: KeyboardEvent): boolean {
  if (!Object.hasOwn(HELD_KEYS, e.key)) return false;
  if (!e.repeat && !presses.has(e.code)) {
    const pans = e.shiftKey && e.key.startsWith("Arrow");
    if (!pans) beginRotation();
    presses.set(e.code, press(HELD_KEYS[e.key](e.shiftKey)));
  }
  return true;
}

// Runs the shortcut for a key. Returns whether the key was one of ours (and so is not passed on to the page).
function runShortcut(e: KeyboardEvent): boolean {
  if (e.key === "?") {
    toggleHelp();
    return true;
  }
  // The card is shown over the start screen, a load in progress and a failed load: no scene is on the stage then.
  if (e.key === "i" && !e.shiftKey) {
    if (card.peek().shown) return true;
    toggleDetails();
    return true;
  }
  if (FLY[e.code]) {
    flying.add(e.code);
    return true;
  }
  if (!Object.hasOwn(KEY_ACTIONS, e.key)) return false;
  KEY_ACTIONS[e.key]();
  return true;
}

export function wireKeyboard(): void {
  // Escape is read in the capture phase, before the popups' own dismissal (Radix) runs: the open popup is the one the panel
  // table holds, and it closes first, so the selection stays. Only with no popup open does Escape clear the selection.
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape" || isForFieldOrShortcut(e)) return;
      if (!closeTopmost()) {
        select(null);
        releasePivot();
      }
    },
    { capture: true },
  );
  window.addEventListener("keydown", (e) => {
    setShiftHeld(e.shiftKey);
    const step = historyStepOf(e, closestOf(e.target, TEXT_FIELD) !== null);
    if (step !== null) {
      e.preventDefault();
      if (step === "undo") undoShown();
      else redoShown();
      return;
    }
    if (playbackKey(e)) {
      e.preventDefault();
      return;
    }
    if (isForFieldOrShortcut(e)) return;
    if (pressHeldKey(e) || runShortcut(e)) e.preventDefault();
  });
  window.addEventListener("keyup", (e) => {
    const held = presses.get(e.code);
    if (!held) return;
    letGo(held);
    presses.delete(e.code);
  });
  // Switching windows loses the key-up events: no press may stay held.
  window.addEventListener("blur", () => {
    for (const held of presses.values()) letGo(held, true);
    presses.clear();
  });
}
