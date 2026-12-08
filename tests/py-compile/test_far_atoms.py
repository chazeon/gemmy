"""Far atoms (compile/far_atoms.py): the numpy rule against fastatoms' far_atoms, the mask on the folded basis, and a
compile with a far atom that stays in the file's index space (R28).

The comparison needs the fastatoms group (`uv sync --group fastatoms`) and is skipped without it; the mask and the
compile need nothing extra."""

from __future__ import annotations

import json
import unittest
import warnings

import numpy as np
from ase import Atoms

from gemmy.compile.far_atoms import far_atom_indices, far_mask, far_note
from gemmy.compile.pipeline import compile_scene
from gemmy.compile.selection import SelectionError
from gemmy.config import scene_config_from_dict
from gemmy.readers import load_structure
from golden import FIXTURES

FAR_DIR = FIXTURES / "far-atoms"
CUBE = np.eye(3) * 4.0


def _atoms(fractional, periodic) -> Atoms:
    return Atoms("H" * len(fractional), scaled_positions=fractional, cell=CUBE, pbc=periodic)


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

    def test_far_atom_is_left_out_by_both(self) -> None:
        try:
            import fastatoms as fa
        except ImportError:
            self.skipTest("fastatoms is not installed (uv sync --group fastatoms)")
        pos = np.array([[1.0, 1.0, 1.0], [1.0, 1.0, 4.0e8], [2.0, 2.0, 2.0]])
        atoms = fa.Atoms(numbers=[1] * 3, positions=pos, cell=CUBE, pbc=(True, True, False))
        self.assertEqual(list(fa.far_atoms(atoms, 3.0)), [1])
        self.assertEqual(far_atom_indices(pos, CUBE, (True, True, False), 3.0), [1])


class TestMask(unittest.TestCase):
    def test_open_axis_far_atom_is_masked_by_its_file_index(self) -> None:
        atoms = _atoms([[0.5, 0.5, 0.5], [0.0, 0.0, 1e8], [0.25, 0.25, 0.25]], (True, True, False))
        mask = far_mask(atoms, 3.0)
        self.assertEqual(mask.atoms.tolist(), [1])
        self.assertEqual(mask.cutoff, 3.0)

    def test_periodic_axis_folds_so_nothing_is_far_there(self) -> None:
        atoms = _atoms([[1e7 + 0.25, 0.25, 0.25], [0.5, 0.5, 0.5]], (True, True, True))
        self.assertEqual(far_mask(atoms, 3.0).atoms.tolist(), [])

    def test_no_cutoff_no_mask(self) -> None:
        atoms = _atoms([[0.0, 0.0, 1e8], [0.5, 0.5, 0.5]], (True, True, False))
        self.assertEqual(far_mask(atoms, 0.0).atoms.tolist(), [])

    def test_notes(self) -> None:
        self.assertEqual(far_note(1), "1 atom far outside the cell was left out.")
        self.assertEqual(far_note(3), "3 atoms far outside the cell were left out.")


def _fixture_config(**overrides):
    raw = json.loads((FAR_DIR / "config.json").read_text())
    return scene_config_from_dict({**raw, **overrides})


class TestCompileKeepsTheAtom(unittest.TestCase):
    def test_compile_notes_the_far_atom_once_and_names_atoms_by_file_index(self) -> None:
        structure = load_structure(FAR_DIR / "POSCAR")
        self.assertEqual(len(structure.atoms), 9)
        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always")
            scene = compile_scene(structure, _fixture_config(), base_dir=FAR_DIR)
        self.assertEqual([str(w.message) for w in caught], [far_note(1)])
        refs = {int(str(point.ref).split("+")[0]) for point in scene.points if point.ref is not None}
        self.assertEqual(refs, {1, 2, 5, 6})

    def test_naming_the_far_atom_is_an_error(self) -> None:
        structure = load_structure(FAR_DIR / "POSCAR")
        for overrides in ({"select": {"indices": [0]}}, {"select": {"shell_of": 0}}, {"highlight": {"shell_of": 0}}):
            with self.subTest(overrides=overrides), warnings.catch_warnings():
                warnings.simplefilter("ignore")
                with self.assertRaisesRegex(SelectionError, "atom 0 is far outside the cell and not drawn"):
                    compile_scene(structure, _fixture_config(**overrides), base_dir=FAR_DIR)

    def test_a_missing_atom_is_counted_against_the_whole_file(self) -> None:
        structure = load_structure(FAR_DIR / "POSCAR")
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            with self.assertRaisesRegex(SelectionError, "select refers to atom 9, but the structure has 9 atoms"):
                compile_scene(structure, _fixture_config(select={"indices": [9]}), base_dir=FAR_DIR)
