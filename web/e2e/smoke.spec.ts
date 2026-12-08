// One test: the hosted site opens, the viewer draws its scene, and the page throws no error. Waits are the locators'
// and expect's own (no sleeps): the page reveals itself with data-ready after its first tab is drawn.
import { expect } from "@playwright/test";
import { test } from "./support/test";

// The page's test hook (app/shell/test-hooks.ts): set before the page loads so the hooks are exposed.
interface TestPage {
  __gemmyTest?: boolean;
  __gemmyAtomPositions?: () => number[][];
}

test("the hosted viewer opens and draws its scene without page errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    (window as unknown as TestPage).__gemmyTest = true;
  });

  await page.goto(process.env.GEMMY_SCENE_URL ?? "");
  await expect(page.locator("html")).toHaveAttribute("data-ready", "");
  await expect
    .poll(() => page.evaluate(() => (window as unknown as TestPage).__gemmyAtomPositions?.().length ?? 0))
    .toBeGreaterThan(0);

  await expect(page).toHaveTitle(/gemmy/i);
  expect(errors).toEqual([]);
});
