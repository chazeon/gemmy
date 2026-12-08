"""The differential fuzzer: the Python frame scanner against the TypeScript one (design §7.3).

Hypothesis generates valid trajectories and the realistic mutations (tests/scan_strategies.py). Each file goes to the
Python scanner in-process and to the node process (scan_cli.py) at random multi-part splits; the replies must agree.
A failure is shrunk by Hypothesis; a shrunk case becomes a fixture, then the fix.

Budget: GEMMY_SCAN_EXAMPLES examples per layout, 200 by default (scripts/check.sh); scripts/check.sh --slow runs 3000.
The default run is derandomized; a run with a budget draws fresh examples and notes its seed (scan_strategies.budget).
"""

from __future__ import annotations

import random

import pytest
from hypothesis import given, note
from hypothesis import strategies as st

from scan_cli import scan
from scan_compare import comparable, py_reply, scanner_missing
from scan_strategies import LAYOUTS, SEED_NOTE, budget, mutated_case, random_split_points


@pytest.mark.parametrize("layout", LAYOUTS)
def test_python_and_ts_scanners_agree(layout: str) -> None:
    # The scanners not being in the tree yet is the one skip that stays in strict mode (Track A and B write them).
    missing = scanner_missing()
    if missing is not None:
        pytest.skip(missing)

    @budget
    @given(case=mutated_case(layout), seed=st.integers(0, 2**31 - 1), extra=st.integers(0, 4))
    def agree(case, seed: int, extra: int) -> None:
        note(SEED_NOTE)
        data = case.scanner_bytes()
        # Random multi-byte splits (a one-byte push re-feeds the unfinished line: O(line^2), so it is fixtures only).
        splits = random_split_points(data, random.Random(seed), extra)
        assert comparable(scan(data, "case", splits)) == comparable(py_reply(data, "case", splits))

    agree()
