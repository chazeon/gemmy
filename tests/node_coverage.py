"""The node bridge's V8 coverage (docs/testing.md "Coverage"): the node processes of tests/ts_bundle.py and
tests/viewer_bundle.py, run under GEMMY_COVERAGE=1.

Under the variable, each bundle is written into web/coverage/bridge-bundles/ (in a folder of its own) with an inline
source map, so the coverage report maps it back to web/src, and each node process writes its V8 data to
web/coverage/bridge-raw/ (NODE_V8_COVERAGE). Unset, nothing changes: the bundle is built in the caller's scratch
folder without a source map, and node runs with the environment it always had.
"""

from __future__ import annotations

import os
import tempfile
from pathlib import Path

WEB = Path(__file__).resolve().parents[1] / "web"
RAW_DIR = WEB / "coverage" / "bridge-raw"
BUNDLE_DIR = WEB / "coverage" / "bridge-bundles"


def enabled() -> bool:
    return os.environ.get("GEMMY_COVERAGE") == "1"


def sourcemap() -> str:
    """The esbuild `sourcemap` setting of a bundle: inline under coverage, none otherwise."""
    return "inline" if enabled() else "none"


def bundle_file(name: str, scratch: Path) -> Path:
    """The file a bundle is written to: `scratch/name` normally, a file in a folder of its own under BUNDLE_DIR."""
    if not enabled():
        return scratch / name
    BUNDLE_DIR.mkdir(parents=True, exist_ok=True)
    return Path(tempfile.mkdtemp(dir=BUNDLE_DIR)) / name


def node_env(extra: dict[str, str] | None = None) -> dict[str, str]:
    """The environment of a bridge node process: its variables plus `extra`, and NODE_V8_COVERAGE under coverage."""
    env = {**os.environ, **(extra or {})}
    if enabled():
        RAW_DIR.mkdir(parents=True, exist_ok=True)
        env["NODE_V8_COVERAGE"] = str(RAW_DIR)
    return env
