"""Molecules: the groups of atoms that Keep molecules whole (`cells.whole_molecules`) places by their center.

A molecule is a group of atoms joined by the scene's bonds (the visible bond rules, on the unit cell's neighbor graph);
an atom with no bond is a molecule of one and is left out of the groups, since placing it by its center is placing it
by itself. Each atom of a molecule carries the lattice shift that makes the molecule contiguous (`unwrap`), so its
center, the mean of the unwrapped positions, does not depend on which side of a periodic face the file wrote each atom.
The TS twin is web/src/compile/molecules.ts; the readers give no residues here, so the residue rule is the page's only.
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass, field, replace

import numpy as np

from ..config import BondRule, SceneConfig
from ..scene import Vec3
from . import lattice
from .bonds import NeighborGraph, add_shifts, best_bond_rule
from .sites import Site, base_box

Shift = tuple[int, int, int]


@dataclass(frozen=True, slots=True)
class Molecules:
    """The molecules of two or more atoms, each as its atom indices in ascending order, and the unwrap shift of every
    atom in them."""

    groups: list[list[int]] = field(default_factory=list)
    unwrap: dict[int, Shift] = field(default_factory=dict)


def bonded_molecules(by_index: dict[int, Site], graph: NeighborGraph, rules: list[BondRule]) -> Molecules:
    """The connected components of the bonds the rules draw. Each is walked from its lowest atom, and an atom takes the
    shift of the first bond that reaches it (a component that wraps round the cell has no better unwrap)."""
    unwrap: dict[int, Shift] = {}
    groups: list[list[int]] = []
    for start in sorted(by_index):
        if start in unwrap:
            continue
        unwrap[start] = (0, 0, 0)
        queue = deque([start])
        members = [start]
        while queue:
            i = queue.popleft()
            for nb in graph.get(i, []):
                if nb.index in unwrap or best_bond_rule(rules, by_index[i], by_index[nb.index], nb.distance) is None:
                    continue
                unwrap[nb.index] = add_shifts(unwrap[i], nb.shift)
                queue.append(nb.index)
                members.append(nb.index)
        if len(members) > 1:
            groups.append(sorted(members))
    return Molecules(groups, {i: unwrap[i] for group in groups for i in group})


def center_of(group: list[int], unwrap: dict[int, Shift], by_index: dict[int, Site]) -> Vec3:
    """The molecule's center in fractions of the cell: the mean of its atoms' unwrapped fractional positions."""
    total = np.zeros(3)
    for i in group:
        total += np.asarray(by_index[i].fractional, dtype=float) + np.asarray(unwrap[i], dtype=float)
    mean = total / len(group)
    return (float(mean[0]), float(mean[1]), float(mean[2]))


def whole_box(
    sites: list[Site],
    molecules: Molecules,
    by_index: dict[int, Site],
    cell: np.ndarray,
    box: dict[str, tuple[float, float]],
    periodic: tuple[bool, bool, bool],
    eps: float,
) -> list[Site]:
    """`sites` (each atom wrapped into the cell) with the molecules placed by their centers: a molecule is shown once
    for each lattice shift that puts its center in the display box, every atom moved by that shift from its unwrapped
    place. An atom with no molecule is windowed on its own, as `base_box` does with `cells.whole_molecules` off. The
    copy on the cell's own side is the molecule's place; the others are boundary copies. Atoms keep ascending index
    order."""
    placed: dict[int, list[Site]] = {}
    for group in molecules.groups:
        center = center_of(group, molecules.unwrap, by_index)
        own = lattice.wrap_shift(center, periodic)
        shifts = lattice.box_shifts(center, box, periodic, eps)
        lattice.check_box_sites(len(shifts) * len(group), len(group))
        for i in group:
            moved = []
            for n in shifts:
                site = by_index[i].image(add_shifts(molecules.unwrap[i], n), cell)  # type: ignore[arg-type]
                moved.append(replace(site, copy=tuple(n) != own))
            placed[i] = moved
    for site in base_box([s for s in sites if s.index not in placed], cell, box, periodic, eps):
        placed.setdefault(site.index, []).append(site)
    return [moved for site in sites for moved in placed.get(site.index, [])]


def window_sites(
    wrapped: list[Site],
    by_index: dict[int, Site],
    graph: NeighborGraph,
    cell: np.ndarray,
    config: SceneConfig,
    periodic: tuple[bool, bool, bool],
) -> list[Site]:
    """The sites inside the display box: each atom on its own, or, with cells.whole_molecules, each molecule by its
    center."""
    box, eps = config.cell.box, config.cell.eps
    if not config.cell.whole_molecules:
        return base_box(wrapped, cell, box, periodic, eps)
    return whole_box(wrapped, bonded_molecules(by_index, graph, config.bonds), by_index, cell, box, periodic, eps)
