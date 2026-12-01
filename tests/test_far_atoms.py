"""Far atoms (compile/far_atoms.py): the numpy rule against fastatoms' far_atoms, and the drop in a compile.

The comparison needs the fastatoms group (`uv sync --group fastatoms`) and is skipped without it; the drop and its note
need nothing extra."""

from __future__ import annotations

import json
import unittest
import warnings

import numpy as np

from gemmy.compile.far_atoms import drop_far_atoms, far_atom_indices, far_note
from gemmy.compile.pipeline import compile_scene
from gemmy.config import scene_config_from_dict
from gemmy.readers import load_structure
from gemmy.readers.record import AtomRecord, Structure
from golden import FIXTURES

DIR = FIXTURES / "rocksalt"


def _rocksalt() -> Structure:
    return load_structure(DIR / "POSCAR")


def _far_structure(structure: Structure, cells: float = 1e7) -> Structure:
    """The structure with one more atom, `cells` unit cells out along the first axis (periodic in the fixture)."""
    far = AtomRecord("Na", (cells, 0.25, 0.25), "Na")
    return Structure(
        comment=structure.comment,
        lattice=structure.lattice,
        pbc=structure.pbc,
        atoms=[*structure.atoms, far],
        partial=structure.partial,
    )


class TestRuleAgainstFastatoms(unittest.TestCase):
    def test_numpy_rule_equals_fastatoms_far_atoms(self) -> None:
        try:
            import fastatoms as fa
        except ImportError:
            self.skipTest("fastatoms is not installed (uv sync --group fastatoms)")
        rng = np.random.default_rng(7)
        patterns = [(True, True, True), (True, True, False), (True, False, False), (False, False, False)]
        for trial in range(120):
            periodic = patterns[trial % len(patterns)]
            cell = np.eye(3) * rng.uniform(3.0, 20.0) + rng.normal(0.0, 0.4, (3, 3))
            n = int(rng.integers(2, 10))
            pos = rng.uniform(-5.0, 25.0, (n, 3))
            cutoff = float(rng.uniform(0.5, 3.0))
            if trial % 3 == 1:
                pos = pos.copy()
                pos[:, int(rng.integers(0, 3))] += 10.0 ** rng.uniform(8.0, 10.0)
            elif trial % 3 == 2:
                pos = pos.copy()
                pos[int(rng.integers(0, n))] += rng.normal(0.0, 10.0 ** rng.uniform(5.0, 8.0), 3)
            atoms = fa.Atoms(numbers=[1] * n, positions=pos, cell=cell, pbc=periodic)
            expected = sorted(int(i) for i in fa.far_atoms(atoms, cutoff))
            self.assertEqual(far_atom_indices(pos, cell, periodic, cutoff), expected, f"trial {trial}")

    def test_far_atom_is_dropped_by_both(self) -> None:
        try:
            import fastatoms as fa
        except ImportError:
            self.skipTest("fastatoms is not installed (uv sync --group fastatoms)")
        structure = _far_structure(_rocksalt())
        cell = np.array(structure.lattice)
        pos = np.array([np.array(a.fractional) @ cell for a in structure.atoms])
        atoms = fa.Atoms(numbers=[1] * len(pos), positions=pos, cell=cell, pbc=(True, True, True))
        self.assertEqual(list(fa.far_atoms(atoms, 3.0)), [len(structure.atoms) - 1])
        self.assertEqual(far_atom_indices(pos, cell, (True, True, True), 3.0), [len(structure.atoms) - 1])


class TestDrop(unittest.TestCase):
    def test_far_atom_dropped_rest_kept_and_noted(self) -> None:
        base = _rocksalt()
        structure = _far_structure(base)
        trimmed, kept, dropped = drop_far_atoms(structure, (True, True, True), 3.0)
        self.assertEqual(dropped, 1)
        self.assertEqual(kept, list(range(len(base.atoms))))
        self.assertEqual(trimmed.atoms, base.atoms)
        self.assertEqual(far_note(dropped), "1 atom far outside the cell was left out.")
        self.assertEqual(far_note(3), "3 atoms far outside the cell were left out.")

    def test_no_cutoff_no_drop(self) -> None:
        structure = _far_structure(_rocksalt())
        self.assertEqual(drop_far_atoms(structure, (True, True, True), 0.0)[2], 0)

    def test_compile_drops_and_warns(self) -> None:
        raw = json.loads((DIR / "config.json").read_text())
        raw["displacements"] = {"enabled": False}
        config = scene_config_from_dict(raw)
        clean = compile_scene(_rocksalt(), config, base_dir=DIR)
        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always")
            dropped = compile_scene(_far_structure(_rocksalt()), config, base_dir=DIR)
        self.assertEqual(dropped, clean)
        self.assertTrue(any("far outside the cell" in str(w.message) for w in caught))
