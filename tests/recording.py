"""RecordingBackend: implements the full backend Protocol and records every call in order."""

from __future__ import annotations


class RecordingBackend:
    def __init__(self) -> None:
        self.calls: list[tuple] = []

    def _rec(self, name: str, *args, **kwargs) -> None:
        self.calls.append((name, args, kwargs))

    def names(self) -> list[str]:
        return [c[0] for c in self.calls]

    def of(self, name: str) -> list[tuple[tuple, dict]]:
        return [(a, k) for n, a, k in self.calls if n == name]

    # Geometry
    def ensure_material(self, name, spec):
        self._rec("ensure_material", name, spec)

    def add_cylinder(self, name, segment, style):
        self._rec("add_cylinder", name, segment, style)

    def add_keyed_atom(self, name, key, *, center, radius, material, segments, ring_count):
        self._rec(
            "add_keyed_atom",
            name,
            key,
            center=center,
            radius=radius,
            material=material,
            segments=segments,
            ring_count=ring_count,
        )

    def add_keyed_atom_instances(self, name, keys, *, centers, radius, material, segments, ring_count):
        self._rec(
            "add_keyed_atom_instances",
            name,
            list(keys),
            centers=list(centers),
            radius=radius,
            material=material,
            segments=segments,
            ring_count=ring_count,
        )

    def add_keyed_cylinder(self, name, key, *, a, b, radius, material, outline):
        self._rec("add_keyed_cylinder", name, key, a=a, b=b, radius=radius, material=material, outline=outline)

    def add_keyed_dot(self, name, key, *, center, radius, material):
        self._rec("add_keyed_dot", name, key, center=center, radius=radius, material=material)

    def add_keyed_arrow(self, name, key, *, a, b, radius, material, head_radius_ratio, head_length_ratio):
        self._rec(
            "add_keyed_arrow",
            name,
            key,
            a=a,
            b=b,
            radius=radius,
            material=material,
            head_radius_ratio=head_radius_ratio,
            head_length_ratio=head_length_ratio,
        )

    def add_keyed_cylinder_batch(self, name, keys, *, pieces, material, outline):
        self._rec("add_keyed_cylinder_batch", name, list(keys), pieces=list(pieces), material=material, outline=outline)

    def add_keyed_dot_batch(self, name, keys, *, dots, material):
        self._rec("add_keyed_dot_batch", name, list(keys), dots=list(dots), material=material)

    def add_keyed_arrow_batch(self, name, keys, *, arrows, material, head_radius_ratio, head_length_ratio):
        self._rec(
            "add_keyed_arrow_batch",
            name,
            list(keys),
            arrows=list(arrows),
            material=material,
            head_radius_ratio=head_radius_ratio,
            head_length_ratio=head_length_ratio,
        )

    def add_keyed_mesh(self, name, key, *, vertices, faces, material, edge_material, edge_width, ghost):
        self._rec(
            "add_keyed_mesh",
            name,
            key,
            vertices=vertices,
            faces=faces,
            material=material,
            edge_material=edge_material,
            edge_width=edge_width,
            ghost=ghost,
        )

    def add_keyed_mesh_batch(self, name, keys, *, parts, material, edge_material, edge_width, ghost):
        self._rec(
            "add_keyed_mesh_batch",
            name,
            list(keys),
            parts=list(parts),
            material=material,
            edge_material=edge_material,
            edge_width=edge_width,
            ghost=ghost,
        )

    # Stage
    def apply_look(self, look):
        self._rec("apply_look", look)

    def remove_default_cube(self):
        self._rec("remove_default_cube")

    def setup_soft_lighting(self, target, extent, enabled):
        self._rec("setup_soft_lighting", target, extent, enabled)

    def setup_backdrop(self, target, extent, enabled):
        self._rec("setup_backdrop", target, extent, enabled)

    def set_camera(self, camera, extent):
        self._rec("set_camera", camera, extent)

    def set_axes_overlay(self, axes):
        self._rec("set_axes_overlay", axes)

    def configure_renderer(self, quality):
        self._rec("configure_renderer", quality)

    def render_still(self, filepath):
        self._rec("render_still", filepath)

    def get_render_settings(self):
        return {}
