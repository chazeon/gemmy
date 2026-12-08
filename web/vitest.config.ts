import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// The page's two build-time constants (src/core/config.ts reads them at import). Their one source is Python (gemmy.view's
// render_constants and _axis_fonts, the values the viewer build embeds), read once per run and defined as globals.
const root = fileURLToPath(new URL("..", import.meta.url));
const PAGE_SCRIPT =
  "import json; from gemmy.view import _axis_fonts, render_constants; " +
  "print(json.dumps({'constants': render_constants(), 'fonts': _axis_fonts()}))";
const page = JSON.parse(
  execFileSync("uv", ["run", "--quiet", "python", "-c", PAGE_SCRIPT], { cwd: root, encoding: "utf-8" }),
);

// GEMMY_COVERAGE=1 adds V8 coverage of web/src (istanbul JSON, the input of the merged report, docs/testing.md
// "Coverage"). Unset, the suite runs without coverage, as before.
const coverage = process.env.GEMMY_COVERAGE === "1";

// The viewer's Vitest suite (docs/plans/release-2.md D9): the TypeScript modules under web/src run in-process, so a test
// imports them directly. The "@/" alias is tsconfig's `paths` entry, and the tests need no DOM or setup file.
export default defineConfig({
  define: {
    __CONSTANTS_JSON__: JSON.stringify(page.constants),
    __AXIS_FONTS_JSON__: JSON.stringify(page.fonts),
  },
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    include: ["test/**/*.test.ts"],
    // quickhull3d's dist imports "./QuickHull" with no extension, which Node's ESM loader rejects; Vite transforms it.
    server: { deps: { inline: ["quickhull3d"] } },
    ...(coverage
      ? {
          coverage: {
            enabled: true,
            provider: "v8",
            include: ["src/**/*.{ts,tsx}"],
            reporter: ["json"],
            reportsDirectory: "coverage/vitest",
          },
        }
      : {}),
  },
});
