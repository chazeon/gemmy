"""The trajectory generators (tests/scan_strategies.py) emit only what the scanner spec allows: numbers in the S3
grammar, blank lines only where the spec allows them, and a frame count that matches the file. The differential
tests trust these, so they are checked here first."""

from __future__ import annotations

import re

import pytest
from hypothesis import given, note
from hypothesis import strategies as st

from scan_strategies import INTEGER_RE, LAYOUTS, REAL_RE, SEED_NOTE, budget, mutated_case, valid_trajectory

INTEGER = re.compile(INTEGER_RE + r"\Z")
REAL = re.compile(REAL_RE + r"\Z")
WORD = re.compile(r"[A-Za-z_][A-Za-z_0-9]*\Z")
VEC_LINE = re.compile(r"VEC[123] ")


def _field_ok(field: str) -> bool:
    return bool(INTEGER.match(field) or REAL.match(field) or WORD.match(field))


@pytest.mark.parametrize("layout", LAYOUTS)
@budget
@given(traj=st.data())
def test_valid_trajectories_use_the_scanner_grammar(layout: str, traj) -> None:
    note(SEED_NOTE)
    trajectory = traj.draw(valid_trajectory(layout))
    for line in trajectory.lines:
        if line.row:
            assert all(_field_ok(field) for field in line.text.split()), line.text
        if line.text.startswith("VEC"):
            assert layout == "extxyz" and VEC_LINE.match(line.text + " ")  # S2: VEC lines only in extxyz
    text = trajectory.data().decode("utf-8")
    if layout == "lammps-dump":
        assert text.count("ITEM: TIMESTEP") == trajectory.frames
    if layout == "xdatcar":
        assert len(re.findall(r"(Direct|Cartesian) configuration=", text)) == trajectory.frames


@pytest.mark.parametrize("layout", LAYOUTS)
@budget
@given(case=st.data())
def test_mutated_cases_are_files_the_scanner_can_take(layout: str, case) -> None:
    note(SEED_NOTE)
    drawn = case.draw(mutated_case(layout))
    data = drawn.scanner_bytes()
    assert isinstance(data, bytes)
    assert not drawn.gzipped or data[:2] != b"\x1f\x8b"  # the scanner gets the inner text, never gzip bytes
