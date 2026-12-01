"""Skip `@pytest.mark.blender` tests unless bpy is importable (run them with `scripts/check.sh --blender`)."""

from __future__ import annotations

import importlib.util
import re

import pytest

from strict import strict

# A skip for a missing node, fastatoms or Chrome. Under GEMMY_STRICT=1 (scripts/check.sh) it is dropped, so the
# test runs and fails. A skip for bpy stays: it is the one skip strict mode allows.
DEPENDENCY_SKIP = re.compile(r"node|fastatoms|chrome", re.IGNORECASE)


def _strict_drops(marker) -> bool:
    return marker.name in ("skip", "skipif") and bool(DEPENDENCY_SKIP.search(marker.kwargs.get("reason", "")))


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
