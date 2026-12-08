import { execFileSync } from "node:child_process";
import { copyFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "../../../web/node_modules/esbuild/lib/main.js";

const here = fileURLToPath(new URL(".", import.meta.url));
const python = fileURLToPath(new URL("../../../.venv/bin/python", import.meta.url));
const constants = execFileSync(python, ["-c", "import json; from gemmy.view import render_constants; print(json.dumps(render_constants()))"], { encoding: "utf8" });
await build({
  entryPoints: [`${here}compare.ts`],
  nodePaths: [fileURLToPath(new URL("../../../web/node_modules", import.meta.url))],
  outfile: `${here}compare.js`,
  bundle: true,
  format: "esm",
  target: "es2022",
  define: { __CONSTANTS_JSON__: constants, __AXIS_FONTS_JSON__: "{}" },
});
await copyFile(new URL("../../../web/style.css", import.meta.url), new URL("viewer.css", import.meta.url));
