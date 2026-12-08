"""Python and TypeScript write equal documents (phase-4 contract §8.3 step 4g.4, R18.7, R19.3): the one-frame compile
(compile/assemble_frame.py `compile_structure`, engine/assemble-frame.ts `compileStructureFrame`) of every case the
parity harness covers (tests/compile_parity.py: fixtures, examples, LAMMPS inputs and scheme variants).
"""

from __future__ import annotations

import copy
import json

import pytest

from compile_parity import (
    FIXTURES,
    LARGE_CASES,
    SMALL_CASES,
    Case,
    check_parity,
    difference,
    form,
    python_document,
    skip_without_node,
    ts_document,
)
from gemmy.model.scene import validate_scene
from golden import normalize

# Change 23's fixture (a PDB, read by chemfiles on the TS side): the harness discovers POSCAR files only, so it is
# registered here. A residue member sits at exactly +0.5 cell from its first atom along x.
HALF_TIE = Case(
    "behavior-residue-half-tie",
    FIXTURES / "behavior-residue-half-tie" / "config.json",
    FIXTURES / "behavior-residue-half-tie" / "structure.pdb",
)
SMALL = [*SMALL_CASES, HALF_TIE]

pytestmark = [skip_without_node()]


@pytest.mark.parametrize(
    "case", [c for c in SMALL_CASES if c.golden is not None and c.golden_comment is None], ids=lambda c: c.id
)
def test_document_matches_the_stored_golden(case: Case) -> None:
    """The TypeScript document equals the committed scene.golden.json (a hull by its facets). An alternate POSCAR
    (wrap's) keys its wrapped copies differently, so it matches the golden by stored refs, not keys (test_golden.py
    `test_wrap_records_match_by_their_refs`, R38.7); only the canonical files compare to the golden."""
    assert case.golden is not None
    golden = json.loads(case.golden.read_text(encoding="utf-8"))
    # The goldens are written rounded to the golden helper's decimals (tests/golden.py `dumps`), so the TS document is
    # rounded the same way before the comparison.
    ts = normalize(copy.deepcopy(ts_document(case)["scene"]))
    found = difference(form(ts, case.id), form(golden, case.id), "document")
    assert found is None, f"{case.id}: first difference from scene.golden.json at {found}"


@pytest.mark.parametrize("case", SMALL, ids=lambda c: c.id)
def test_document_matches_python(case: Case) -> None:
    check_parity(case)


def test_a_residue_member_at_half_a_cell_takes_the_minus_one_image() -> None:
    """Change 23 (phase-4 contract §3, R2): a residue member at exactly +0.5 cell from its first atom takes the
    offset -floor(x + 0.5) = -1 on that axis, on both sides. Python's banker's round would leave it at image 0. The
    member is the atom with ref 1 (its shifted ref is 1+-1_0_0), drawn at x = -2 A: image -1 of fraction 0.75."""
    check_parity(HALF_TIE)
    ts = ts_document(HALF_TIE)["scene"]
    python, _ = python_document(HALF_TIE.config, HALF_TIE.structure)
    for doc in (ts, python):
        member = next(point for point in doc["points"] if point["ref"] == "1+-1_0_0")
        assert member["key"] == "1@-1,0,0"
        assert member["position"][0] == pytest.approx(-2.0, abs=1e-9)
        assert validate_scene(copy.deepcopy(doc)) == []


@pytest.mark.slow
@pytest.mark.parametrize("case", LARGE_CASES, ids=lambda c: c.id)
def test_document_matches_python_on_large_examples(case: Case) -> None:
    check_parity(case)
