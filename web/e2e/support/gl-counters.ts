// The WebGL draw counters of the browser suite: the clear and draw calls a page makes, counted as the old driver (deleted, git history)
// counted them (its HOOK). No product hook exposes them, so each page gets the counters from an init script (test code only).
// A step's draws are the change of the counters across it (golden.ts); settle waits until the page stops drawing.
import { expect, type Page } from "@playwright/test";

// Installed before a page loads: window.__gl counts the clear calls and the draw calls. An instanced draw counts its instances
// since the last color clear, so after a frame they are the frame's instances. A depth-only clear does not start a frame.
export const COUNTERS = `(() => {
  window.__gl = { clear: 0, draw: 0, instances: 0 };
  const proto = WebGL2RenderingContext.prototype;
  const clear = proto.clear;
  proto.clear = function (...args) {
    window.__gl.clear++;
    if (args[0] & 0x4000) window.__gl.instances = 0;
    return clear.apply(this, args);
  };
  const instanced = (name, instancesArgument) => {
    const original = proto[name];
    proto[name] = function (...args) {
      window.__gl.draw++;
      window.__gl.instances += args[instancesArgument];
      return original.apply(this, args);
    };
  };
  instanced("drawElementsInstanced", 4);
  instanced("drawArraysInstanced", 3);
  for (const name of ["drawElements", "drawArrays"]) {
    const original = proto[name];
    proto[name] = function (...args) {
      window.__gl.draw++;
      return original.apply(this, args);
    };
  }
})();`;

export interface Counts {
  clear: number;
  draw: number;
}

// The counters as the golden steps record them.
export async function glCounts(page: Page): Promise<Counts> {
  return page.evaluate(() => {
    const { clear, draw } = (window as unknown as { __gl: Counts }).__gl;
    return { clear, draw };
  });
}

// Waits until the page stops drawing: the counters hold still between two reads 200 ms apart (the driver's QUIET_MS, with its
// 15 s limit).
export async function settle(page: Page): Promise<void> {
  let last = "";
  await expect
    .poll(
      async () => {
        const now = JSON.stringify(await glCounts(page));
        const quiet = now === last;
        last = now;
        return quiet;
      },
      { intervals: [200], timeout: 15_000 },
    )
    .toBe(true);
}
