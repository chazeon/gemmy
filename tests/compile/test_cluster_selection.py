"""An explicit select shows only what it names: a cluster rule does not bring unselected atoms back."""

from __future__ import annotations

import json
import math
from pathlib import Path

import pytest

from compile_parity import Case, check_parity, python_document, skip_without_node

# An unrelated O at index 0 and a flat ring of six carbon atoms (1.42 A apart) in a 10 A cube.
RING = [("C", (5.0 + 1.42 * math.cos(k * math.pi / 3), 5.0 + 1.42 * math.sin(k * math.pi / 3), 5.0)) for k in range(6)]
O_AND_RING = '7\nLattice="10 0 0 0 10 0 0 0 10" Properties=species:S:1:pos:R:3 pbc="F F F"\nO 1.0 1.0 1.0\n' + "".join(
    f"{symbol} {x:.6f} {y:.6f} {z:.6f}\n" for symbol, (x, y, z) in RING
)
RING_RULE = {"kind": "ring", "atoms": ["C"], "min": 1.3, "max": 1.5}


def _case(tmp_path: Path, name: str, select: dict) -> Case:
    folder = tmp_path / name
    folder.mkdir()
    structure = folder / "structure.extxyz"
    structure.write_text(O_AND_RING, encoding="utf-8")
    config = folder / "config.json"
    config.write_text(
        json.dumps({"structure": structure.name, "clusters": [RING_RULE], "select": select}), encoding="utf-8"
    )
    return Case(name, config, structure)


def _elements(case: Case) -> tuple[list[str], int]:
    doc, _ = python_document(case.config, case.structure)
    atoms = {atom["point"] for atom in doc["atoms"]}
    rings = len(doc["polyhedra"]) + len(doc["clusters"])
    return sorted(p["element"] for p in doc["points"] if p["key"] in atoms), rings


def test_no_select_shows_the_ring(tmp_path: Path) -> None:
    assert _elements(_case(tmp_path, "all", {})) == (["C"] * 6 + ["O"], 1)


def test_selecting_the_oxygen_shows_it_alone(tmp_path: Path) -> None:
    assert _elements(_case(tmp_path, "oxygen", {"indices": [0]})) == (["O"], 0)


def test_selecting_the_whole_ring_shows_the_ring(tmp_path: Path) -> None:
    assert _elements(_case(tmp_path, "ring", {"labels": ["C"]})) == (["C"] * 6, 1)


@skip_without_node()
@pytest.mark.parametrize("select", [{"indices": [0]}, {"labels": ["C"]}, {"indices": [0, 1]}], ids=str)
def test_python_and_the_page_keep_clusters_to_the_selection_alike(tmp_path: Path, select: dict) -> None:
    check_parity(_case(tmp_path, "parity", select))
