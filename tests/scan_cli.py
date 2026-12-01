"""The TypeScript frame scanner as a long-lived node process (web/test/scan-cli.ts, JSONL over stdin and stdout).

`_bundle()` bundles web/test/scan-cli.ts with the scanner's modules (web/src/scan/driver.ts and frame-text.ts) once
per session and keeps one node process alive. `scan(data, name, splits)` sends one request and returns its reply,
the same shape the Python side builds (`scan_reply` in test_scan_differential.py).

Node or web/node_modules missing: unavailable() (strict mode fails). The scanner's own modules missing is the one
skip that stays in strict mode (Track A has not written them yet); its reason names this file.
"""

from __future__ import annotations

import atexit
import base64
import functools
import json
import subprocess
import tempfile
from pathlib import Path
from typing import Any

from strict import unavailable

WEB = Path(__file__).resolve().parents[1] / "web"
SCAN_DRIVER = WEB / "src" / "scan" / "driver.ts"
SCAN_FRAME_TEXT = WEB / "src" / "scan" / "frame-text.ts"
CLI = WEB / "test" / "scan-cli.ts"
ESBUILD = WEB / "node_modules" / "esbuild" / "package.json"
TIMEOUT_SECONDS = 60

# The entry the bundle is built from. It is written to a temp folder, so the node-only calls live outside web/test and
# tsc never sees them.
ENTRY = """
import { createInterface } from "node:readline";
import { createScanner } from "@DRIVER@";
import { frameText } from "@FRAME_TEXT@";
import { runScanLoop } from "@CLI@";

runScanLoop(
  createScanner,
  frameText,
  (handle) => createInterface({ input: process.stdin, crlfDelay: Infinity }).on("line", handle),
  (text) => process.stdout.write(text),
);
"""


class ScannerMissing(Exception):
    """The scanner modules are not in the tree yet (Track A). The only skip that stays in strict mode."""


def _ts_module(path: Path) -> str:
    return path.as_posix()


@functools.cache
def _bundle() -> Path:
    missing = [p for p in (SCAN_DRIVER, SCAN_FRAME_TEXT) if not p.exists()]
    if missing:
        names = ", ".join(str(p.relative_to(WEB.parent)) for p in missing)
        raise ScannerMissing(f"the TS scanner is not in the tree yet ({names}); Track A writes it, tests/scan_cli.py")
    if not ESBUILD.exists():
        unavailable("node", "web/node_modules is missing (cd web && npm ci)")
    folder = Path(tempfile.mkdtemp(prefix="gemmy-scan-"))
    entry = folder / "entry.ts"
    entry.write_text(
        ENTRY.replace("@DRIVER@", _ts_module(SCAN_DRIVER))
        .replace("@FRAME_TEXT@", _ts_module(SCAN_FRAME_TEXT))
        .replace("@CLI@", _ts_module(CLI)),
        encoding="utf-8",
    )
    out = folder / "scan-cli.js"
    build = (
        "const { build } = require(process.argv[1]);"
        "build({ entryPoints: [process.argv[2]], bundle: true, platform: 'node', format: 'cjs',"
        " outfile: process.argv[3], logLevel: 'silent' }).catch((e) => { console.error(e.message); process.exit(1); });"
    )
    result = subprocess.run(
        ["node", "-e", build, str(ESBUILD.parent / "lib" / "main.js"), str(entry), str(out)],
        capture_output=True,
        text=True,
        timeout=TIMEOUT_SECONDS,
        check=False,
    )
    if result.returncode != 0:
        raise ScannerMissing(f"the TS scanner does not bundle: {result.stderr.strip()[:300]}")
    return out


class _Process:
    def __init__(self, script: Path) -> None:
        self.proc = subprocess.Popen(
            ["node", str(script)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
            encoding="utf-8",
        )
        atexit.register(self.close)

    def ask(self, request: dict[str, Any]) -> dict[str, Any]:
        assert self.proc.stdin is not None and self.proc.stdout is not None
        self.proc.stdin.write(json.dumps(request) + "\n")
        self.proc.stdin.flush()
        line = self.proc.stdout.readline()
        if not line:
            raise RuntimeError("the scan driver exited: " + str(self.proc.poll()))
        return json.loads(line)

    def close(self) -> None:
        if self.proc.poll() is None:
            self.proc.stdin.close()
            self.proc.wait(timeout=TIMEOUT_SECONDS)


@functools.cache
def _session() -> _Process:
    return _Process(_bundle())


def ts_scanner_available() -> str | None:
    """None when the TS scanner can run; otherwise the reason it cannot (the skip text)."""
    try:
        _bundle()
    except ScannerMissing as exc:
        return str(exc)
    return None


def scan(data: bytes, name: str, splits: list[int] | None = None) -> dict[str, Any]:
    """The TS scanner's reply for the file: {frames, droppedTail} or {error: {frame, text}}."""
    request: dict[str, Any] = {"bytes": base64.b64encode(data).decode("ascii"), "name": name}
    if splits:
        request["splits"] = splits
    return _session().ask(request)
