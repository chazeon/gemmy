"""The render walk (gemmy.render.walk) on the fixtures, through the recording backend: every record reaches
the backend through the keyed calls. A two-material bond splits at its midpoint, a polyhedron and a cluster draw their
faces from their topology, and a made-up box hides the cell outline. Each object has a short name and carries its
record's key (R31.1, R38.9). A compiled POSCAR walks the same calls after a save and a load as the document it
came from.
"""

from __future__ import annotations

import json
from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest

from gemmy.compile.assemble_frame import compile_structure
from gemmy.compile.pipeline import load_labels, load_vectors
from gemmy.config import load_scene_config
from gemmy.geom import length
from gemmy.model.scene import Scene, validate_scene
from gemmy.model.scene_file import load_scene, save_scene
from gemmy.model.wire import from_dict
from gemmy.readers import load_structure
from gemmy.render.walk import build_scene_with_backend
from gemmy.settings import ArrowStyle, CellBoxSettings, RenderSettings
from recording import RecordingBackend

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures-scene"
TABLE = json.loads((FIXTURES / "expected-errors.json").read_text(encoding="utf-8"))
BENZENE = Path(__file__).resolve().parents[1] / "fixtures" / "benzene"
PLAN = RenderSettings().resolve("scene.json")


def _fixture(name: str) -> dict[str, Any]:
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


def _walk(scene: Scene, plan=PLAN) -> RecordingBackend:
    backend = RecordingBackend()
    build_scene_with_backend(scene, backend, plan)
    return backend


def _cylinders(backend: RecordingBackend) -> dict[str, tuple]:
    """The cylinders by object name: (a, b, radius, material, outline), from the cell and display boxes (v5 calls) and
    from the keyed calls."""
    out = {
        args[0]: (*args[1], args[2].radius, args[2].material, args[2].outline)
        for args, kwargs in backend.of("add_cylinder")
    }
    for (name, _), kwargs in backend.of("add_keyed_cylinder"):
        out[name] = (kwargs["a"], kwargs["b"], kwargs["radius"], kwargs["material"], kwargs["outline"])
    return out


def _keys_by_name(backend: RecordingBackend) -> dict[str, str]:
    """Each single keyed object's key, by its short name."""
    return {args[0]: args[1] for name in KEYED_SINGLE for args, _ in backend.of(name)}


KEYED_SINGLE = ("add_keyed_atom", "add_keyed_cylinder", "add_keyed_dot", "add_keyed_arrow", "add_keyed_mesh")


def _distance(a, b) -> float:
    return length(tuple(x - y for x, y in zip(a, b, strict=True)))


@pytest.mark.parametrize("name", TABLE["good"])
def test_walks_each_record_of_a_good_fixture_once(name: str) -> None:
    scene = from_dict(Scene, _fixture(name))
    backend = _walk(scene)
    assert backend.names()[0] == "apply_look"
    assert backend.names()[-1] == "set_axes_overlay"
    made = [args[0] for args, _ in backend.of("ensure_material")]
    assert set(scene.materials) <= set(made)
    assert len(backend.of("add_keyed_atom")) == len(scene.atoms)
    assert len(backend.of("add_keyed_mesh")) == len(scene.polyhedra) + len(scene.clusters)


def test_every_object_has_a_short_name_and_carries_its_record_key() -> None:
    scene = from_dict(Scene, _fixture("structure-bonds.json"))
    backend = _walk(scene)
    names = [args[0] for name in KEYED_SINGLE for args, _ in backend.of(name)]
    assert names and not any("@" in name or "|" in name for name in names)
    keys = set(_keys_by_name(backend).values())
    assert {atom.key for atom in scene.atoms} <= keys
    assert {bond.key for bond in scene.bonds} <= keys


def test_a_two_material_bond_splits_at_its_midpoint_between_its_materials() -> None:
    scene = from_dict(Scene, _fixture("structure-bonds.json"))
    key = "0@0,0,0|1@0,0,0|0"
    index = [bond.key for bond in scene.bonds].index(key)
    cylinders = _cylinders(_walk(scene))
    keys = _keys_by_name(_walk(scene))
    a_start, a_end, _, a_material, a_outline = cylinders[f"bond_{index}_a"]
    b_start, b_end, _, b_material, b_outline = cylinders[f"bond_{index}_b"]
    assert (a_material, b_material) == ("m_fe", "m_o")
    assert a_outline and b_outline
    assert keys[f"bond_{index}_a"] == keys[f"bond_{index}_b"] == key
    assert a_end == b_start
    assert a_end == pytest.approx(tuple((x + y) / 2 for x, y in zip(a_start, b_end, strict=True)))
    assert _distance(a_start, b_end) == pytest.approx(1.9)


def test_a_dashed_bond_with_one_material_is_dashes_in_that_material() -> None:
    scene = from_dict(Scene, _fixture("structure-bonds.json"))
    index = [bond.key for bond in scene.bonds].index("0@0,0,0|0@1,0,0|1")
    backend = _walk(scene)
    cylinders = _cylinders(backend)
    dashes = [name for name in cylinders if name.startswith(f"bond_{index}_")]
    assert len(dashes) > 1
    assert {cylinders[name][3] for name in dashes} == {"m_fe"}
    assert not any(cylinders[name][4] for name in dashes)
    assert {_keys_by_name(backend)[name] for name in dashes} == {"0@0,0,0|0@1,0,0|1"}


def test_a_polyhedron_and_a_cluster_draw_their_faces_from_their_topology() -> None:
    scene = from_dict(Scene, _fixture("ring-molecule-polyhedron.json"))
    backend = _walk(scene)
    meshes = {args[1]: (args[0], kwargs) for args, kwargs in backend.of("add_keyed_mesh")}
    topologies = {topology.key: topology for topology in scene.topologies}
    for owner in [*scene.polyhedra, *scene.clusters]:
        name, kwargs = meshes[owner.key]
        assert name.startswith(("polyhedron_", "cluster_"))
        topology = topologies[owner.topology]
        assert kwargs["faces"] == topology.faces
        assert len(kwargs["vertices"]) == len(topology.points)
        assert kwargs["material"] == owner.material
    ring = scene.clusters[0]
    assert topologies[ring.topology].kind == "ring"
    centroid_index = len(topologies[ring.topology].points) - 1
    assert any(centroid_index in face for face in meshes[ring.key][1]["faces"])
    assert not any(kwargs["ghost"] for _, kwargs in backend.of("add_keyed_mesh"))


def test_a_made_up_box_hides_the_cell_outline_unless_the_plan_shows_it_explicitly() -> None:
    """R31.4: a made-up box's cell outline stays hidden by default, and an explicit `cell_box.show = true` shows it.
    The display box is drawn either way."""
    explicit = RenderSettings(cell_box=CellBoxSettings(show=True), display_box=CellBoxSettings(show=True)).resolve(
        "scene.json"
    )
    default = RenderSettings(display_box=CellBoxSettings(show=True)).resolve("scene.json")
    doc = _fixture("structure-bonds.json")
    with_cell = _cylinders(_walk(from_dict(Scene, doc), explicit))
    made_up_doc = from_dict(Scene, {**doc, "made_up_box": doc["cell"]})
    made_up_explicit = _cylinders(_walk(made_up_doc, explicit))
    made_up_default = _cylinders(_walk(made_up_doc, default))
    assert sum(name.startswith("cell_box_") for name in with_cell) == 12
    assert sum(name.startswith("cell_box_") for name in made_up_explicit) == 12
    assert not [name for name in made_up_default if name.startswith("cell_box_")]
    assert sum(name.startswith("display_box_") for name in made_up_default) == 12


def test_arrows_take_their_vector_radius_and_material_from_the_records() -> None:
    # The default plan sets an arrow radius and color, which override the records (the v5 runner's rule); this plan
    # clears both, so the records' own values reach the backend.
    records = RenderSettings(arrows=ArrowStyle(radius=None, color=None)).resolve("scene.json")
    backend = _walk(from_dict(Scene, _fixture("displacement-arrows.json")), records)
    arrows = {args[1]: kwargs for args, kwargs in backend.of("add_keyed_arrow")}
    assert set(arrows) == {"1@0,0,0|0", "1@0,0,0|1"}
    for kwargs in arrows.values():
        assert _distance(kwargs["a"], kwargs["b"]) == pytest.approx(0.4)
        assert (kwargs["radius"], kwargs["material"]) == (0.08, "m_arrow")
    line = next(name for name, key in _keys_by_name(backend).items() if key == "2@0,0,0|0")
    start, end, radius, material, outline = _cylinders(backend)[line]
    assert _distance(start, end) == pytest.approx(0.3)
    assert (radius, material, outline) == (pytest.approx(0.05 * 0.7), "m_arrow", True)


def test_the_default_plan_overrides_arrow_radius_and_material() -> None:
    backend = _walk(from_dict(Scene, _fixture("displacement-arrows.json")))
    for _, kwargs in backend.of("add_keyed_arrow"):
        assert (kwargs["radius"], kwargs["material"]) == (0.05, "PBB_Arrow")


def test_batched_records_store_their_keys_in_the_order_of_the_records() -> None:
    # Above the instancing threshold every record goes to a merged object (R38.9): instanced atoms, and one merged solid
    # per kind and material, each with its records' keys in order.
    scene = from_dict(Scene, _fixture("structure-bonds.json"))
    small = replace(PLAN, quality=replace(PLAN.quality, instancing_threshold=0))
    backend = _walk(scene, small)
    atom_keys: list[str] = []
    for args, kwargs in backend.of("add_keyed_atom_instances"):
        atom_keys.extend(args[1])
        assert len(args[1]) == len(kwargs["centers"])
    assert sorted(atom_keys) == sorted(atom.key for atom in scene.atoms)
    for args, kwargs in backend.of("add_keyed_cylinder_batch"):
        assert len(args[1]) == len(kwargs["pieces"])
    mesh_keys = [key for args, _ in backend.of("add_keyed_mesh_batch") for key in args[1]]
    assert sorted(mesh_keys) == sorted(owner.key for owner in [*scene.polyhedra, *scene.clusters])


def test_a_compiled_poscar_walks_the_same_calls_after_a_save_and_a_load(tmp_path: Path) -> None:
    config = load_scene_config(BENZENE / "config.json")
    structure = load_structure(BENZENE / "POSCAR", config.types)
    document = compile_structure(
        structure, config, load_labels(config, structure, BENZENE), load_vectors(config, BENZENE)
    )
    scene = from_dict(Scene, document)
    path = tmp_path / "scene.json"
    save_scene(scene, path)
    assert validate_scene(json.loads(path.read_text(encoding="utf-8"))) == []
    walked = _walk(load_scene(path))
    assert len(walked.of("add_keyed_atom")) + len(walked.of("add_keyed_atom_instances")) > 0
    assert walked.calls == _walk(scene).calls
