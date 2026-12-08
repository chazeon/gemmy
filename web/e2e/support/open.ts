// Opening the pages the specs drive on a fresh page: the hosted site with its test hooks, and the drop page of the run.
import { expect, type Page } from "@playwright/test";
import { pageUrl, siteUrl } from "../run-state";
import { COUNTERS } from "./gl-counters";
import { type TestWindow } from "./viewer-hooks";

// Each wait polls the page, which may take a moment (a compile in the page): a long deadline, as in drops.spec.ts.
const WAIT = { timeout: 30_000 };

// The hosted site with its playback hook set up, opened on a fresh page at the desktop size, once the page has revealed.
export async function openSite(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as TestWindow).__gemmyTest = true;
  });
  await page.goto(siteUrl());
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            typeof (window as TestWindow).__gemmyPlaybackState === "function" &&
            document.documentElement.dataset.mode === "wide" &&
            !document.body.classList.contains("booting"),
        ),
      WAIT,
    )
    .toBe(true);
}

// The drop page of the run (the hosted site's start page), with the test hooks and the GL counters, opened at the desktop
// size and revealed.
export async function openDropPage(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as TestWindow).__gemmyTest = true;
  });
  await page.addInitScript(COUNTERS);
  await page.goto(pageUrl("site-drop"));
  await expect(page.locator("html")).toHaveAttribute("data-mode", "wide");
  await expect(page.locator("body")).not.toHaveClass(/booting/);
}
