// The SVG export's state, read through the page's svgExport hook (web/src/app/shell/test-hooks.ts): the export draws the same
// paths and objects the document holds, so the tests read that state rather than the document's text.
import { type Page } from "@playwright/test";
import { type SvgExport, type TestWindow } from "./viewer-hooks";

// The export the page would write now: its path count, its display box and triad flags, and its objects with their colors.
export function svgObjects(page: Page): Promise<SvgExport> {
  return page.evaluate(() => {
    const hook = (window as TestWindow).__gemmySvg;
    if (hook === undefined) throw new Error("the page has no SVG hook: it is not a test page");
    return hook();
  });
}
