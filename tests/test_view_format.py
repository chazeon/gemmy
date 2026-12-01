"""The format a dropped file's head points to (web/src/structure/format-guess.ts): an ITEM: block is a LAMMPS
dump, a bare count line is extended XYZ, and anything else has no guess. Run in node through tests/viewer_bundle.py."""

from __future__ import annotations

import pytest

from viewer_bundle import available, node_json

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")

POSCAR = "Si\n1.0\n5.4 0 0\n0 5.4 0\n0 0 5.4\nSi\n2\nDirect\n0 0 0\n0.5 0.5 0.5\n"
DUMP = (
    "ITEM: TIMESTEP\n0\nITEM: NUMBER OF ATOMS\n1\nITEM: BOX BOUNDS pp pp pp\n0 1\n0 1\n0 1\n"
    "ITEM: ATOMS id type x y z\n1 1 0 0 0\n"
)
EXTXYZ = '2\nLattice="5 0 0 0 5 0 0 0 5" Properties=species:S:1:pos:R:3\nSi 0 0 0\nSi 1 1 1\n'


def guess(head: str):
    return node_json("const result = viewer.formatGuessOf(args[0]);", head)


def test_an_item_block_is_a_lammps_dump() -> None:
    assert guess(DUMP) == "lammps-dump"


def test_a_bare_count_line_is_extended_xyz() -> None:
    assert guess(EXTXYZ) == "extxyz"


def test_a_leading_blank_line_is_skipped() -> None:
    assert guess("\n\n" + EXTXYZ) == "extxyz"


def test_a_poscar_has_no_guess() -> None:
    assert guess(POSCAR) is None


def test_an_empty_head_has_no_guess() -> None:
    assert guess("") is None
    assert guess("\n  \n") is None
