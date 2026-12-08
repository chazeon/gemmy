// The dock (the Inspector) and its compile, as the viewer shows them.
import { expect, type Page } from "@playwright/test";
import { jsClick } from "./layout";

// The dock is open: on a wide page the edge tab opens it, and its style sections are drawn.
export async function openDock(page: Page): Promise<void> {
  if ((await page.locator("html").getAttribute("data-dock")) !== "open") await jsClick(page, "#inspector-tab");
  await expect(page.locator("#inspector .style-pane").first()).toBeAttached();
}

// The compile of the dock ends (the page marks the inspector while it compiles).
export async function waitCompiled(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => !document.querySelector("#inspector[data-compiling]"))).toBe(true);
}
