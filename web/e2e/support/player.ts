// The player bar's state, as the page reports it: the frames loaded, the motion state, and the readout.
import { type Page } from "@playwright/test";
import { type TestWindow } from "./viewer-hooks";

// The player's state: the frames loaded, the motion state, and the readout without its zero padding ("0123 / 4001" reads
// as "123 / 4001"): the frame, not the padding, is what the tests check.
export function playerState(page: Page): Promise<{ loaded: number; motion: string | null; readout: string | null }> {
  return page.evaluate(() => ({
    loaded: (window as TestWindow).__gemmyPlaybackState?.().loadedFrames ?? 0,
    motion: document.documentElement.dataset.motion ?? null,
    readout:
      (document.querySelector('#player-bar [data-player="readout"]')?.textContent ?? null)?.replace(/^0+(?=\d)/, "") ??
      null,
  }));
}
