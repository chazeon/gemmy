"""Well-formedness of the geometry fixtures (tests/fixtures/geometry/README.md, transition 0d).

Stdlib only. Each case directory must hold one input file, config.json and expected.json, and expected.json must have
the shape the README's "Expected format" describes. The values are checked later, by phases 1 and 4, against the
readers and the compile; today's reader is not the contract, so this test does not call it.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

GEOMETRY = Path(__file__).parents[1] / "fixtures" / "geometry"

CASES = [
    "window-0-1",
    "window-0-2",
    "window-0-1.5",
    "window-shifted",
    "molecule-across-face",
    "periodic-chain",
    "dissociation",
    "unwrapped-input",
    "image-flags",
    "column-switch",
    "changing-cell",
    "slab-skew",
    "no-cell-walk",
    "large-opposite-flags",
    "config-opened-axis",
    "hull-change",
    "box-flip",
    "rule-only-bond",
    "far-atom-late",
]

TOP_KEYS = {"describes", "read", "compile"}
READ_KEYS = {"fractions", "image_flags", "unwrapped", "cells", "cell_kind", "periodic", "made_up_box", "notes"}
PER_FRAME_READ = ("fractions", "image_flags", "unwrapped", "cells")
COMPILE_KEYS = {"images", "groups", "molecules", "infinite", "bond_shifts", "hulls"}
ORIGINS = {"placed", "pulled"}


def _case_dirs() -> list[Path]:
    return sorted(p for p in GEOMETRY.iterdir() if p.is_dir())


def _expected(case: Path) -> dict:
    return json.loads((case / "expected.json").read_text())


def _is_vector3(value: object, kind: type | tuple[type, ...]) -> bool:
    return isinstance(value, list) and len(value) == 3 and all(isinstance(v, kind) for v in value)


def test_every_named_case_exists() -> None:
    names = {p.name for p in _case_dirs()}
    assert set(CASES) <= names, f"missing cases: {sorted(set(CASES) - names)}"


@pytest.mark.parametrize("case", _case_dirs(), ids=lambda p: p.name)
def test_case_layout(case: Path) -> None:
    names = sorted(p.name for p in case.iterdir())
    inputs = [n for n in names if n.startswith("input.")]
    assert len(inputs) == 1, f"{case.name}: expected one input.* file, found {inputs}"
    assert set(names) == {inputs[0], "config.json", "expected.json"}, f"{case.name}: unexpected files {names}"
    assert (case / inputs[0]).read_text().strip(), f"{case.name}: empty input file"
    assert isinstance(json.loads((case / "config.json").read_text()), dict), f"{case.name}: config.json not an object"


@pytest.mark.parametrize("case", _case_dirs(), ids=lambda p: p.name)
def test_expected_top_level(case: Path) -> None:
    expected = _expected(case)
    assert set(expected) <= TOP_KEYS, f"{case.name}: unknown top-level keys {sorted(set(expected) - TOP_KEYS)}"
    assert isinstance(expected.get("describes"), str), f"{case.name}: describes must be a string"
    assert "read" in expected or "compile" in expected, f"{case.name}: needs read and/or compile"


@pytest.mark.parametrize("case", _case_dirs(), ids=lambda p: p.name)
def test_read_section(case: Path) -> None:
    read = _expected(case).get("read")
    if read is None:
        return
    assert set(read) <= READ_KEYS, f"{case.name}: unknown read keys {sorted(set(read) - READ_KEYS)}"
    frames = {key: read[key] for key in PER_FRAME_READ if key in read}
    counts = {key: len(value) for key, value in frames.items()}
    assert len(set(counts.values())) <= 1, f"{case.name}: frame counts differ {counts}"
    for key, per_frame in frames.items():
        if key == "cells":
            continue
        for frame in per_frame:
            assert isinstance(frame, list), f"{case.name}: {key} frame is not a list"
            for atom in frame:
                assert _is_vector3(atom, (int, float)), f"{case.name}: {key} atom entry {atom} is not a 3-list"
    for cell in read.get("cells", []):
        assert set(cell) == {"origin", "lattice"}, f"{case.name}: cell keys {sorted(cell)}"
        assert _is_vector3(cell["origin"], (int, float)), f"{case.name}: cell origin must be a 3-list"
        lattice = cell["lattice"]
        assert isinstance(lattice, list) and len(lattice) == 3, f"{case.name}: cell lattice must be 3 rows"
        assert all(_is_vector3(row, (int, float)) for row in lattice), f"{case.name}: cell lattice must be 3x3"
    if {"fractions", "image_flags", "unwrapped"} <= read.keys():
        for frame_f, frame_i, frame_u in zip(read["fractions"], read["image_flags"], read["unwrapped"], strict=True):
            for atom_f, atom_i, atom_u in zip(frame_f, frame_i, frame_u, strict=True):
                for f, i, u in zip(atom_f, atom_i, atom_u, strict=True):
                    assert abs(f + i - u) <= 1e-6, f"{case.name}: unwrapped {u} != fraction {f} + flag {i}"
    for note in read.get("notes", []):
        assert set(note) == {"kind", "frame", "atom"} and note["kind"] == "far-atom", f"{case.name}: note {note}"
        assert isinstance(note["frame"], int) and isinstance(note["atom"], int), f"{case.name}: note {note}"
    if "cell_kind" in read:
        assert read["cell_kind"] in {"file", "made-up"}, f"{case.name}: bad cell_kind {read['cell_kind']}"
    if "periodic" in read:
        assert _is_vector3(read["periodic"], bool), f"{case.name}: periodic must be three booleans"
    if "made_up_box" in read:
        box = read["made_up_box"]
        assert set(box) == {"origin", "lattice"}, f"{case.name}: made_up_box keys {sorted(box)}"
        assert _is_vector3(box["origin"], (int, float)), f"{case.name}: origin must be a 3-list"
        assert isinstance(box["lattice"], list) and len(box["lattice"]) == 3, f"{case.name}: lattice must be 3 rows"
        assert all(_is_vector3(row, (int, float)) for row in box["lattice"]), f"{case.name}: lattice rows"


def _check_image(case: str, image: dict) -> None:
    assert image.get("origin") in ORIGINS, f"{case}: origin {image.get('origin')!r} not placed or pulled"
    assert isinstance(image.get("atom"), int), f"{case}: image atom must be an index"
    if "shift" in image:
        assert set(image) == {"atom", "shift", "origin"}, f"{case}: image keys {sorted(image)}"
        assert _is_vector3(image["shift"], int), f"{case}: shift must be three integers"
    else:
        assert set(image) == {"atom", "x", "y", "z", "origin"}, f"{case}: product image keys {sorted(image)}"
        for axis in ("x", "y", "z"):
            assert isinstance(image[axis], list) and image[axis], f"{case}: {axis} must be a non-empty list"
            assert all(isinstance(v, int) for v in image[axis]), f"{case}: {axis} must be integers"


@pytest.mark.parametrize("case", _case_dirs(), ids=lambda p: p.name)
def test_compile_section(case: Path) -> None:
    compile_ = _expected(case).get("compile")
    if compile_ is None:
        return
    assert set(compile_) <= COMPILE_KEYS, f"{case.name}: unknown compile keys {sorted(set(compile_) - COMPILE_KEYS)}"
    for frame_images in compile_.get("images", []):
        for image in frame_images:
            _check_image(case.name, image)
    for key in ("images", "groups", "hulls"):
        if key in compile_:
            assert isinstance(compile_[key], list), f"{case.name}: {key} must be a list per frame"
    for group_frame in compile_.get("groups", []):
        for group in group_frame:
            assert isinstance(group["id"], list) and isinstance(group["members"], list), f"{case.name}: group"
    for molecule in compile_.get("molecules", []):
        assert set(molecule) == {"members", "offsets"}, f"{case.name}: molecule keys {sorted(molecule)}"
    if "infinite" in compile_:
        assert all(isinstance(a, int) for a in compile_["infinite"]), f"{case.name}: infinite must be atom indices"
    for bond in compile_.get("bond_shifts", []):
        assert set(bond) == {"a", "b", "shift"}, f"{case.name}: bond_shifts keys {sorted(bond)}"
        assert _is_vector3(bond["shift"], int), f"{case.name}: bond shift must be three integers"
