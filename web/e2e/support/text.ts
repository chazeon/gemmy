// The text the page shows, as a test reads it.
import { type Page } from "@playwright/test";

// The text the page shows, as the old driver read it (innerText: hidden text does not count).
// biome-ignore lint/performance/useDomNodeTextContent: the visible text is what a test checks
export const bodyText = (page: Page): Promise<string> => page.evaluate(() => document.body.innerText);

// The alert on the start screen (the home page's message), or null when none shows.
export const alertText = (page: Page): Promise<string | null> =>
  page.evaluate(() => document.querySelector('#home [role="alert"]')?.textContent || null);
