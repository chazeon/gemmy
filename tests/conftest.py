"""Skip `@pytest.mark.blender` tests unless bpy is importable (run them with `scripts/check.sh --blender`)."""

from __future__ import annotations

import fcntl
import importlib.util
import re
import shutil
import subprocess
from pathlib import Path

import pytest

from strict import strict, unavailable

ROOT = Path(__file__).resolve().parents[1]
BUILT = ROOT / "src" / "gemmy" / "viewer"
# The built viewer is not committed. These tests (marked `viewer`, and the slow ones) need it.
BUILT_FILES = ("viewer.js", "compile.js", "motion.js", "chemfiles.mjs", "gzindex.mjs", "page.html", "style.css")

# A skip for a missing node, fastatoms or Chrome. Under GEMMY_STRICT=1 (scripts/check.sh) it is dropped, so the
# test runs and fails. A skip for bpy stays: it is the one skip strict mode allows.
DEPENDENCY_SKIP = re.compile(r"node|fastatoms|chrome", re.IGNORECASE)


def _strict_drops(marker) -> bool:
    return marker.name in ("skip", "skipif") and bool(DEPENDENCY_SKIP.search(marker.kwargs.get("reason", "")))


def _is_built() -> bool:
    return all((BUILT / name).exists() for name in BUILT_FILES)


def ensure_viewer_built() -> None:
    """Builds the viewer once if it is missing (a lock makes the pytest-xdist workers wait for the first one), or stops
    the test: without node and web/node_modules there is nothing to build with."""
    if _is_built():
        return
    if shutil.which("npm") is None or not (ROOT / "web" / "node_modules").exists():
        unavailable("node", "the viewer is not built and cannot be (needs node and `npm ci --prefix web`)")
    BUILT.mkdir(parents=True, exist_ok=True)
    with open(BUILT / ".build.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if not _is_built():
            subprocess.run(["npm", "--prefix", str(ROOT / "web"), "run", "build", "--silent"], check=True)


def pytest_runtest_setup(item) -> None:
    if {"viewer", "slow"} & {mark.name for mark in item.iter_markers()}:
        ensure_viewer_built()


def pytest_collection_modifyitems(config, items) -> None:
    if strict():
        for item in items:
            item.own_markers = [m for m in item.own_markers if not _strict_drops(m)]
    if importlib.util.find_spec("bpy") is not None:
        return
    skip = pytest.mark.skip(reason="bpy is not installed (scripts/check.sh --blender runs these)")
    for item in items:
        if "blender" in item.keywords:
            item.add_marker(skip)


@pytest.fixture(autouse=True)
def _fresh_reader_choice():
    """The reader backend is chosen once per process; each test chooses again, so its environment is the one read."""
    from gemmy.readers.selection import reset_reader_choice

    reset_reader_choice()
    yield
    reset_reader_choice()
