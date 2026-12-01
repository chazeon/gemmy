"""Strict mode (GEMMY_STRICT=1, set by scripts/check.sh): a missing dependency fails the run, not skips.

The design's rule (trajectory-clean-design.md §7.5): the node, fastatoms and chrome fixtures fail under strict mode,
and only bpy without `--blender` may skip. A missing dependency is `unavailable(kind, reason)`. A skip that stays
allowed in strict mode is written as pytest.skip directly, with a reason that says why it is allowed.
"""

from __future__ import annotations

import os

import pytest


def strict() -> bool:
    return os.environ.get("GEMMY_STRICT") == "1"


def unavailable(kind: str, reason: str) -> None:
    """Stops the test: under strict mode it fails, otherwise it skips with the reason."""
    message = f"{kind} is unavailable: {reason}"
    if strict():
        pytest.fail(message, pytrace=False)
    pytest.skip(message)
