"""The render walk (phase-4 contract §6, step 4c.1): a Scene into the backend Protocol calls.

`build_scene_with_backend` makes the backend calls in one fixed order: the look, the materials, the atoms, the
bonds and arrows, the meshes, the cell boxes, then the lights, camera and axes.
The walk reads keyed records: a point is found by its key, a topology's faces index its own points, and a bond with two
materials splits at its midpoint, the half on points[0] taking materials[0]. The walk draws through the keyed backend
methods (render/protocols.py): each object has a short per-collection name (atom_3, bond_7_2), never its record's key,
and it carries the key. The helpers that do not read the scene's shape (the box outline, the camera
transform, the dash and dot sizes) live in runner.py and are imported.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from ..geom import arrow_span, bounds, dash_halves, dash_segments, dot_halves, midpoint, shrink
from ..model.scene import Arrow, Bond, Scene
from ..model.scene_file import load_scene
from ..model.wire import Vec3
from ..settings import RenderPlan
from .materials import resolve_shader, shade_bands
from .protocols import AxesSpec, SceneBackend
from .runner import (
    AXES_HUB_MATERIAL,
    CARTESIAN,
    DASH_GAP,
    DASH_LENGTH,
    DASH_MIN,
    DOT_RADIUS,
    DOT_SPACING,
    DOT_SPACING_MIN,
    add_box_edges,
    lattice_directions,
    local_camera,
    plain_material,
    three,
)


@dataclass(frozen=True)
class KeyedPiece:
    """One drawn piece of a record: a cylinder or arrow from `a` to `b`, or a dot at `a`. `name` is the walk's short
    object name, `key` the record's key, which the object carries."""

    kind: str  # "cylinder" | "dot" | "arrow"
    name: str
    key: str
    a: Vec3
    b: Vec3
    radius: float
    material: str
    outline: bool = False


def scene_bounds(scene: Scene) -> tuple[Vec3, float]:
    """Center and size (bounding-box diagonal) of the points and the arrow spans, computed once."""
    positions_of = {point.key: point.position for point in scene.points}
    positions = list(positions_of.values())
    for arrow in scene.arrows:
        positions.extend(arrow_span(positions_of[arrow.point], arrow.vector, arrow.anchor))
    return bounds(positions)


def _add_materials(scene: Scene, backend: SceneBackend, plan: RenderPlan) -> tuple[str | None, str | None, set[str]]:
    """Create every material. A polyhedron or cluster material takes the polyhedron look (see-through when blended);
    bonds and arrows keep the plain look. The last result is the materials that render see-through."""
    look = plan.look
    ghosts: set[str] = set()
    mesh_materials = {polyhedron.material for polyhedron in scene.polyhedra} | {c.material for c in scene.clusters}
    bands = shade_bands(look.toon_bands, look.shadow)
    for name, style in scene.materials.items():
        mesh = plan.polyhedron if name in mesh_materials else None
        spec = resolve_shader(style, polyhedron=mesh, srgb=look.srgb_colors, bands=bands)
        if spec.blended:
            ghosts.add(name)
        backend.ensure_material(name, spec)
    edge_material = arrow_material = None
    if plan.polyhedron.edge_color is not None:
        edge_material = "PBB_PolyEdge"
        edge = plain_material(plan.polyhedron.edge_color, 0.4)
        backend.ensure_material(edge_material, resolve_shader(edge, srgb=look.srgb_colors))
    if plan.arrows.color is not None:
        arrow_material = "PBB_Arrow"
        arrow = plain_material(plan.arrows.color, 0.35)
        backend.ensure_material(arrow_material, resolve_shader(arrow, srgb=look.srgb_colors, bands=bands))
    return edge_material, arrow_material, ghosts


def _add_atoms(scene: Scene, backend: SceneBackend, point_map: dict[str, Vec3], quality) -> None:
    """Linked duplicates by default, one object per atom named atom_<its index>. Above the threshold, Geometry Nodes
    instancing with one object per element, radius and material, which stores its atoms' keys in instance order. An
    atom's element is its point's."""
    elements = {point.key: point.element for point in scene.points}
    if len(scene.atoms) > quality.instancing_threshold:
        grouped: dict[tuple[str, float, str], tuple[list[str], list[Vec3]]] = {}
        for atom in scene.atoms:
            keys, centers = grouped.setdefault((elements[atom.point], atom.radius, atom.material), ([], []))
            keys.append(atom.key)
            centers.append(point_map[atom.point])
        for index, ((element, radius, material), (keys, centers)) in enumerate(grouped.items()):
            backend.add_keyed_atom_instances(
                f"atoms_{index}_{element}",
                keys,
                centers=centers,
                radius=radius,
                material=material,
                segments=quality.sphere_segments,
                ring_count=quality.sphere_rings,
            )
        return
    for index, atom in enumerate(scene.atoms):
        backend.add_keyed_atom(
            f"atom_{index}",
            atom.key,
            center=point_map[atom.point],
            radius=atom.radius,
            material=atom.material,
            segments=quality.sphere_segments,
            ring_count=quality.sphere_rings,
        )


def _bond_pieces(bond: Bond, a: Vec3, b: Vec3, *, name: str) -> list[KeyedPiece]:
    """A bond's pieces under the short name `name` (bond_<its index>): a cylinder, its dashes or its dots, each carrying
    the bond's key. A bond with two materials splits at its midpoint, the half on points[0] taking materials[0]; dashes
    and dots follow the same split. A bond with one material is one object."""
    r = bond.radius
    pair = bond.materials if bond.materials is not None else (bond.material, bond.material)
    split = bond.materials is not None
    key = bond.key
    if bond.line_style == "dashed":
        dash = max(DASH_LENGTH * r, DASH_MIN)
        gap = dash * DASH_GAP / DASH_LENGTH
        if not split:
            return [
                KeyedPiece("cylinder", f"{name}_{k}", key, s, e, r, pair[0])
                for k, (s, e) in enumerate(dash_segments(a, b, dash, gap))
            ]
        return [
            KeyedPiece("cylinder", f"{name}_{k}", key, s, e, r, pair[half])
            for k, (s, e, half) in enumerate(dash_halves(a, b, dash, gap))
        ]
    if bond.line_style == "dotted":
        dots = dot_halves(a, b, max(DOT_SPACING * r, DOT_SPACING_MIN))
        return [
            KeyedPiece("dot", f"{name}_{k}", key, center, center, DOT_RADIUS * r, pair[half])
            for k, (center, half) in enumerate(dots)
        ]
    if not split:
        return [KeyedPiece("cylinder", name, key, a, b, r, pair[0], outline=True)]
    mid = midpoint(a, b)
    return [
        KeyedPiece("cylinder", f"{name}_a", key, a, mid, r, pair[0], outline=True),
        KeyedPiece("cylinder", f"{name}_b", key, mid, b, r, pair[1], outline=True),
    ]


def _arrow_pieces(
    arrows: list[Arrow], point_map: dict[str, Vec3], plan: RenderPlan, arrow_material: str | None
) -> list[KeyedPiece]:
    """An arrow is a drawn arrow (`arrow`) or a line (`line`, a thinner cylinder with an outline), named arrow_<its
    index>. The plan's arrow color and radius override the record's material and radius, as the v5 runner does."""
    pieces: list[KeyedPiece] = []
    for index, arrow in enumerate(arrows):
        start, end = arrow_span(point_map[arrow.point], arrow.vector, arrow.anchor)
        radius = arrow.radius if plan.arrows.radius is None else plan.arrows.radius
        material = arrow_material or arrow.material
        if arrow.mode == "arrow":
            pieces.append(KeyedPiece("arrow", f"arrow_{index}", arrow.key, start, end, radius, material))
        else:
            line = KeyedPiece("cylinder", f"arrow_{index}", arrow.key, start, end, radius * 0.7, material, outline=True)
            pieces.append(line)
    return pieces


def _add_keyed_pieces(backend: SceneBackend, pieces: list[KeyedPiece], *, plan: RenderPlan, quality) -> None:
    """Bonds, dashes, dots and arrows: one object each, or one merged object per (kind, outline, material) above the
    threshold. Solid cylinders keep their outline; dashes, dots and arrows stay outline-free."""
    arrows = plan.arrows
    if len(pieces) <= quality.instancing_threshold:
        for p in pieces:
            if p.kind == "cylinder":
                backend.add_keyed_cylinder(
                    p.name, p.key, a=p.a, b=p.b, radius=p.radius, material=p.material, outline=p.outline
                )
            elif p.kind == "dot":
                backend.add_keyed_dot(p.name, p.key, center=p.a, radius=p.radius, material=p.material)
            else:
                backend.add_keyed_arrow(
                    p.name,
                    p.key,
                    a=p.a,
                    b=p.b,
                    radius=p.radius,
                    material=p.material,
                    head_radius_ratio=arrows.head_radius_ratio,
                    head_length_ratio=arrows.head_length_ratio,
                )
        return
    groups: dict[tuple[str, bool, str], list[KeyedPiece]] = {}
    for p in pieces:
        groups.setdefault((p.kind, p.outline, p.material), []).append(p)
    for (kind, outline, material), group in groups.items():
        name = f"{kind}s_{material}" + ("" if outline or kind != "cylinder" else "_free")
        keys = [p.key for p in group]
        if kind == "cylinder":
            backend.add_keyed_cylinder_batch(
                name, keys, pieces=[(p.a, p.b, p.radius) for p in group], material=material, outline=outline
            )
        elif kind == "dot":
            backend.add_keyed_dot_batch(name, keys, dots=[(p.a, p.radius) for p in group], material=material)
        else:
            backend.add_keyed_arrow_batch(
                name,
                keys,
                arrows=[(p.a, p.b, p.radius) for p in group],
                material=material,
                head_radius_ratio=arrows.head_radius_ratio,
                head_length_ratio=arrows.head_length_ratio,
            )


def _add_meshes(
    scene: Scene,
    backend: SceneBackend,
    point_map: dict[str, Vec3],
    plan: RenderPlan,
    edge_material: str | None,
    ghosts: set[str],
) -> None:
    """One mesh per polyhedron (polyhedron_<index>) and per cluster (cluster_<index>), drawn from its own topology: the
    topology's points are the vertices and its faces index them, so a ring's fan uses the centroid the topology lists.
    One object each, or one merged solid per material above the threshold, storing its owners' keys."""
    topologies = {topology.key: topology for topology in scene.topologies}
    owners = [(f"polyhedron_{i}", p) for i, p in enumerate(scene.polyhedra)]
    owners += [(f"cluster_{i}", c) for i, c in enumerate(scene.clusters)]
    shown = []
    for name, owner in owners:
        topology = topologies[owner.topology]
        vertices = shrink([point_map[key] for key in topology.points], plan.polyhedron.scale)
        shown.append((name, owner.key, owner.material, vertices, topology.faces))
    style = {"edge_material": edge_material, "edge_width": plan.polyhedron.edge_width}
    if len(shown) <= plan.quality.instancing_threshold:
        for name, key, material, vertices, faces in shown:
            backend.add_keyed_mesh(
                name, key, vertices=vertices, faces=faces, material=material, ghost=material in ghosts, **style
            )
        return
    groups: dict[str, list] = {}
    for _, key, material, vertices, faces in shown:
        groups.setdefault(material, []).append((key, vertices, faces))
    for material, members in groups.items():
        backend.add_keyed_mesh_batch(
            f"solids_{material}",
            [key for key, _, _ in members],
            parts=[(vertices, faces) for _, vertices, faces in members],
            material=material,
            ghost=material in ghosts,
            **style,
        )


def _add_cell_boxes(scene: Scene, backend: SceneBackend, plan: RenderPlan, center: Vec3, extent: float) -> None:
    """The unit cell's outline and the display box's, each drawn when the plan shows it. A made-up box (a file with no
    cell) starts with its unit-cell outline hidden (contract §2), so a scene with `made_up_box` draws no cell outline,
    and the made-up box itself has no outline of its own."""
    if plan.cell_box.show and (scene.made_up_box is None or plan.cell_box.explicit):
        add_box_edges(scene.cell, "cell_box", "PBB_CellBox", plan.cell_box, backend, plan, center, extent)
    if plan.display_box.show:
        add_box_edges(
            scene.display_box, "display_box", "PBB_DisplayBox", plan.display_box, backend, plan, center, extent
        )


def _axes_spec(scene: Scene, backend: SceneBackend, plan: RenderPlan) -> AxesSpec | None:
    """The axis indicator: Cartesian x, y, z, or the cell's a, b, c. The cell is never absent in (a made-up box has
    one too), so the lattice axes always have their vectors."""
    axes = plan.axes
    if not axes.enabled:
        return None
    if axes.kind == "xyz":
        labels, directions = ("x", "y", "z"), CARTESIAN
    else:
        labels = ("a", "b", "c")
        directions = lattice_directions(scene.cell.vectors)
    look = plan.look
    materials, shaders = [], []
    for label, color in zip(labels, look.axis_colors, strict=True):
        name = f"PBB_Axis_{label}"
        shader = resolve_shader(plain_material((*color, 1.0), 1.0), matte=True, srgb=look.srgb_colors)
        backend.ensure_material(name, shader)
        materials.append(name)
        shaders.append(shader)
    backend.ensure_material(
        AXES_HUB_MATERIAL,
        resolve_shader(plain_material(plan.cell_box.color, 0.5), matte=True, srgb=look.srgb_colors),
    )
    background = tuple(channel * look.world_strength for channel in look.world_color)
    return AxesSpec(
        labels=labels,
        directions=directions,
        materials=three(materials),
        size=axes.size,
        margin=axes.margin,
        shaders=three(shaders),
        hub=AXES_HUB_MATERIAL,
        background=three(background),
        font=axes.font,
    )


def build_scene_with_backend(scene: Scene, backend: SceneBackend, plan: RenderPlan) -> None:
    """Populate the backend from a scene. Points are recentered here, so the camera target is always the origin."""
    center, extent = scene_bounds(scene)
    point_map = {
        p.key: (p.position[0] - center[0], p.position[1] - center[1], p.position[2] - center[2]) for p in scene.points
    }
    quality = plan.quality
    target = (0.0, 0.0, 0.0)

    backend.apply_look(plan.look)
    if plan.remove_default_cube:
        backend.remove_default_cube()
    edge_material, arrow_material, ghosts = _add_materials(scene, backend, plan)

    _add_atoms(scene, backend, point_map, quality)
    bond_pieces = [
        piece
        for index, bond in enumerate(scene.bonds)
        for piece in _bond_pieces(bond, point_map[bond.points[0]], point_map[bond.points[1]], name=f"bond_{index}")
    ]
    arrow_pieces = _arrow_pieces(scene.arrows, point_map, plan, arrow_material)
    _add_keyed_pieces(backend, [*bond_pieces, *arrow_pieces], plan=plan, quality=quality)
    _add_meshes(scene, backend, point_map, plan, edge_material, ghosts)

    _add_cell_boxes(scene, backend, plan, center, extent)

    backend.setup_soft_lighting(target, extent, plan.soft_lighting)
    backend.setup_backdrop(target, extent, plan.look.backdrop)
    backend.set_camera(local_camera(plan.shots[0].camera, center), extent)
    backend.set_axes_overlay(_axes_spec(scene, backend, plan))


def render_plan(plan: RenderPlan, backend: SceneBackend) -> Scene:
    """Load the scene named by the plan, build it, and render every requested view."""
    scene = load_scene(plan.scene)
    build_scene_with_backend(scene, backend, plan)
    backend.configure_renderer(plan.quality)
    center, extent = scene_bounds(scene)
    for shot in plan.shots:
        if shot.output is None:
            continue
        output = Path(shot.output)
        output.parent.mkdir(parents=True, exist_ok=True)
        backend.set_camera(local_camera(shot.camera, center), extent)
        backend.render_still(str(output))
    return scene
