"""An open axis (a structure's pbc is false there) is never treated as periodic: no snapping, wrapping or images."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from gemmy.compile.pipeline import compile_structure
from gemmy.config import SceneConfig
from gemmy.readers.record import AtomRecord, Structure
from test_ts_compile import Case, _check_parity, _python_compile
from ts_bundle import available


def _slab(z: float) -> Structure:
    """A 4 A cube, periodic in a and b only, with one atom at fractional (0.99999, 0.5, z)."""
    lattice = ((4.0, 0.0, 0.0), (0.0, 4.0, 0.0), (0.0, 0.0, 4.0))
    return Structure("slab", lattice, (True, True, False), [AtomRecord("Na", (0.99999, 0.5, z))])


def test_slab_snaps_and_images_only_along_periodic_axes() -> None:
    scene = compile_structure(_slab(0.99999), SceneConfig())
    positions = sorted(point.position for point in scene.points)
    # a snaps to 1, wraps to 0 and is shown again on the far face (2 copies along a); c is kept as written, once.
    assert len(positions) == 2
    for _x, y, z in positions:
        assert abs(y - 2.0) < 1e-9
        assert abs(z - 0.99999 * 4.0) < 1e-9


def test_slab_does_not_wrap_along_the_open_axis() -> None:
    scene = compile_structure(_slab(1.5), SceneConfig())
    assert {round(point.position[2], 6) for point in scene.points} == {6.0}


def test_a_structure_with_no_cell_compiles_in_its_made_up_box(tmp_path) -> None:
    from gemmy.readers import load_structure

    path = tmp_path / "water.xyz"
    path.write_text("3\nwater\nO 10 5 1\nH 10.757 5.586 1\nH 9.243 5.586 1\n", encoding="utf-8")
    structure = load_structure(path)
    scene = compile_structure(structure, SceneConfig())
    # Atoms on the box's faces would be doubled by images if an axis were periodic: three atoms, three points.
    assert len(scene.points) == 3
    assert scene.cell is not None
    assert scene.cell.vectors[0][0] == pytest.approx(5.514)
    assert scene.cell.vectors[1][1] == pytest.approx(4.586)
    assert scene.cell.vectors[2][2] == pytest.approx(4.0)


# A 10 A slab, periodic in a and b, with one atom at fractional c = 1.2.
SLAB_ABOVE_THE_CELL = """1
Lattice="10 0 0 0 10 0 0 0 10" Properties=species:S:1:pos:R:3 pbc="T T F"
He 5.0 5.0 12.0
"""


def _slab_case(tmp_path: Path, name: str, box: dict) -> Case:
    folder = tmp_path / name
    folder.mkdir()
    structure = folder / "structure.extxyz"
    structure.write_text(SLAB_ABOVE_THE_CELL, encoding="utf-8")
    config = folder / "config.json"
    config.write_text(json.dumps({"structure": structure.name, "cells": {"box": box}}), encoding="utf-8")
    return Case(name, config, structure)


@pytest.mark.parametrize(
    ("box", "drawn"), [({}, 1), ({"c": [0, 1]}, 0), ({"c": [0, 2]}, 1)], ids=["omitted", "[0,1]", "[0,2]"]
)
def test_an_open_axis_left_out_of_the_box_is_not_cut_but_an_explicit_range_is(
    tmp_path: Path, box: dict, drawn: int
) -> None:
    scene, _ = _python_compile(_slab_case(tmp_path, "slab", box))
    assert len(scene["primitives"]["atoms"]) == drawn


@pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")
@pytest.mark.parametrize("box", [{}, {"c": [0, 1]}], ids=["omitted", "[0,1]"])
def test_python_and_the_page_cut_an_open_axis_alike(tmp_path: Path, box: dict) -> None:
    _check_parity(_slab_case(tmp_path, "slab", box))
