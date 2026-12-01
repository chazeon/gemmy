"""complete = "ends" adds the end of a bond that the window or the selection leaves out (README, "Bond ends")."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from test_ts_compile import Case, _check_parity, _python_compile
from ts_bundle import available

# An open 10 A cell with an O at x = 4.60 and its H at x = 5.56, 0.96 A on: a window of the cell's first half holds
# the O and crops the H.
WATER_END = """2
Lattice="10 0 0 0 10 0 0 0 10" Properties=species:S:1:pos:R:3 pbc="F F F"
O 4.60 5.0 5.0
H 5.56 5.0 5.0
"""

needs_node = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")


def _case(tmp_path: Path, complete: str) -> Case:
    folder = tmp_path / complete
    folder.mkdir()
    structure = folder / "structure.extxyz"
    structure.write_text(WATER_END, encoding="utf-8")
    bond = {"a": "O", "b": "H", "min": 0.7, "max": 1.2, "complete": complete}
    config = folder / "config.json"
    config.write_text(
        json.dumps({"structure": structure.name, "cells": {"box": {"a": [0, 0.5]}}, "bonds": [bond]}), encoding="utf-8"
    )
    return Case(f"ends-{complete}", config, structure)


def _elements(case: Case) -> tuple[list[str], int]:
    scene, _ = _python_compile(case)
    atoms = {atom["point_id"] for atom in scene["primitives"]["atoms"]}
    return sorted(p["element"] for p in scene["points"] if p["id"] in atoms), len(scene["primitives"]["bonds"])


def test_ends_adds_the_end_of_a_bond_across_a_cropped_face(tmp_path: Path) -> None:
    assert _elements(_case(tmp_path, "ends")) == (["H", "O"], 1)


def test_none_adds_no_end_across_a_cropped_face(tmp_path: Path) -> None:
    assert _elements(_case(tmp_path, "none")) == (["O"], 0)


@needs_node
@pytest.mark.parametrize("complete", ["ends", "none"])
def test_python_and_the_page_complete_bond_ends_alike(tmp_path: Path, complete: str) -> None:
    _check_parity(_case(tmp_path, complete))
