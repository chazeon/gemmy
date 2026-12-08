"""Change 19: check_refs (compile/selection.py) on the shared cases in tests/fixtures/ref-check/cases.json. The TS twin,
web/test/compile/check-refs.test.ts, reads the same cases, so both name the same field for the same bad config."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from gemmy.compile.assemble_frame import compile_structure
from gemmy.compile.selection import CheckedRef, SelectionError, check_refs
from gemmy.config import scene_config_from_dict
from gemmy.readers.record import AtomRecord, Structure

CASES = json.loads((Path(__file__).parents[1] / "fixtures" / "ref-check" / "cases.json").read_text())["cases"]
CUBE = ((6.0, 0.0, 0.0), (0.0, 6.0, 0.0), (0.0, 0.0, 6.0))


@pytest.mark.parametrize("case", CASES, ids=[case["name"] for case in CASES])
def test_check_refs_names_the_field_of_each_bad_ref(case: dict) -> None:
    config = scene_config_from_dict(case["config"])
    if case["error"] is None:
        check_refs(config, tuple(case["pbc"]), case["made_up"])
        return
    with pytest.raises(SelectionError) as info:
        check_refs(config, tuple(case["pbc"]), case["made_up"])
    assert str(info.value) == case["error"]


def test_checked_refs_carry_the_atom_and_the_shift() -> None:
    config = scene_config_from_dict({"highlight": {"shell_of": [0, "5+1_0_0"]}, "select": {"shell_of": "3"}})
    refs = check_refs(config, (True, True, True), False)
    assert refs.highlight == [CheckedRef(0, None), CheckedRef(5, (1, 0, 0))]
    assert refs.select == CheckedRef(3, None)
    assert refs.displacements == []


def test_the_compile_refuses_a_bad_ref_before_it_draws() -> None:
    structure = Structure(
        comment="test",
        lattice=CUBE,
        pbc=(False, False, False),
        atoms=[AtomRecord(element="Ar", fractional=(0.5, 0.5, 0.5))],
    )
    config = scene_config_from_dict({"highlight": {"shell_of": "0+1_0_0"}})
    with pytest.raises(SelectionError, match=r"^highlight\.shell_of: "):
        compile_structure(structure, config, {}, None)
