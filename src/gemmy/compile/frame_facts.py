"""The facts of a structure's one frame (phase-4 contract §5.2): the Python twin of structureFacts in
web/src/build/engine/frame-facts.ts, at t = 0 with no centering. The stages of assemble_frame.py read only these: the
sites by index, the file's atoms (for refs and their far ones), the cell, the placed images, the neighbor graph and the
hull at a center image.

The order is the TS order (§4 stage 1): the neighbor graph and the far atoms are searched on the positions as read,
before snapping and wrapping. The membership graph is searched within membership_cutoff, apart from the drawing cutoff
(§3). The window tests are window.py's at h = 0, where a start and a hold are the same test.
"""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, replace
from typing import Any

import numpy as np

from ..config import PolyhedronRule, SceneConfig, resolved_periodic
from ..model.wire import Vec3
from ..readers.record import Structure
from .bonds import NeighborGraph, bond_cutoff, build_neighbor_graph, cell_array
from .far_atoms import far_mask
from .groups import PlacementGroups, membership_cutoff, placement_groups, wrap_shifts
from .labels import apply_label_elements, apply_labels
from .polyhedra import PolyhedronSpec, find_polyhedra
from .selection import CheckedRef, CheckedRefs, FileAtoms, check_refs, resolve_center
from .sites import PointKey, Site, build_sites, point_key, snap_sites, unit_cell_atoms
from .window import (
    CartesianLimits,
    Window,
    atom_shifts,
    center_shifts,
    image_within_limits,
    limits_of,
    snap_fraction,
    window_for,
)

Shift = tuple[int, int, int]


def place_of(rules: Sequence[Any], rule: Any) -> int:
    """A rule's place in its config list, by identity: two equal rules are two rules (§6.2). A styled copy of a rule
    has no place of its own, so the caller keeps the place with the copy."""
    return next(i for i, candidate in enumerate(rules) if candidate is rule)


@dataclass(frozen=True, slots=True)
class Hull:
    """A center's hull before style: its spec (None when it has none), the rule's place in config.polyhedra, and the
    message the rule book gives for a center whose ligands have no hull (None otherwise)."""

    spec: PolyhedronSpec | None
    rule_index: int
    warning: str | None


@dataclass(frozen=True, slots=True)
class FrameFacts:
    """The facts of one structure frame. `by_index` holds the unshifted, snapped site of every atom the search keeps
    (the origin of every image); `placed` the images inside the window, each with its copy flag."""

    by_index: dict[int, Site]
    file: FileAtoms
    cell: np.ndarray
    periodic: tuple[bool, bool, bool]
    window: Window
    # The shift that wrapped each atom into the cell on frame 1: refs are relative to it (§1.2).
    wrap_shift: dict[int, Shift]
    placed: list[Site]
    graph: NeighborGraph
    polyhedra: list[PolyhedronRule]
    # The config's refs, checked against this structure (change 19): the frame's compile reads its refs from here only.
    refs: CheckedRefs
    # The hulls already built, by (center point, rule place): a center's hull is searched once.
    hulls: dict[tuple[PointKey, int], Hull] = field(default_factory=dict, compare=False)

    def resolve_ref(self, ref: CheckedRef) -> Site:
        """The site a ref names: the atom wrapped into the cell, shifted by the ref (selection.resolve_center)."""
        return resolve_center(ref, self.by_index, self.file, self.cell, self.periodic)

    def hull_at(self, center: Site, rule: PolyhedronRule) -> Hull:
        """The hull of one center and rule, before style and before the copy gate's warning: the rule book's search on
        the graph and the window, memoized per center and rule."""
        rule_index = place_of(self.polyhedra, rule)
        key = (point_key(center), rule_index)
        if key not in self.hulls:
            warnings: list[str] = []
            specs = find_polyhedra([center], self.by_index, self.graph, [rule], self.cell, warnings)
            self.hulls[key] = Hull(
                spec=specs[0] if specs else None,
                rule_index=rule_index,
                warning=warnings[0] if warnings else None,
            )
        return self.hulls[key]


def structure_facts(structure: Structure, config: SceneConfig, labels: Mapping[int, str]) -> FrameFacts:
    """The facts of a structure: its sites, window and placement on frame 1, the neighbor graph of the cell and the
    hulls built on demand. `labels` are the file's label overrides (source index -> label). The config's refs are
    checked first (change 19)."""
    refs = check_refs(config, structure.pbc, structure.made_up_box)
    periodic = resolved_periodic(config.cell, structure.pbc)
    atoms = unit_cell_atoms(structure, periodic)
    cell = cell_array(atoms)
    eps = config.cell.eps
    cutoff = bond_cutoff(config)
    graph = build_neighbor_graph(atoms, cutoff)
    far = far_mask(atoms, cutoff)
    placement = placement_groups(
        structure, config, periodic, build_neighbor_graph(atoms, membership_cutoff(config.bonds))
    )
    labeled = apply_label_elements(apply_labels(build_sites(structure, atoms, far), labels), config.labels.elements)
    base = snap_sites(labeled, cell, eps, periodic)
    window = window_for(config.cell.box, periodic)
    placed = _placed_images(base, placement, cell, periodic, window, limits_of(config.cell.cartesian_limits), eps)
    return FrameFacts(
        by_index={site.index: site for site in base},
        file=FileAtoms(len(structure.atoms), far),
        cell=cell,
        periodic=periodic,
        window=window,
        wrap_shift=dict(enumerate(wrap_shifts(structure, periodic, eps))),
        placed=placed,
        graph=graph,
        polyhedra=config.polyhedra,
        refs=refs,
    )


def _placed_images(
    base: list[Site],
    placement: PlacementGroups,
    cell: np.ndarray,
    periodic: tuple[bool, bool, bool],
    window: Window,
    limits: CartesianLimits,
    eps: float,
) -> list[Site]:
    """The images inside the window, in file order, each atom's in test order (§2, §3). A placement group of two or more
    finite atoms, with whole molecules on, is placed by its center: each member is shown at its offset from the center's
    image, cut by the limits one by one. Every other atom is placed alone."""
    members_of: dict[int, list[Site]] = {}
    for site in base:
        members_of.setdefault(int(placement.group[site.index]), []).append(site)
    by_atom: dict[int, list[Site]] = {}
    grouped: set[int] = set()
    for group_id, members in members_of.items():
        group = placement.groups[group_id]
        if not placement.whole_molecules or group.infinite or len(members) < 2:
            continue
        grouped.update(member.index for member in members)
        center = _center_of(members, placement.offset)
        own_wrap = _wrap_of(center, periodic, eps)
        for test in center_shifts(center, window, eps):
            # A copy is an image the group's own wrap does not give (R12.3): the center's shift decides it for every
            # member.
            copy = test != own_wrap
            for member in members:
                shift = tuple(int(placement.offset[member.index][k]) + test[k] for k in range(3))
                if image_within_limits(member.fractional, shift, cell, limits):
                    by_atom.setdefault(member.index, []).append(replace(member.image(shift, cell), copy=copy))
    for site in base:
        if site.index in grouped:
            continue
        # An atom alone is a copy when its shift is not the one that wraps it into the cell (R12.3).
        wrap = _wrap_of(site.fractional, periodic, eps)
        for shift in atom_shifts(site.fractional, window, eps):
            if image_within_limits(site.fractional, shift, cell, limits):
                by_atom.setdefault(site.index, []).append(replace(site.image(shift, cell), copy=shift != wrap))
    return [image for site in base for image in by_atom.get(site.index, [])]


def _center_of(members: list[Site], offset: np.ndarray) -> Vec3:
    """The mean of p + o over a group's members, in fractions (§3): p the snapped fraction, o the member's offset."""
    center = [0.0, 0.0, 0.0]
    for member in members:
        for axis in range(3):
            center[axis] += (member.fractional[axis] + offset[member.index][axis]) / len(members)
    return (center[0], center[1], center[2])


def _wrap_of(fraction: Vec3, periodic: tuple[bool, bool, bool], eps: float) -> Shift:
    """The shift that wraps a point into the cell on the periodic axes: -floor(snap(f)). It is the rule of
    groups.wrap_shifts for one point, so a group center takes the same wrap an atom would."""
    wrap = [-math.floor(snap_fraction(f, eps)) if periodic[axis] else 0 for axis, f in enumerate(fraction)]
    return (wrap[0], wrap[1], wrap[2])
