"""The compile-side TypeScript (web/src/read/structure, web/src/build/compile, web/src/build/trajectory,
web/src/build/motion, web/src/core/geom) run in node for the parity tests.

A test module names the entry it needs, `bundle = ts_entry("compile")`: `web/test/entries/compile.ts` is bundled with
esbuild's JS API, once per entry and registry in each test process. An entry holds the TypeScript of one area and the
helpers its tests call; the vendored fastatoms is bundled in when the entry reaches the structure reader (its glue is
handed to `init()` by the reader, so no dynamic import of the wasm file runs).

`bundle.run(jobs)` sends a list of jobs to one node process and returns one result per job, in order. A job is
`{"fn": <export name>, "args": [...]}`: the named export of the bundle is called with the arguments, and its value is
returned as JSON. A job that throws returns `{"error": message, "type": error class name}` and does not stop the batch.
A value may hold null (a Python None, such as `ref: null`). The runner rejects what JSON would silently change: an
undefined value, a non-finite number and a typed array. It reports each such job as an error that names the path.
Callers skip when `available()` is false (node or web/node_modules missing).
"""

from __future__ import annotations

import atexit
import functools
import json
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any

from gemmy.view import _axis_fonts, render_constants
from node_coverage import bundle_file, node_env, sourcemap

WEB = Path(__file__).resolve().parents[1] / "web"
ESBUILD_PACKAGE = WEB / "node_modules" / "esbuild" / "package.json"
TIMEOUT_SECONDS = 60

# Bundles the entry (the vendored fastatoms included). The last argument is the source map setting ("inline" or "none").
BUNDLER = r"""
import { createRequire } from "node:module";
const [web, entry, out, registry, mapping] = process.argv.slice(2);
const { build } = createRequire(web + "/package.json")("esbuild");
// A registry given (a test's own list of color schemes) stands in for the shipped one wherever the page imports it.
const useRegistry = {
  name: "registry-override",
  setup(build) {
    build.onResolve({ filter: /\/schemes\/registry$/ }, () => ({ path: registry }));
  },
};
await build({
  entryPoints: [entry],
  bundle: true,
  format: "esm",
  plugins: registry ? [useRegistry] : [],
  // The browser build of each package (debug, through quickhull3d, has a node build that requires "tty"), as the page
  // bundles it. The node: builtins stay external; the fastatoms glue detects its environment when it runs in node.
  platform: "browser",
  external: ["node:*"],
  sourcemap: mapping === "inline" ? "inline" : false,
  outfile: out,
  logLevel: "warning",
});
"""

# Reads the jobs from stdin, calls each named export and prints the results, one JSON array.
RUNNER = r"""
const lib = await import(process.argv[2]);
if (lib.initStructureReader) await lib.initStructureReader();
let input = "";
for await (const chunk of process.stdin) input += chunk;

// JSON writes undefined as nothing and NaN or Infinity as null, so a value that would change on the way is an error,
// named by its path. A null is a real null and passes.
function checkJson(value, path) {
  if (value === undefined) throw new Error(`undefined at ${path}`);
  if (typeof value === "number" && !Number.isFinite(value)) throw new Error(`non-finite number ${value} at ${path}`);
  if (ArrayBuffer.isView(value)) throw new Error(`typed array at ${path}; return a plain array`);
  if (Array.isArray(value)) value.forEach((item, k) => checkJson(item, `${path}[${k}]`));
  else if (value !== null && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) checkJson(item, `${path}.${key}`);
  }
  return value;
}

// A job may be async (the page's gunzip is), so each one is awaited in turn.
const results = [];
for (const [index, job] of JSON.parse(input).entries()) {
  try {
    const value = await lib[job.fn](...job.args);
    results.push({ ok: checkJson(value, `job ${index} (${job.fn})`) });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    results.push({ error: message, type: error?.constructor?.name ?? "unknown" });
  }
}
process.stdout.write(JSON.stringify(results));
"""


def available() -> bool:
    return shutil.which("node") is not None and ESBUILD_PACKAGE.exists()


ENTRIES = WEB / "test" / "entries"


def _entry_file(name: str) -> Path:
    return ENTRIES / f"{name}.ts"


@functools.cache
def _bundle(name: str, registry: str = "") -> tuple[Path, Path]:
    """The bundled entry and the runner, written once per test process, entry and registry; returns the runner and the
    bundle (under coverage, the bundle is kept in web/coverage/bridge-bundles with its source map)."""
    scratch = Path(tempfile.mkdtemp(prefix=f"gemmy-ts-{name}-"))
    atexit.register(shutil.rmtree, scratch, ignore_errors=True)
    bundler = scratch / "bundle.mjs"
    bundler.write_text(BUNDLER, encoding="utf-8")
    entry = _entry_file(name)
    bundled = bundle_file("compile.mjs", scratch)
    args = ["node", str(bundler), str(WEB), str(entry), str(bundled), registry, sourcemap()]
    subprocess.run(args, check=True, timeout=TIMEOUT_SECONDS)
    # The viewer's build-time constants (web/src/core/config.ts, the axis fonts), filled in as the viewer bundle fills
    # them.
    text = bundled.read_text(encoding="utf-8").replace("__CONSTANTS_JSON__", json.dumps(render_constants()))
    bundled.write_text(text.replace("__AXIS_FONTS_JSON__", json.dumps(_axis_fonts())), encoding="utf-8")
    runner = scratch / "run.mjs"
    runner.write_text(RUNNER, encoding="utf-8")
    return runner, bundled


class Entry:
    """One entry's bundle: `run` calls its exports in a node process."""

    def __init__(self, name: str) -> None:
        self.name = name

    def run(self, jobs: list[dict[str, Any]], registry: Path | None = None) -> list[dict[str, Any]]:
        """Run the jobs in one node process; one result per job, {"ok": value} or {"error": message, "type": name}.
        `registry` is a color scheme registry module that stands in for the shipped one (schemes/registry.ts)."""
        runner, bundled = _bundle(self.name, str(registry) if registry is not None else "")
        return _run(runner, bundled, jobs)


def ts_entry(name: str) -> Entry:
    """The bundle of `web/test/entries/<name>.ts`, built on its first run."""
    return Entry(name)


def _run(runner: Path, bundled: Path, jobs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    result = subprocess.run(
        ["node", str(runner), bundled.as_uri()],
        input=json.dumps(jobs),
        capture_output=True,
        text=True,
        timeout=TIMEOUT_SECONDS,
        # Node 22+ warns when debug's browser build reads localStorage; the warning is not a failure of the run.
        env=node_env({"NODE_NO_WARNINGS": "1"}),
    )
    assert result.returncode == 0, result.stderr
    assert result.stderr == "", f"node wrote to stderr: {result.stderr}"
    results = json.loads(result.stdout)
    assert isinstance(results, list) and len(results) == len(jobs), f"runner returned {result.stdout[:200]!r}"
    for index, item in enumerate(results):
        assert isinstance(item, dict), f"job {index}: result is not an object: {item!r}"
        if "error" in item:
            assert set(item) == {"error", "type"} and isinstance(item["error"], str), f"job {index}: {item!r}"
        else:
            assert set(item) == {"ok"}, f"job {index}: result has neither ok nor error: {item!r}"
    return results
