"""Placement groups and the wrap shifts of one frame (phase-4 contract §1.2 and §3): the Python twin of
the one-frame parts of web/src/build/engine/groups.ts and context.ts.

Membership is the connected components of the bond rules over frame 1's neighbor graph, every
edge counted before any window, limit or selection. An atom no rule bonds takes its residue, per atom.
Each atom gets its group and its offset o in whole cells, so p + o is its place in its molecule. Pure:
the neighbor graph comes in, nothing is read from a file."""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np

from ..config import BondRule, SceneConfig
from ..model.wire import Vec3
from ..readers.record import AtomRecord, Structure
from .bonds import NeighborGraph, bond_matches
from .sites import Site, within_window
from .window import snap_fraction

Shift = tuple[int, int, int]


@dataclass(frozen=True, slots=True)
class PlacementGroup:
    """One group: its lowest atom (the walk's start, and the group's name), whether winding makes it
    infinite (its atoms are then placed alone), and whether residues alone built it (no bonds, so it
    never splits)."""

    lowest: int
    infinite: bool
    residue_only: bool


@dataclass(frozen=True, slots=True)
class PlacementGroups:
    group: np.ndarray  # int32, one group id per atom: a dense index into `groups`
    offset: np.ndarray  # int32, shape (atoms, 3): each atom's offset o in whole cells
    groups: list[PlacementGroup]
    # Whether the config keeps molecules whole, or the file's kind does when the config leaves it out.
    whole_molecules: bool


def membership_cutoff(rules: list[BondRule]) -> float:
    """The neighbor search's reach for membership: the longest bond rule's max_distance. Pairs
    beyond it draw no bond, so the search does not need them."""
    return max((rule.max_distance for rule in rules), default=0.0)


def whole_molecules_of(config: SceneConfig, structure: Structure) -> bool:
    """cells.whole_molecules when the config sets it. Else on when the file has residues or no periodic
    axis: a residue names a molecule even in a periodic box. The TS twin is structureKindOf, which reads
    the file's residues and its pbc, not the resolved axes."""
    if config.cell.whole_molecules is not None:
        return config.cell.whole_molecules
    return structure.residues is not None or not any(structure.pbc)


def placement_groups(
    structure: Structure,
    config: SceneConfig,
    periodic: tuple[bool, bool, bool],
    neighbors: NeighborGraph,
) -> PlacementGroups:
    """Groups and offsets of a frame-1 structure. `periodic` are the resolved periodic axes: a residue's
    offsets wrap on these only. `neighbors` is frame 1's graph within membership_cutoff, every edge with
    its shift."""
    count = len(structure.atoms)
    sites = [_site_of(atom, index) for index, atom in enumerate(structure.atoms)]
    adjacency = _bond_adjacency(sites, neighbors, config.bonds)
    component_of, offsets, infinite = _walk_components(adjacency)

    group = np.zeros(count, dtype=np.int32)
    offset = np.zeros((count, 3), dtype=np.int32)
    groups: list[PlacementGroup] = []
    group_of_component: dict[int, int] = {}
    # A residue's group id and its first atom, by the residue's number as the file writes it.
    group_of_residue: dict[int, tuple[int, int]] = {}
    residues = structure.residues

    for a, atom in enumerate(structure.atoms):
        component = component_of[a]
        if component != -1:
            if component not in group_of_component:
                group_of_component[component] = len(groups)
                groups.append(PlacementGroup(lowest=a, infinite=infinite[component], residue_only=False))
            group[a] = group_of_component[component]
            # An infinite component's atoms are placed alone, so they keep zero offsets.
            if not infinite[component]:
                offset[a] = offsets[a]
            continue
        number = None if residues is None else residues[a]
        if number is None:
            group[a] = len(groups)
            groups.append(PlacementGroup(lowest=a, infinite=False, residue_only=False))
            continue
        if number not in group_of_residue:
            group_of_residue[number] = (len(groups), a)
            groups.append(PlacementGroup(lowest=a, infinite=False, residue_only=True))
        group_id, first = group_of_residue[number]
        group[a] = group_id
        offset[a] = _residue_offset(atom.fractional, structure.atoms[first].fractional, periodic)

    return PlacementGroups(
        group=group,
        offset=offset,
        groups=groups,
        whole_molecules=whole_molecules_of(config, structure),
    )


def wrap_shifts(structure: Structure, periodic: tuple[bool, bool, bool], eps: float) -> list[Shift]:
    """Each atom's wrapShift, the shift that puts its wrapped in-cell copy in the cell: -floor(snap(f1))
    per periodic axis, 0 on open axes (§1.2). A structure is not centered, so t1 is zero and frame 1's
    fractions are used as read."""
    return [
        _per_axis(periodic, lambda k, atom=atom: -math.floor(snap_fraction(atom.fractional[k], eps)))
        for atom in structure.atoms
    ]


def n_from_ref(ref_shift: Shift, wrap_shift: Shift) -> Shift:
    """The image shift a ref names: n = refShift + wrapShift (§1.2)."""
    return (ref_shift[0] + wrap_shift[0], ref_shift[1] + wrap_shift[1], ref_shift[2] + wrap_shift[2])


def ref_from_n(n: Shift, wrap_shift: Shift) -> Shift:
    """The ref's shift that names an image shift n: refShift = n - wrapShift (§1.2)."""
    return (n[0] - wrap_shift[0], n[1] - wrap_shift[1], n[2] - wrap_shift[2])


def _site_of(atom: AtomRecord, index: int) -> Site:
    """The site the bond matcher reads: its element and label, and its index for the rules that name
    atoms by index. The matcher does not read the position, so it stays at the origin."""
    return Site(
        index=index,
        element=atom.element,
        label=atom.style_key or atom.element,
        fractional=atom.fractional,
        position=(0.0, 0.0, 0.0),
    )


def _bond_adjacency(
    sites: list[Site], neighbors: NeighborGraph, rules: list[BondRule]
) -> list[list[tuple[int, Shift]]]:
    """Each atom's directed bonds to neighbor images: the pairs some bond rule admits, sorted by
    (neighbor index, shift), the order the walk reads neighbors in."""
    adjacency: list[list[tuple[int, Shift]]] = [[] for _ in sites]
    for from_atom, pairs in neighbors.items():
        for pair in pairs:
            if not any(
                within_window(rule.min_distance, rule.max_distance, pair.distance)
                and bond_matches(rule, sites[from_atom], sites[pair.index])
                for rule in rules
            ):
                continue
            adjacency[from_atom].append((pair.index, pair.shift))
    for edges in adjacency:
        edges.sort(key=lambda edge: (edge[0], edge[1]))
    return adjacency


def _walk_components(
    adjacency: list[list[tuple[int, Shift]]],
) -> tuple[list[int], list[list[int]], list[bool]]:
    """The connected components of the bonds, each walked breadth-first from its lowest atom: a
    neighbor's offset is its parent's plus the bond's shift, and the first route to an atom is the one
    kept. Then every bond is checked: a component with a bond whose shift is not the offset difference
    of its two atoms winds through the cell, so it is infinite. Atoms no bond reaches stay out
    (component -1)."""
    count = len(adjacency)
    component_of = [-1] * count
    offsets = [[0, 0, 0] for _ in range(count)]
    components = 0
    for lowest in range(count):
        if component_of[lowest] != -1 or not adjacency[lowest]:
            continue
        component = components
        components += 1
        component_of[lowest] = component
        queue = [lowest]
        head = 0
        while head < len(queue):
            parent = queue[head]
            head += 1
            for to, shift in adjacency[parent]:
                if component_of[to] != -1:
                    continue
                component_of[to] = component
                offsets[to] = [offsets[parent][k] + shift[k] for k in range(3)]
                queue.append(to)
    infinite = [False] * components
    for from_atom, edges in enumerate(adjacency):
        for to, shift in edges:
            if any(offsets[to][k] - offsets[from_atom][k] != shift[k] for k in range(3)):
                infinite[component_of[from_atom]] = True
    return component_of, offsets, infinite


def _residue_offset(fractional: Vec3, first: Vec3, periodic: tuple[bool, bool, bool]) -> Shift:
    """A residue atom's offset: the whole cell that brings its fraction nearest its residue's first
    atom, per periodic axis. -floor(f - f_first + 0.5) is the TS twin's -Math.round of the difference,
    so a difference of exactly +0.5 takes -1. Python's round would give 0 there, so it is not used
    (change 23)."""
    return _per_axis(periodic, lambda k: -math.floor(fractional[k] - first[k] + 0.5))


def _per_axis(periodic: tuple[bool, bool, bool], value) -> Shift:
    """A shift built per axis: value(k) on a periodic axis, 0 on an open one."""
    return (
        value(0) if periodic[0] else 0,
        value(1) if periodic[1] else 0,
        value(2) if periodic[2] else 0,
    )
