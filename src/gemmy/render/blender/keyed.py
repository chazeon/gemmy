"""Keyed geometry for the walk (R31.1, R37.6, R38.9). Each method takes the record's key as a named input and builds
the object with the v5 method of the same concern. An object is named by the walk's short name, never by its key.

A single object stores `gemmy_key`. Instanced atoms store `gemmy_keys` in instance order. A merged solid stores
`gemmy_keys` and `gemmy_key_faces`, the first polygon index of each key. Blender custom properties hold no list of
strings, so `gemmy_keys` is the JSON text of the list; `gemmy_key_faces` is a list of ints.
"""

from __future__ import annotations

import json

from ...geom import arrow_parts, cylinder_pose, place_mesh, unit_cone, unit_cylinder, unit_sphere
from ..protocols import CylinderStyle


def _merge(owners):
    """The merged (vertices, faces, first) of owners (key, vertices, faces), in order: each owner's faces index its own
    vertices, and `first` is the first polygon index of each owner."""
    vertices, faces, first = [], [], []
    for _, part_vertices, part_faces in owners:
        base = len(vertices)
        first.append(len(faces))
        vertices.extend(part_vertices)
        faces.extend(tuple(base + i for i in face) for face in part_faces)
    return vertices, faces, first


class KeyedMixin:
    def _tag(self, name: str, **props) -> None:
        """Store properties on the object `name`. A piece with no length makes no object, so there is nothing to tag."""
        obj = self._bpy.data.objects.get(name)
        if obj is None:
            return
        for prop, value in props.items():
            obj[prop] = value

    def _add_merged_keyed(self, name: str, owners, *, material: str, outline: bool, smooth: bool = False) -> None:
        """One merged solid of owners (key, vertices, faces) with the keys stored on it."""
        vertices, faces, first = _merge(owners)
        self._add_merged(name, vertices, faces, material, outline=outline, smooth=smooth)
        self._tag(name, gemmy_keys=json.dumps([key for key, _, _ in owners]), gemmy_key_faces=first)

    def add_keyed_atom(
        self, name: str, key: str, *, center, radius: float, material: str, segments: int, ring_count: int
    ) -> None:
        self.add_atom(name, center, radius, material, segments=segments, ring_count=ring_count)
        self._tag(name, gemmy_key=key)

    def add_keyed_atom_instances(
        self, name: str, keys, *, centers, radius: float, material: str, segments: int, ring_count: int
    ) -> None:
        self.add_atom_instances(name, centers, radius, material, segments=segments, ring_count=ring_count)
        self._tag(name, gemmy_keys=json.dumps(list(keys)))

    def add_keyed_cylinder(self, name: str, key: str, *, a, b, radius: float, material: str, outline: bool) -> None:
        self.add_cylinder(name, (a, b), CylinderStyle(radius, material, outline))
        self._tag(name, gemmy_key=key)

    def add_keyed_dot(self, name: str, key: str, *, center, radius: float, material: str) -> None:
        self.add_dot(name, center, radius, material)
        self._tag(name, gemmy_key=key)

    def add_keyed_arrow(
        self,
        name: str,
        key: str,
        *,
        a,
        b,
        radius: float,
        material: str,
        head_radius_ratio: float,
        head_length_ratio: float,
    ) -> None:
        self.add_arrow(
            name,
            a,
            b,
            radius,
            material,
            head_radius_ratio=head_radius_ratio,
            head_length_ratio=head_length_ratio,
        )
        self._tag(f"{name}_shaft", gemmy_key=key)
        self._tag(f"{name}_head", gemmy_key=key)

    def add_keyed_cylinder_batch(self, name: str, keys, *, pieces, material: str, outline: bool) -> None:
        unit = unit_cylinder()
        owners = []
        for key, (a, b, radius) in zip(keys, pieces, strict=True):
            pose = cylinder_pose(a, b)
            if pose is None:
                continue
            vertices, faces = [], []
            place_mesh(unit, pose.center, pose.rotation, (radius, radius, pose.length), vertices, faces)
            owners.append((key, vertices, faces))
        self._add_merged_keyed(name, owners, material=material, outline=outline)

    def add_keyed_dot_batch(self, name: str, keys, *, dots, material: str) -> None:
        unit = unit_sphere()
        owners = []
        for key, (center, radius) in zip(keys, dots, strict=True):
            vertices, faces = [], []
            place_mesh(unit, center, (1.0, 0.0, 0.0, 0.0), (radius,) * 3, vertices, faces)
            owners.append((key, vertices, faces))
        self._add_merged_keyed(name, owners, material=material, outline=False, smooth=True)

    def add_keyed_arrow_batch(
        self, name: str, keys, *, arrows, material: str, head_radius_ratio: float, head_length_ratio: float
    ) -> None:
        cylinder, cone = unit_cylinder(), unit_cone()
        owners = []
        for key, (a, b, radius) in zip(keys, arrows, strict=True):
            parts = arrow_parts(a, b, radius, head_length_ratio)
            if parts is None:
                continue
            shaft = cylinder_pose(a, parts.shaft_end)
            head = radius * head_radius_ratio
            vertices, faces = [], []
            place_mesh(cylinder, shaft.center, shaft.rotation, (radius, radius, shaft.length), vertices, faces)
            place_mesh(cone, parts.head_center, parts.rotation, (head, head, parts.head_length), vertices, faces)
            owners.append((key, vertices, faces))
        self._add_merged_keyed(name, owners, material=material, outline=False)

    def add_keyed_mesh(
        self,
        name: str,
        key: str,
        *,
        vertices,
        faces,
        material: str,
        edge_material: str | None,
        edge_width: float,
        ghost: bool,
    ) -> None:
        self.add_mesh(name, vertices, faces, material, edge_material=edge_material, edge_width=edge_width, ghost=ghost)
        self._tag(name, gemmy_key=key)

    def add_keyed_mesh_batch(
        self,
        name: str,
        keys,
        *,
        parts,
        material: str,
        edge_material: str | None,
        edge_width: float,
        ghost: bool,
    ) -> None:
        vertices, faces, first = _merge([(key, *part) for key, part in zip(keys, parts, strict=True)])
        self.add_mesh(name, vertices, faces, material, edge_material=edge_material, edge_width=edge_width, ghost=ghost)
        self._tag(name, gemmy_keys=json.dumps(list(keys)), gemmy_key_faces=first)
