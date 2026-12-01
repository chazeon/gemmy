"""Time-slicing (web/src/compile/slice.ts, web/src/ui/sliced-run.ts): a stepped computation gives the same result run at
once or in slices, and a run that is no longer wanted stops at its next yield with no result. Run in node through
tests/ts_bundle.py."""

from __future__ import annotations

import pytest

from ts_bundle import available, run

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")


def test_slices_give_the_result_of_the_whole_run_and_a_stale_run_stops() -> None:
    (result,) = run([{"fn": "sliceStory", "args": [40]}])
    story = result["ok"]
    assert story["now"] == story["sliced"] == sum(range(40))
    assert story["stopped"] is None
    assert story["asked"] == 2
