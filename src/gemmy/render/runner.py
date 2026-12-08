"""Helpers the walk (walk.py) draws with: the axis triple, the plain material, the camera in recentered coordinates,
the box outline and the lattice directions. The render walk itself is walk.py, and every backend Protocol method it
calls is in protocols.py."""

from __future__ import annotations

import dataclasses
from collections.abc import Sequence
from typing import TypeVar

from ..geom import cell_box_edges, cross, length, normalize
from ..model.wire import MaterialStyle, Vec3
from ..settings import Camera, RenderPlan
from .looks import ortho_scale
from .materials import resolve_shader
from .protocols import CylinderStyle

T = TypeVar("T")

AXES_HUB_MATERIAL = "PBB_Axes_Hub"
CARTESIAN: tuple[Vec3, Vec3, Vec3] = ((1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0))
# Dash and dot sizes, in bond radii, with a floor (Angstrom) so thin bonds still read as broken lines.
DASH_LENGTH, DASH_GAP, DASH_MIN = 6.0, 4.0, 0.1
DOT_RADIUS, DOT_SPACING, DOT_SPACING_MIN = 1.6, 8.0, 0.12


def three(items: Sequence[T]) -> tuple[T, T, T]:
    """The items of an axis triple as a tuple; a list of another length is a bug and fails here."""
    first, second, third = items
    return first, second, third


def plain_material(color, roughness: float, alpha: float = 1.0) -> MaterialStyle:
    return MaterialStyle(type="principled", base_color=color, roughness=roughness, metallic=0.0, alpha=alpha)


def local_camera(camera: Camera, center: tuple[float, float, float]) -> Camera:
    """Camera target in recentered coordinates (None means the center, i.e. the origin)."""
    if camera.target is None:
        return dataclasses.replace(camera, target=(0.0, 0.0, 0.0))
    t = camera.target
    return dataclasses.replace(camera, target=(t[0] - center[0], t[1] - center[1], t[2] - center[2]))


def add_box_edges(box, name: str, material: str, style, backend, plan: RenderPlan, center, extent: float) -> None:
    backend.ensure_material(
        material,
        resolve_shader(plain_material(style.color, 0.5, style.color[3]), srgb=plan.look.srgb_colors, matte=True),
    )
    # Line width is a fraction of the image height; the frame is ortho_scale wide (square-ish images).
    radius = 0.5 * style.width * ortho_scale(extent, plan.shots[0].camera.zoom)
    n = 0
    for a, b in cell_box_edges(box.origin, box.vectors):
        local_a = tuple(a[i] - center[i] for i in range(3))
        local_b = tuple(b[i] - center[i] for i in range(3))
        backend.add_cylinder(f"{name}_{n}", (local_a, local_b), CylinderStyle(radius, material, outline=False))
        n += 1


def lattice_directions(vectors) -> tuple[Vec3, Vec3, Vec3]:
    """Unit directions of the box vectors. A flat display box (e.g. one layer, z range [0, 0]) has a zero
    vector; that axis then takes the normal of the other two."""
    vecs = list(vectors)
    for i in range(3):
        if length(vecs[i]) < 1e-9:
            vecs[i] = cross(vecs[(i + 1) % 3], vecs[(i + 2) % 3])
    return three([normalize(v) for v in vecs])
