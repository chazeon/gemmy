"""The one-frame compile (phase-4 contract §4, stages 5 to 13; compile/assemble_frame.py): every document it writes
validates, small hand-built structures give the records §6 says they give, and the two fixtures whose behavior the
transition changed on purpose (changes 9 and 10, pinned by web/test/engine/behavior-*.test.ts) have the engine's atoms
by ref.
"""

from __future__ import annotations

from typing import Any

import pytest

from gemmy.compile.assemble_frame import compile_structure
from gemmy.compile.pipeline import load_labels, load_vectors
from gemmy.config import SceneConfig, load_scene_config, scene_config_from_dict
from gemmy.model.scene import validate_scene
from gemmy.model.wire import Vec3
from gemmy.readers import load_structure
from gemmy.readers.record import AtomRecord, Structure
from golden import FIXTURES

CUBE = ((10.0, 0.0, 0.0), (0.0, 10.0, 0.0), (0.0, 0.0, 10.0))
PERIODIC = {"cells": {"periodic": [True, True, True]}}
C_C = {"a": "C", "b": "C", "min": 0.9, "max": 1.1}
OCTAHEDRON = {"name": "MgO6", "center": "Mg", "ligands": ["O"], "min": 1.8, "max": 2.2}


def structure_of(
    atoms: list[tuple[str, tuple[float, float, float]]],
    lattice: tuple[Any, Any, Any] = CUBE,
    pbc: tuple[bool, bool, bool] = (True, True, True),
    made_up: bool = False,
    corner: Vec3 | None = None,
) -> Structure:
    """A structure of plain records: each atom's element and fractional position. `corner` is the made-up box's corner
    (a file with no cell, made_up=True)."""
    records = [AtomRecord(element=element, fractional=fraction) for element, fraction in atoms]
    return Structure(
        comment="test", lattice=lattice, pbc=pbc, atoms=records, made_up_box=made_up, made_up_corner=corner
    )


def config_of(fields: dict[str, Any]) -> SceneConfig:
    """A config from its keys over the periodic cell (the schema fills the defaults)."""
    return scene_config_from_dict({**PERIODIC, **fields})


def compile_of(structure: Structure, fields: dict[str, Any], vectors: dict[int, Vec3] | None = None) -> dict[str, Any]:
    """The document of a structure under a config, with no labels and no displacement vectors unless given."""
    return compile_structure(structure, config_of(fields), {}, vectors)


def atom_refs(doc: dict[str, Any]) -> list[str]:
    """The refs of a document's atoms, sorted."""
    ref_of = {point["key"]: point["ref"] for point in doc["points"]}
    return sorted(ref_of[atom["point"]] for atom in doc["atoms"])


def test_one_atom_is_one_point_one_atom_and_the_cell_as_read() -> None:
    doc = compile_of(structure_of([("Ar", (0.5, 0.5, 0.5))]), {})
    assert validate_scene(doc) == []
    assert [point["key"] for point in doc["points"]] == ["0@0,0,0"]
    assert atom_refs(doc) == ["0"]
    assert doc["bonds"] == [] and doc["polyhedra"] == [] and doc["arrows"] == []
    assert doc["cell"] == {"origin": [0.0, 0.0, 0.0], "vectors": [list(row) for row in CUBE]}
    assert doc["display_box"] == doc["cell"]
    assert doc["made_up_box"] is None


def test_an_atom_on_the_corner_is_eight_images_and_its_wrap_is_ref_zero() -> None:
    doc = compile_of(structure_of([("Ar", (0.0, 0.0, 0.0))]), {})
    assert validate_scene(doc) == []
    expected = sorted(
        ["0"] + [f"0+{a}_{b}_{c}" for a in (0, 1) for b in (0, 1) for c in (0, 1) if (a, b, c) != (0, 0, 0)]
    )
    assert atom_refs(doc) == expected


def test_a_bonded_pair_across_a_face_pulls_each_far_end_one_hop() -> None:
    # The two carbons sit 1.0 A apart across the x = 0 face: each far end is the other's image, outside the window.
    doc = compile_of(structure_of([("C", (0.05, 0.5, 0.5)), ("C", (0.95, 0.5, 0.5))]), {"bonds": [C_C]})
    assert validate_scene(doc) == []
    assert atom_refs(doc) == ["0", "0+1_0_0", "1", "1+-1_0_0"]
    assert len(doc["bonds"]) == 2
    assert all(bond["rule"] == 0 for bond in doc["bonds"])
    # Both bonds are one entity seen in two copies: the entity is shared, the instance keys are not (§6.2).
    assert {bond["entity"] for bond in doc["bonds"]} == {"0|1|-1,0,0|0"}
    assert {bond["key"] for bond in doc["bonds"]} == {"0@0,0,0|1@-1,0,0|0", "0@1,0,0|1@0,0,0|0"}


def test_an_octahedron_is_one_polyhedron_over_its_six_ligands_with_eight_faces() -> None:
    doc = compile_of(structure_of(octahedron_atoms()), {"polyhedra": [OCTAHEDRON]})
    assert validate_scene(doc) == []
    assert len(doc["atoms"]) == 7
    (polyhedron,) = doc["polyhedra"]
    assert polyhedron["key"] == "0@0,0,0|0|0|0"
    assert polyhedron["entity"] == "0|0"
    assert polyhedron["name"] == "MgO6"
    (topology,) = doc["topologies"]
    assert topology["kind"] == "hull"
    assert len(topology["points"]) == 6
    assert len(topology["faces"]) == 8


def test_a_highlighted_copy_outside_the_window_draws_its_own_hull_and_the_others_ghost() -> None:
    fields = {"polyhedra": [OCTAHEDRON], "highlight": {"shell_of": "0+1_0_0"}}
    doc = compile_of(structure_of(octahedron_atoms()), fields)
    assert validate_scene(doc) == []
    keys = sorted(polyhedron["key"] for polyhedron in doc["polyhedra"])
    assert keys == ["0@0,0,0|0|0|0", "0@1,0,0|0|0|0"]
    ref_of = {point["key"]: point["ref"] for point in doc["points"]}
    copy = next(polyhedron for polyhedron in doc["polyhedra"] if polyhedron["key"] == "0@1,0,0|0|0|0")
    assert ref_of[copy["center"]] == "0+1_0_0"
    primary = next(polyhedron for polyhedron in doc["polyhedra"] if polyhedron["key"] == "0@0,0,0|0|0|0")
    assert primary["material"] != copy["material"]  # the unmarked hull is a ghost


def test_an_arrow_points_from_its_atom_scaled_and_keyed_by_its_point_and_group() -> None:
    fields = {"displacements": {"enabled": True, "style": "arrow", "scale": 5.0, "data_file": "unused.json"}}
    doc = compile_of(structure_of([("Ar", (0.5, 0.5, 0.5))]), fields, vectors={0: (0.1, 0.0, 0.0)})
    assert validate_scene(doc) == []
    (arrow,) = doc["arrows"]
    assert arrow["key"] == "0@0,0,0|0"
    assert arrow["entity"] == "0|0"
    assert arrow["point"] == "0@0,0,0"
    assert arrow["vector"] == pytest.approx([0.5, 0.0, 0.0])
    assert arrow["anchor"] == "tail"


def test_a_made_up_box_carries_its_corner_and_the_cell_vectors() -> None:
    box = ((6.0, 0.0, 0.0), (0.0, 6.0, 0.0), (0.0, 0.0, 6.0))
    structure = structure_of(
        [("Ar", (0.5, 0.5, 0.5))], lattice=box, pbc=(False, False, False), made_up=True, corner=(-2.0, -2.0, -2.0)
    )
    # A made-up box's axes are open, so the config leaves cells.periodic out (change 19).
    doc = compile_structure(structure, scene_config_from_dict({}), {}, None)
    assert validate_scene(doc) == []
    assert doc["made_up_box"] == {"origin": [-2.0, -2.0, -2.0], "vectors": [list(row) for row in box]}
    assert doc["cell"]["vectors"] == [list(row) for row in box]


def octahedron_atoms() -> list[tuple[str, tuple[float, float, float]]]:
    """Mg at the cell's center with six O 2.0 A away along the axes (a rocksalt-like octahedron)."""
    return [
        ("Mg", (0.5, 0.5, 0.5)),
        ("O", (0.3, 0.5, 0.5)),
        ("O", (0.7, 0.5, 0.5)),
        ("O", (0.5, 0.3, 0.5)),
        ("O", (0.5, 0.7, 0.5)),
        ("O", (0.5, 0.5, 0.3)),
        ("O", (0.5, 0.5, 0.7)),
    ]


# The two fixtures that change on purpose (transition changes 9 and 10, web/test/engine/behavior-*.test.ts): their
# atoms by ref are the engine's, not today's static compile's.
CHANGED_ON_PURPOSE = {
    "behavior-half-open-centers": ["0", "1+-1_0_0"],
    "behavior-infinite-components": ["0"],
}


def load_fixture(name: str) -> tuple[Any, Any, Any]:
    """A fixture's config, structure and base directory, as the compile reads them."""
    directory = FIXTURES / name
    config = load_scene_config(directory / "config.json")
    structure = load_structure(directory / "POSCAR", config.types)
    return config, structure, directory


@pytest.mark.parametrize("name", sorted(CHANGED_ON_PURPOSE))
def test_a_changed_fixture_has_the_engine_atoms_by_ref(name: str) -> None:
    config, structure, directory = load_fixture(name)
    doc = compile_structure(
        structure, config, load_labels(config, structure, directory), load_vectors(config, directory)
    )
    assert validate_scene(doc) == []
    assert atom_refs(doc) == CHANGED_ON_PURPOSE[name]
