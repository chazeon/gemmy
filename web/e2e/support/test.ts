// The Playwright test object the specs use (docs/testing.md "Coverage"). Without GEMMY_COVERAGE=1 it is Playwright's own
// test: the fixtures only hand their objects on. With it, every context of a test is covered (its pages and their
// workers, coverage.ts): the default one, and each one a test makes with browser.newContext. The entries are written
// when the test ends, before its browser closes.
import { test as base } from "@playwright/test";
import { TestCoverage } from "./coverage";
import { COVERAGE_ENABLED } from "./coverage-flag";

export const test = base.extend<{ coverage: TestCoverage }>({
  // One per test. The browser is shared by a worker's tests, so its newContext is wrapped for this test only and put
  // back when the test ends.
  coverage: [
    async ({ browser }, use, testInfo) => {
      const coverage = new TestCoverage();
      if (!COVERAGE_ENABLED) {
        await use(coverage);
        return;
      }
      const newContext = browser.newContext.bind(browser);
      browser.newContext = async (options) => {
        const context = await newContext(options);
        await coverage.trackContext(context);
        return context;
      };
      try {
        await use(coverage);
        await coverage.finish(testInfo);
      } finally {
        browser.newContext = newContext;
      }
    },
    { auto: true },
  ],
  context: async ({ context, coverage }, use) => {
    if (COVERAGE_ENABLED) await coverage.trackContext(context);
    await use(context);
  },
});
