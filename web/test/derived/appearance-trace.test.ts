import { afterEach, expect, it, vi } from "vitest";
import { canvasFrame, drawnFrame, focus, installingFrame, maskedFrame } from "../../e2e/support/edit-trace";

afterEach(() => vi.restoreAllMocks());

it("records each eye's draw on the installed geometry revision", () => {
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  const store = {};
  for (let i = 0; i < 2; i++) {
    maskedFrame(store, 1, 2, 5, performance.now());
    drawnFrame(store, 4, performance.now());
    drawnFrame(store, 5, performance.now());
    drawnFrame(store, 5, performance.now());
    canvasFrame(performance.now(), performance.now());
  }

  const records = log.mock.calls.map(([message]) => JSON.parse(message.slice("GEMMY_FOCUS_EDIT ".length)));
  expect(records.map(({ phase }) => phase)).toEqual([
    "visibility-mask",
    "first-draw",
    "canvas-render",
    "visibility-mask",
    "first-draw",
    "canvas-render",
  ]);
  expect(records.every(({ frame, revision }) => frame === 5 && revision === 2)).toBe(true);
  expect(new Set(records.map(({ id }) => id)).size).toBe(2);
});

it("keeps a pending geometry trace when an eye changes on the same store", () => {
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  const store = {};
  const trace = focus(1, 2, 5);
  installingFrame(store, trace, 1);
  maskedFrame(store, 1, 2, 5, performance.now());
  drawnFrame(store, 5, performance.now());
  canvasFrame(performance.now(), performance.now());
  const draws = log.mock.calls
    .map(([message]) => JSON.parse(message.slice("GEMMY_FOCUS_EDIT ".length)))
    .filter(({ phase }) => phase === "first-draw");
  expect(draws.map(({ id }) => id)).toEqual([trace.id, trace.id + 1]);
});
