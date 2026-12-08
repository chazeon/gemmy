"""The backend contract: the Protocols a render backend implements (render/blender is the Blender one). The walk
(render/walk.py) calls them in order; all methods are mandatory, and the walk never probes a backend with
`hasattr`. `AxesSpec` is what the Stage gets for the axis indicator: the data, not the Blender objects."""

from __future__ import annotations

import dataclasses
from typing import Protocol

from ..model.wire import Vec3
from ..settings import Camera, Quality
from .looks import Look
from .materials import ShaderSpec


@dataclasses.dataclass(frozen=True)
class AxesSpec:
    """The axis indicator: label, world direction (unit) and material name for each of three axes, each axis's
    shader before any depth fade, the origin ball's material, and the color the depth fade mixes toward."""

    labels: tuple[str, str, str]
    directions: tuple[Vec3, Vec3, Vec3]
    materials: tuple[str, str, str]
    size: float
    margin: float
    shaders: tuple[ShaderSpec, ShaderSpec, ShaderSpec]
    hub: str  # material of the origin ball
    background: Vec3  # the world color as the frame shows it: an axis fades toward it
    font: str | None = None  # label font file; None = Blender's built-in font


@dataclasses.dataclass(frozen=True)
class CylinderStyle:
    """How a cylinder is drawn: its radius, its material, and whether the outline pass draws it."""

    radius: float
    material: str
    outline: bool


class Geometry(Protocol):
    """Everything that creates scene content. All methods are mandatory."""

    def ensure_material(self, name: str, spec: ShaderSpec) -> None: ...

    def add_cylinder(self, name: str, segment: tuple[Vec3, Vec3], style: CylinderStyle) -> None:
        """A cylinder along `segment` (from its first point to its second)."""

    # The keyed methods (R31.1, R37.6, R38.9): the walk's calls. Each takes the record's key as a named input; an
    # object is named by a short per-collection name, never by its key. A single object stores `gemmy_key`; a batched
    # object stores `gemmy_keys` in its records' order, and a merged solid also `gemmy_key_faces` (the first polygon
    # index of each key). Only the walk calls these.

    def add_keyed_atom(
        self, name: str, key: str, *, center: Vec3, radius: float, material: str, segments: int, ring_count: int
    ) -> None:
        """One atom object (a linked duplicate). It stores `gemmy_key`."""

    def add_keyed_atom_instances(
        self,
        name: str,
        keys: list[str],
        *,
        centers: list[Vec3],
        radius: float,
        material: str,
        segments: int,
        ring_count: int,
    ) -> None:
        """Instanced atoms in one object, `centers` in the order of `keys`. It stores `gemmy_keys` in instance order."""

    def add_keyed_cylinder(
        self, name: str, key: str, *, a: Vec3, b: Vec3, radius: float, material: str, outline: bool
    ) -> None:
        """One cylinder object. It stores `gemmy_key`."""

    def add_keyed_dot(self, name: str, key: str, *, center: Vec3, radius: float, material: str) -> None:
        """One outline-free dot object. It stores `gemmy_key`."""

    def add_keyed_arrow(
        self,
        name: str,
        key: str,
        *,
        a: Vec3,
        b: Vec3,
        radius: float,
        material: str,
        head_radius_ratio: float,
        head_length_ratio: float,
    ) -> None:
        """One arrow (its shaft and head objects, both storing `gemmy_key`)."""

    def add_keyed_cylinder_batch(
        self, name: str, keys: list[str], *, pieces: list[tuple[Vec3, Vec3, float]], material: str, outline: bool
    ) -> None:
        """Many cylinders of one material as one merged solid; `pieces` (a, b, radius) follow `keys`."""

    def add_keyed_dot_batch(self, name: str, keys: list[str], *, dots: list[tuple[Vec3, float]], material: str) -> None:
        """Many outline-free dots of one material as one merged solid; `dots` (center, radius) follow `keys`."""

    def add_keyed_arrow_batch(
        self,
        name: str,
        keys: list[str],
        *,
        arrows: list[tuple[Vec3, Vec3, float]],
        material: str,
        head_radius_ratio: float,
        head_length_ratio: float,
    ) -> None:
        """Many outline-free arrows of one material as one merged solid; `arrows` (a, b, radius) follow `keys`."""

    def add_keyed_mesh(
        self,
        name: str,
        key: str,
        *,
        vertices: list[Vec3],
        faces: list[tuple[int, int, int]],
        material: str,
        edge_material: str | None,
        edge_width: float,
        ghost: bool,
    ) -> None:
        """One polyhedron or cluster mesh. It stores `gemmy_key`."""

    def add_keyed_mesh_batch(
        self,
        name: str,
        keys: list[str],
        *,
        parts: list[tuple[list[Vec3], list[tuple[int, int, int]]]],
        material: str,
        edge_material: str | None,
        edge_width: float,
        ghost: bool,
    ) -> None:
        """Many polyhedra of one material as one merged solid; `parts` (vertices, faces) follow `keys`."""


class Stage(Protocol):
    """Look, lighting, camera and output. All methods are mandatory."""

    def apply_look(self, look: Look) -> None: ...

    def remove_default_cube(self) -> None: ...

    def setup_soft_lighting(self, target: Vec3, extent: float, enabled: bool) -> None: ...

    def setup_backdrop(self, target: Vec3, extent: float, enabled: bool) -> None: ...

    def set_camera(self, camera: Camera, extent: float) -> None: ...

    def set_axes_overlay(self, axes: AxesSpec | None) -> None: ...

    def configure_renderer(self, quality: Quality) -> None: ...

    def render_still(self, filepath: str) -> None: ...

    def get_render_settings(self) -> dict[str, str | int]: ...


class SceneBackend(Geometry, Stage, Protocol):
    """The full backend contract the runner drives."""
