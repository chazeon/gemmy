// The undo and redo keys (web/src/app/shell/history-keys.ts, docs/ui.md "Undo and redo"): Ctrl or Cmd with Z undoes, Shift with it
// redoes, Ctrl with Y redoes; a key in a text field, a key a control handled, an Alt chord and other keys are not history keys.
import { describe, expect, it } from "vitest";
import { type HistoryKey, historyStepOf } from "@/app/shell/history-keys";

function press(over: Partial<HistoryKey> & { key: string }): HistoryKey {
  return { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, defaultPrevented: false, ...over };
}

describe("the undo and redo keys", () => {
  it("Ctrl or Cmd with Z undoes", () => {
    expect(historyStepOf(press({ key: "z", ctrlKey: true }), false)).toBe("undo");
    expect(historyStepOf(press({ key: "z", metaKey: true }), false)).toBe("undo");
  });

  it("Shift with Ctrl or Cmd and Z redoes, whatever case the key comes in", () => {
    expect(historyStepOf(press({ key: "Z", ctrlKey: true, shiftKey: true }), false)).toBe("redo");
    expect(historyStepOf(press({ key: "z", metaKey: true, shiftKey: true }), false)).toBe("redo");
  });

  it("Ctrl with Y redoes, and Cmd with Y is not a history key", () => {
    expect(historyStepOf(press({ key: "y", ctrlKey: true }), false)).toBe("redo");
    expect(historyStepOf(press({ key: "y", metaKey: true }), false)).toBeNull();
  });

  it("the chord is ignored while a text field has the focus", () => {
    expect(historyStepOf(press({ key: "z", ctrlKey: true }), true)).toBeNull();
    expect(historyStepOf(press({ key: "z", metaKey: true, shiftKey: true }), true)).toBeNull();
    expect(historyStepOf(press({ key: "y", ctrlKey: true }), true)).toBeNull();
  });

  it("a key a control handled, an Alt chord, and the plain keys are not history keys", () => {
    expect(historyStepOf(press({ key: "z", ctrlKey: true, defaultPrevented: true }), false)).toBeNull();
    expect(historyStepOf(press({ key: "z", ctrlKey: true, altKey: true }), false)).toBeNull();
    expect(historyStepOf(press({ key: "z" }), false)).toBeNull();
    expect(historyStepOf(press({ key: "x", ctrlKey: true }), false)).toBeNull();
  });
});
