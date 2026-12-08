// Reads and waits on the page by expression: the page evaluates the expression, and a wait polls until it holds.
import { type ElementHandle, expect, type Page } from "@playwright/test";

// Reads a value the page holds, by the expression the page evaluates.
export function read<T>(page: Page, expression: string): Promise<T> {
  return page.evaluate(expression) as Promise<T>;
}

// Waits until the expression holds in the page: the check is retried until it does.
export async function until(page: Page, expression: string, what: string): Promise<void> {
  await expect.poll(() => read<boolean>(page, `!!(${expression})`), { message: what }).toBe(true);
}

// A mouse click on the element the expression finds: Playwright scrolls it into view, waits for it to be stable and clicks.
export async function clickOn(page: Page, expression: string): Promise<void> {
  const element = (await page.evaluateHandle(`(${expression})`)).asElement() as ElementHandle<Element> | null;
  if (element === null) throw new Error(`no element for ${expression}`);
  await element.click();
}
