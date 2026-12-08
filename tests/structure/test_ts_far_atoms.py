"""The page's far atoms (NeighborSource.far in web/src/read/structure/neighbors.ts, fastatoms' wasm farAtoms on the
folded
basis) against the Python mask (compile/far_atoms.py far_mask): the same atoms on synthetic cells, and the same note.
Run in node through tests/ts_bundle.py; skipped without node or web/node_modules."""

from __future__ import annotations

import numpy as np
import pytest
from ase import Atoms

from gemmy.compile.far_atoms import far_mask, far_note
from ts_bundle import available, ts_entry

bundle = ts_entry("structure")

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")

PATTERNS = [(True, True, True), (True, True, False), (True, False, False), (False, False, False)]


def _cases():
    rng = np.random.default_rng(11)
    for trial in range(60):
        periodic = PATTERNS[trial % len(PATTERNS)]
        cell = np.eye(3) * rng.uniform(3.0, 20.0) + rng.normal(0.0, 0.4, (3, 3))
        n = int(rng.integers(2, 9))
        frac = rng.uniform(-0.2, 1.2, (n, 3))
        if trial % 3 == 1:
            frac[int(rng.integers(0, n))] += 10.0 ** rng.uniform(6.0, 8.0)
        elif trial % 3 == 2:
            frac[int(rng.integers(0, n)), int(rng.integers(0, 3))] += 1e7
        cutoff = float(rng.uniform(0.5, 3.0))
        yield periodic, cell, frac, cutoff


def test_page_far_atoms_are_the_python_rule() -> None:
    cases = list(_cases())
    jobs = []
    expected = []
    for periodic, cell, frac, cutoff in cases:
        structure = {
            "comment": "far",
            "lattice": cell.tolist(),
            "pbc": list(periodic),
            "atoms": [{"element": "H", "fractional": f.tolist(), "styleKey": "H"} for f in frac],
            "partial": [],
        }
        jobs.append({"fn": "farAtomRows", "args": [structure, list(periodic), cutoff]})
        expected.append(
            far_mask(Atoms("H" * len(frac), scaled_positions=frac, cell=cell, pbc=periodic), cutoff).atoms.tolist()
        )
    assert any(expected), "the cases must include far atoms"
    results = bundle.run(jobs)
    for trial, (result, want) in enumerate(zip(results, expected, strict=True)):
        assert "ok" in result, result
        assert result["ok"] == want, f"trial {trial}"


def test_page_note_is_the_python_note() -> None:
    results = bundle.run([{"fn": "farNote", "args": [1]}, {"fn": "farNote", "args": [3]}])
    assert [r["ok"] for r in results] == [far_note(1), far_note(3)]
