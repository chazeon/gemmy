"""Selection: restrict the base set by label, index or polyhedron shell."""

from __future__ import annotations

import numpy as np

from ..config import PolyhedronRule, SelectConfig
from .bonds import NeighborGraph
from .polyhedra import find_polyhedra
from .sites import Site, name_matches, point_key, wrap_sites


class SelectionError(ValueError):
    """The select block refers to an atom that does not exist."""


def parse_site_ref(ref: int | str) -> tuple[int, tuple[int, int, int] | None]:
    """`5` -> (5, None); `"5+1_0_-1"` -> (5, (1, 0, -1)): atom 5's image shifted by whole lattice vectors."""
    if isinstance(ref, int):
        return ref, None
    head, sep, tail = str(ref).partition("+")
    try:
        index = int(head)
        if not sep:
            return index, None
        sx, sy, sz = (int(v) for v in tail.split("_"))
    except ValueError:
        raise SelectionError(f"bad atom reference {ref!r}; use an index like 5 or an image like '5+1_0_0'") from None
    return index, (sx, sy, sz)


def resolve_center(
    ref: int | str, by_index: dict[int, Site], cell: np.ndarray, periodic: tuple[bool, bool, bool]
) -> Site:
    """The atom `ref` names. It is the atom wrapped into the cell, wherever the window or whole_molecules places its
    copies; a shift in `ref` (parse_site_ref) moves it by whole lattice vectors from there."""
    index, shift = parse_site_ref(ref)
    if index not in by_index:
        raise SelectionError(f"atom {index} does not exist; the structure has {len(by_index)} atoms")
    (center,) = wrap_sites([by_index[index]], cell, periodic)
    return center if shift is None else center.translate(shift, cell)


def polyhedron_shell(
    ref: int | str,
    by_index: dict[int, Site],
    graph: NeighborGraph,
    rules: list[PolyhedronRule],
    cell: np.ndarray,
    periodic: tuple[bool, bool, bool],
) -> tuple[Site, list[Site]]:
    """Center `ref` (see resolve_center) and its polyhedron ligands."""
    center = resolve_center(ref, by_index, cell, periodic)
    ligands: list[Site] = []
    seen: set = set()
    for spec in find_polyhedra([center], by_index, graph, rules, cell):
        for s in spec.ligands:
            if point_key(s) not in seen:
                seen.add(point_key(s))
                ligands.append(s)
    return center, ligands


def apply_selection(
    shown: list[Site],
    select: SelectConfig,
    by_index: dict[int, Site],
    graph: NeighborGraph,
    rules: list[PolyhedronRule],
    cell: np.ndarray,
    periodic: tuple[bool, bool, bool],
) -> list[Site]:
    """Keep sites matching `labels`/`indices` (all box copies), plus the exact shell of `shell_of`.

    `indices` are unit-cell atom indices; `shell_of` also accepts an image like "5+1_0_0". A shell is
    the center and the ligand images of its polyhedra, so only that one polyhedron's atoms are added. Bonds and
    polyhedra later add whatever else they need. Empty selection returns `shown` unchanged.
    """
    if not select.is_active():
        return shown
    for index in select.indices:
        if index not in by_index:
            raise SelectionError(f"select refers to atom {index}, but the structure has {len(by_index)} atoms")
    wanted = set(select.indices)
    kept = [s for s in shown if s.index in wanted or any(name_matches(label, s) for label in select.labels)]
    if select.shell_of is not None:
        center, ligands = polyhedron_shell(select.shell_of, by_index, graph, rules, cell, periodic)
        have = {point_key(s) for s in kept}
        kept.extend(s for s in (center, *ligands) if point_key(s) not in have)
    return kept
