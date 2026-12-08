import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

const root = process.cwd();
const require = createRequire(resolve("web/package.json"));
const { build } = require("esbuild");
const constants = JSON.parse(
  execFileSync(
    "uv",
    [
      "run",
      "--quiet",
      "python",
      "-c",
      "import json; from gemmy.view import render_constants, _axis_fonts; print(json.dumps([render_constants(), _axis_fonts()]))",
    ],
    { encoding: "utf-8" },
  ),
);
const temp = mkdtempSync(resolve(tmpdir(), "stage-memory-"));
const outfile = resolve(temp, "fixture.mjs");
try {
  await build({
    absWorkingDir: root,
    entryPoints: ["build/stages/memory-fixture.ts"],
    tsconfig: "web/tsconfig.json",
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
    define: {
      __CONSTANTS_JSON__: JSON.stringify(constants[0]),
      __AXIS_FONTS_JSON__: JSON.stringify(constants[1]),
    },
    plugins: [
      {
        name: "sample-stream-and-cache",
        setup(build) {
          build.onLoad({ filter: /\/(stream-stages|settled-history)\.ts$/ }, async ({ path }) => {
            const { readFile } = await import("node:fs/promises");
            let contents = await readFile(path, "utf8");
            contents = contents.replace(
              "this.limit = Math.min(placed, this.epochs.through, through);",
              "this.limit = Math.min(placed, this.epochs.through, through); globalThis.stageMemorySample?.();",
            );
            contents = contents.replace(
              "return this.bytes + bytes <= this.budget;",
              "globalThis.stageCacheSample?.(this.bytes, bytes, this.budget); return this.bytes + bytes <= this.budget;",
            );
            return { contents, loader: "ts" };
          });
        },
      },
    ],
  });
  process.stdout.write(execFileSync(process.execPath, [outfile], { encoding: "utf-8", timeout: 90_000 }));
} finally {
  rmSync(temp, { recursive: true, force: true });
}
