"""complete = "ends" adds the end of a bond that the window or the selection leaves out (README, "Bond ends")."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from compile_parity import Case, check_parity, python_document, skip_without_node

# A molecule keeps whole molecules by default; they are off here, so the window crops the H (a whole molecule is shown
# or hidden as one, and this test is about the cropped end).
# An open 10 A cell with an O at x = 4.60 and its H at x = 5.56, 0.96 A on: a window of the cell's first half holds
# the O and crops the H.
WATER_END = """2
Lattice="10 0 0 0 10 0 0 0 10" Properties=species:S:1:pos:R:3 pbc="F F F"
O 4.60 5.0 5.0
H 5.56 5.0 5.0
"""


def _case(tmp_path: Path, complete: str) -> Case:
    folder = tmp_path / complete
    folder.mkdir()
    structure = folder / "structure.extxyz"
    structure.write_text(WATER_END, encoding="utf-8")
    bond = {"a": "O", "b": "H", "min": 0.7, "max": 1.2, "complete": complete}
    config = folder / "config.json"
    config.write_text(
        json.dumps(
            {"structure": structure.name, "cells": {"whole_molecules": False, "box": {"a": [0, 0.5]}}, "bonds": [bond]}
        ),
        encoding="utf-8",
    )
    return Case(f"ends-{complete}", config, structure)


def _elements(case: Case) -> tuple[list[str], int]:
    doc, _ = python_document(case.config, case.structure)
    atoms = {atom["point"] for atom in doc["atoms"]}
    return sorted(p["element"] for p in doc["points"] if p["key"] in atoms), len(doc["bonds"])


def test_ends_adds_the_end_of_a_bond_across_a_cropped_face(tmp_path: Path) -> None:
    assert _elements(_case(tmp_path, "ends")) == (["H", "O"], 1)


def test_none_adds_no_end_across_a_cropped_face(tmp_path: Path) -> None:
    assert _elements(_case(tmp_path, "none")) == (["O"], 0)


@skip_without_node()
@pytest.mark.parametrize("complete", ["ends", "none"])
def test_python_and_the_page_complete_bond_ends_alike(tmp_path: Path, complete: str) -> None:
    check_parity(_case(tmp_path, complete))
