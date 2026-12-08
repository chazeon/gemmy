// The config history (web/src/build/session/config-history.ts) over the real config edits: one undo steps back one whole edit
// (Reset colors, Detect), undo past the opened config is refused, a commit after an undo drops the redo tail, and an
// equal commit adds nothing.
import { describe, expect, it } from "vitest";
import { parseSceneConfig, type SceneConfig } from "@/build/config/config";
import { replaceBondRules } from "@/build/config/config-edit-detection";
import { setElementColor } from "@/build/config/config-edit-elements";
import { clearColors } from "@/build/config/config-edit-scheme";
import { commit, current, HISTORY_LIMIT, historyOf, redo, undo } from "@/build/session/config-history";
import { type Edited } from "@/core/model/session";

const RED = [1, 0, 0, 1] as const;
const GREEN = [0, 1, 0, 1] as const;

function colored(): SceneConfig {
  return setElementColor(parseSceneConfig({}), "O", [...RED]);
}

// An edit that changes no rule list: the config, no rule changes.
function edited(config: SceneConfig): Edited<SceneConfig> {
  return { config, changes: [] };
}

describe("the config history", () => {
  it("opens at revision 0, the config as opened", () => {
    const opened = parseSceneConfig({});
    const history = historyOf(opened);
    expect(current(history)).toBe(opened);
    expect(undo(history)).toBe(history);
    expect(redo(history)).toBe(history);
  });

  it("Reset colors is one undo step", () => {
    const before = colored();
    const after = clearColors(before);
    expect(after.elements).toEqual({});

    const history = commit(historyOf(before), edited(after));
    expect(current(history)).toBe(after);
    const back = undo(history);
    expect(current(back)).toBe(before);
    expect(undo(back)).toBe(back);
    expect(current(redo(back))).toBe(after);
  });

  it("Detect (replaceBondRules) is one undo step", () => {
    const opened = parseSceneConfig({});
    const detected = parseSceneConfig({
      bonds: [
        { a: "O", b: "H", min: 0, max: 1.2 },
        { a: "C", b: "C", min: 1.3, max: 1.5 },
      ],
    }).bonds;
    const after = replaceBondRules(opened, detected);
    expect(after.config.bonds).toHaveLength(2);

    const history = commit(historyOf(opened), after);
    const back = undo(history);
    expect(current(back)).toBe(opened);
    expect(current(back).bonds).toHaveLength(0);
  });

  it("undo past revision 0 is refused: the same history comes back", () => {
    const history = historyOf(colored());
    expect(undo(history)).toBe(history);
    expect(redo(history)).toBe(history);
  });

  it("redo steps forward again after an undo", () => {
    const first = colored();
    const second = setElementColor(first, "O", [...GREEN]);
    const history = commit(commit(historyOf(parseSceneConfig({})), edited(first)), edited(second));
    const back = undo(history);
    expect(current(back)).toBe(first);
    expect(redo(back)).not.toBe(back);
    const forward = redo(back);
    expect(current(forward)).toBe(second);
    expect(redo(forward)).toBe(forward);
  });

  it("a commit after an undo drops the redo tail", () => {
    const opened = parseSceneConfig({});
    const first = colored();
    const second = setElementColor(first, "O", [...GREEN]);
    const third = setElementColor(opened, "H", [...GREEN]);
    const history = commit(commit(historyOf(opened), edited(first)), edited(second));
    const branched = commit(undo(history), edited(third));
    expect(redo(branched)).toBe(branched);
    expect(branched.revisions.map((revision) => revision.config)).toEqual([opened, first, third]);
    expect(current(branched)).toBe(third);
  });

  it("an equal commit adds no revision", () => {
    const history = historyOf(colored());
    const again = commit(history, edited(colored()));
    expect(again).toBe(history);
    expect(again.revisions).toHaveLength(1);
  });

  it("the history keeps at most 200 revisions, the oldest dropped", () => {
    let history = historyOf(parseSceneConfig({}));
    const configs: SceneConfig[] = [];
    for (let i = 1; i <= HISTORY_LIMIT + 5; i++) {
      const next = setElementColor(parseSceneConfig({}), "O", [i / 1000, 0, 0, 1]);
      configs.push(next);
      history = commit(history, edited(next));
    }
    expect(history.revisions).toHaveLength(HISTORY_LIMIT);
    expect(history.at).toBe(HISTORY_LIMIT - 1);
    // Revision 0 is now the oldest kept: the 6th commit, so undo stops there.
    expect(history.revisions[0]!.config).toBe(configs[5]);
    let steps = 0;
    while (undo(history) !== history) {
      history = undo(history);
      steps += 1;
    }
    expect(steps).toBe(HISTORY_LIMIT - 1);
    expect(current(history)).toBe(configs[5]);
  });
});
