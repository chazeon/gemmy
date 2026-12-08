"""The keyed Blender methods (render/blender/keyed.py) store the record keys on the objects they make (R31.1, R38.9). No
bpy here: a stub keeps the objects in a dict and stands in for the v5 methods the keyed ones build on, so the tags, the
merged faces and the first face index of each key are checked directly."""

from __future__ import annotations

import json
from types import SimpleNamespace

from gemmy.geom import unit_cylinder
from gemmy.render.blender.keyed import KeyedMixin, _merge


class _Stub(KeyedMixin):
    def __init__(self) -> None:
        self._bpy = SimpleNamespace(data=SimpleNamespace(objects={}))
        self.merged: list[tuple[str, list, list]] = []

    def _add_merged(self, name, vertices, faces, material, *, outline, smooth=False):
        self.merged.append((name, vertices, faces))
        self._bpy.data.objects[name] = {}

    def add_mesh(self, name, vertices, faces, material, *, edge_material=None, edge_width=0.05, ghost=False):
        self.merged.append((name, vertices, faces))
        self._bpy.data.objects[name] = {}

    def add_cylinder(self, name, segment, style):
        a, b = segment
        if a != b:  # as the v5 method: a zero-length cylinder makes no object
            self._bpy.data.objects[name] = {}

    @property
    def objects(self) -> dict:
        return self._bpy.data.objects


def test_merge_offsets_each_owners_faces_and_records_their_first_face() -> None:
    owners = [
        ("a", [(0.0, 0.0, 0.0), (1.0, 0.0, 0.0), (0.0, 1.0, 0.0)], [(0, 1, 2)]),
        ("b", [(0.0, 0.0, 1.0), (1.0, 0.0, 1.0), (0.0, 1.0, 1.0), (1.0, 1.0, 1.0)], [(0, 1, 2), (1, 3, 2)]),
    ]
    vertices, faces, first = _merge(owners)
    assert len(vertices) == 7
    assert faces == [(0, 1, 2), (3, 4, 5), (4, 6, 5)]
    assert first == [0, 1]


def test_a_single_cylinder_stores_its_key_and_a_zero_length_one_stores_nothing() -> None:
    stub = _Stub()
    stub.add_keyed_cylinder(
        "bond_0", "0@0,0,0|1@0,0,0|0", a=(0, 0, 0), b=(1, 0, 0), radius=0.1, material="m", outline=True
    )
    stub.add_keyed_cylinder("bond_1", "gone", a=(0, 0, 0), b=(0, 0, 0), radius=0.1, material="m", outline=True)
    assert stub.objects["bond_0"] == {"gemmy_key": "0@0,0,0|1@0,0,0|0"}
    assert "bond_1" not in stub.objects


def test_a_merged_cylinder_solid_stores_its_keys_and_each_keys_first_face() -> None:
    stub = _Stub()
    pieces = [((0, 0, 0), (1, 0, 0), 0.1), ((2, 0, 0), (2, 0, 0), 0.1), ((0, 2, 0), (0, 3, 0), 0.1)]
    stub.add_keyed_cylinder_batch("cylinders_m", ["k1", "k2", "k3"], pieces=pieces, material="m", outline=True)
    solid = stub.objects["cylinders_m"]
    assert json.loads(solid["gemmy_keys"]) == ["k1", "k3"]
    assert solid["gemmy_key_faces"] == [0, len(unit_cylinder()[1])]


def test_a_merged_mesh_batch_stores_each_owners_key_and_first_face() -> None:
    stub = _Stub()
    triangle = ([(0.0, 0.0, 0.0), (1.0, 0.0, 0.0), (0.0, 1.0, 0.0)], [(0, 1, 2)])
    stub.add_keyed_mesh_batch(
        "solids_m",
        ["p0", "c0"],
        parts=[triangle, triangle],
        material="m",
        edge_material=None,
        edge_width=0.05,
        ghost=False,
    )
    solid = stub.objects["solids_m"]
    assert json.loads(solid["gemmy_keys"]) == ["p0", "c0"]
    assert solid["gemmy_key_faces"] == [0, 1]
    assert stub.merged[0][2] == [(0, 1, 2), (3, 4, 5)]
