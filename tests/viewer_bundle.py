"""The viewer's pure TypeScript modules, bundled per area so node can run them.

A test module names the entry it needs, `viewer = viewer_entry("camera")`: `web/test/entries/camera.ts` re-exports the
modules of one area with no DOM (camera math, scene bounds, the render frame, the style panel, the scanner, the UI
state); they may use three.js math,
which is a dev dependency in web/ and bundles for node. esbuild from `web/node_modules` bundles the entry into one ES
module, once per entry in each test process; the two placeholders the page fills in get the values `gemmy.view` writes.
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
from node_coverage import bundle_file, enabled, node_env

WEB = Path(__file__).resolve().parents[1] / "web"
ESBUILD = WEB / "node_modules" / ".bin" / "esbuild"
ENTRIES = WEB / "test" / "entries"


def available() -> bool:
    return shutil.which("node") is not None and ESBUILD.exists()


def _entry_file(name: str) -> Path:
    return ENTRIES / f"{name}.ts"


@functools.cache
def _module_url(name: str) -> str:
    """A file:// URL of the bundled entry (one build per entry and test process)."""
    scratch = tempfile.mkdtemp(prefix=f"gemmy-viewer-{name}-")
    atexit.register(shutil.rmtree, scratch, ignore_errors=True)
    out = bundle_file("viewer-pure.mjs", Path(scratch))
    subprocess.run(
        [
            str(ESBUILD),
            str(_entry_file(name)),
            "--bundle",
            "--format=esm",
            "--platform=neutral",
            "--main-fields=module,main",
            f"--outfile={out}",
            "--log-level=warning",
            # Under coverage, the bundle maps back to web/src (tests/node_coverage.py); otherwise it has no source map.
            *(["--sourcemap=inline"] if enabled() else []),
        ],
        check=True,
    )
    text = out.read_text(encoding="utf-8")
    text = text.replace("__CONSTANTS_JSON__", json.dumps(render_constants()))
    text = text.replace("__AXIS_FONTS_JSON__", json.dumps(_axis_fonts()))
    out.write_text(text, encoding="utf-8")
    return out.as_uri()


# Read by a script run through run_node: `args` is the JSON value the test piped to node on stdin. Data never travels on
# argv, because Linux caps one argument at 128 KB.
ARGS_LINE = 'import { readFileSync } from "node:fs";\nconst args = JSON.parse(readFileSync(0, "utf8"));\n'
# Appended to a node_json script: the value it left in `result`, printed as one line of JSON.
RESULT_LINE = "\nconsole.log(JSON.stringify(result));\n"


def run_node(
    script: Path, data: Any, *, argv: list[str] | None = None, timeout: float | None = None
) -> subprocess.CompletedProcess[str]:
    """Runs a script in node with `data` as JSON on its stdin (the script reads it with ARGS_LINE). `argv` holds only
    short values, such as paths and ports."""
    return subprocess.run(
        ["node", str(script), *(argv or [])],
        input=json.dumps(data),
        capture_output=True,
        text=True,
        timeout=timeout,
        env=node_env(),
    )


class ViewerEntry:
    """One entry's bundle: the scripts it runs see every export of the entry as a global."""

    def __init__(self, name: str) -> None:
        self.name = name

    def header(self) -> str:
        """Script text that makes every export of the bundle a global, so a test script can call them by name."""
        return (
            f"const viewer = await import({json.dumps(_module_url(self.name))});\nObject.assign(globalThis, viewer);\n"
        )

    def node_json(self, script: str, *args: Any) -> Any:
        """Runs `script` in node, after header(), and returns the JSON value its `result` holds.

        The arguments travel as JSON on stdin, so the script reads them as args[0], args[1], ... and no test escapes
        JSON into its source. The script declares `result`.
        """
        with tempfile.TemporaryDirectory(prefix="gemmy-viewer-test-") as scratch:
            script_path = Path(scratch) / "script.mjs"
            script_path.write_text(self.header() + ARGS_LINE + script + RESULT_LINE, encoding="utf-8")
            run = run_node(script_path, list(args))
        assert run.returncode == 0, run.stderr
        return json.loads(run.stdout)


def viewer_entry(name: str) -> ViewerEntry:
    """The bundle of `web/test/entries/<name>.ts`, built on first use."""
    return ViewerEntry(name)
