"""Selection: restrict the base set by label, index or polyhedron shell, and the check every ref passes."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from ..config import PolyhedronRule, SceneConfig, SelectConfig, resolved_periodic
from ..model.atoms import FarMask
from .bonds import NeighborGraph
from .polyhedra import find_polyhedra
from .sites import Site, name_matches, point_key, wrap_sites

Shift = tuple[int, int, int]
AXES = ("a", "b", "c")


class SelectionError(ValueError):
    """The select block refers to an atom that does not exist."""


@dataclass(frozen=True, slots=True)
class FileAtoms:
    """The file's atoms as a ref names them: how many there are, and which are far (no site, so not drawn)."""

    count: int
    far: FarMask


@dataclass(frozen=True, slots=True)
class CheckedRef:
    """An atom reference that check_ref accepted: its atom, and its shift in whole cells from the wrapped copy (None for
    the atom itself). Only check_ref makes one, so a resolver annotated with CheckedRef cannot be given a raw ref."""

    index: int
    shift: Shift | None


@dataclass(frozen=True, slots=True)
class CheckedRefs:
    """The refs of a config, each checked (check_refs): the highlight's centers, the select's shell and the
    displacements'
    shells, in config order."""

    highlight: list[CheckedRef]
    select: CheckedRef | None
    displacements: list[CheckedRef]


def _missing_atom(index: int, file: FileAtoms, absent: str) -> SelectionError:
    """The error for an atom a ref names that has no site: it is far outside the cell, or else not in the file (`absent`
    says so)."""
    if index in file.far.atoms:
        return SelectionError(f"atom {index} is far outside the cell and not drawn")
    return SelectionError(absent)


def parse_site_ref(ref: int | str) -> tuple[int, Shift | None]:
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


def check_ref(ref: int | str, field: str, periodic: tuple[bool, bool, bool]) -> CheckedRef:
    """The ref, parsed and checked (change 19): a shift may run only along a periodic axis. The error names `field`, the
    config's path to the ref (`highlight.shell_of[1]`)."""
    try:
        index, shift = parse_site_ref(ref)
    except SelectionError as error:
        raise SelectionError(f"{field}: {error}") from None
    for axis, step in enumerate(shift or ()):
        if step and not periodic[axis]:
            raise SelectionError(f"{field}: {ref!r} shifts along {AXES[axis]}, an open axis")
    return CheckedRef(index, shift)


def _field_refs(
    field: str, value: int | str | list[int | str] | None, periodic: tuple[bool, bool, bool]
) -> list[CheckedRef]:
    """The refs one `shell_of` value names, checked: a list's items are `field[i]`, one value is `field` itself."""
    if value is None:
        return []
    if isinstance(value, list):
        return [check_ref(ref, f"{field}[{i}]", periodic) for i, ref in enumerate(value)]
    return [check_ref(value, field, periodic)]


def check_refs(config: SceneConfig, pbc: tuple[bool, bool, bool], made_up: bool) -> CheckedRefs:
    """Every ref of the config, checked against the source facts before a read or a revision is compiled (change 19).
    The axes are those `cells.periodic` or the file's pbc make periodic; a made-up box's axes are all open, so a
    config that makes one periodic is an error naming `cells.periodic`."""
    periodic = resolved_periodic(config.cell, pbc)
    if made_up and any(periodic):
        axis = AXES[periodic.index(True)]
        raise SelectionError(f"cells.periodic: a made-up box has open axes, so axis {axis} cannot be periodic")
    shell = config.select.shell_of
    return CheckedRefs(
        highlight=_field_refs("highlight.shell_of", config.highlight.shell_of, periodic),
        select=None if shell is None else check_ref(shell, "select.shell_of", periodic),
        displacements=_field_refs("displacements.shell_of", config.displacements.shell_of, periodic),
    )


def resolve_center(
    ref: CheckedRef, by_index: dict[int, Site], file: FileAtoms, cell: np.ndarray, periodic: tuple[bool, bool, bool]
) -> Site:
    """The atom `ref` names. It is the atom wrapped into the cell, wherever the window or whole_molecules places its
    copies; a shift in `ref` moves it by whole lattice vectors from there."""
    if ref.index not in by_index:
        raise _missing_atom(ref.index, file, f"atom {ref.index} does not exist; the structure has {file.count} atoms")
    (center,) = wrap_sites([by_index[ref.index]], cell, periodic)
    return center if ref.shift is None else center.translate(ref.shift, cell)


def polyhedron_shell(
    ref: CheckedRef,
    by_index: dict[int, Site],
    file: FileAtoms,
    graph: NeighborGraph,
    rules: list[PolyhedronRule],
    cell: np.ndarray,
    periodic: tuple[bool, bool, bool],
) -> tuple[Site, list[Site]]:
    """Center `ref` (see resolve_center) and its polyhedron ligands."""
    center = resolve_center(ref, by_index, file, cell, periodic)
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
    shell: CheckedRef | None,
    by_index: dict[int, Site],
    file: FileAtoms,
    graph: NeighborGraph,
    rules: list[PolyhedronRule],
    cell: np.ndarray,
    periodic: tuple[bool, bool, bool],
) -> list[Site]:
    """Keep sites matching `labels`/`indices` (all box copies), plus the exact shell of `shell` (the select's shell_of,
    checked). A shell is the center and the ligand images of its polyhedra, so only that one polyhedron's atoms are
    added. Bonds and polyhedra later add whatever else they need. Empty selection returns `shown` unchanged.

    `indices` are unit-cell atom indices.
    """
    if not select.labels and not select.indices and shell is None:
        return shown
    for index in select.indices:
        if index not in by_index:
            raise _missing_atom(index, file, f"select refers to atom {index}, but the structure has {file.count} atoms")
    wanted = set(select.indices)
    kept = [s for s in shown if s.index in wanted or any(name_matches(label, s) for label in select.labels)]
    if shell is not None:
        center, ligands = polyhedron_shell(shell, by_index, file, graph, rules, cell, periodic)
        have = {point_key(s) for s in kept}
        kept.extend(s for s in (center, *ligands) if point_key(s) not in have)
    return kept
