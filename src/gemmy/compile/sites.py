"""Sites: one atom position each. Expansion from the structure, then the fixed steps that decide which sites
exist (README, "Which atoms are shown"): snap and wrap, the display box with boundary copies, the cartesian limits,
and name matching. The arithmetic is in `lattice`."""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass, replace

import numpy as np
from ase import Atoms

from ..config import RuleMatch
from ..model.atoms import FarMask
from ..model.wire import Vec3
from ..readers.record import Structure
from . import lattice


@dataclass(frozen=True, slots=True)
class Site:
    """One atom position. `index` is the unit-cell atom index; images keep it and set `shift`."""

    index: int
    element: str
    label: str  # POSCAR species label, sidecar or labeler; defaults to the element
    fractional: Vec3
    position: Vec3
    shift: tuple[int, int, int] = (0, 0, 0)
    copy: bool = False  # extra boundary copy made by the display box

    def image(self, shift: tuple[int, int, int], cell: np.ndarray) -> Site:
        """This atom translated by an integer lattice shift (relative to the unshifted atom)."""
        moved = lattice.offset(self.position, self.fractional, shift, cell)
        image_shift = (int(shift[0]), int(shift[1]), int(shift[2]))
        return replace(self, position=moved.position, fractional=moved.fractional, shift=image_shift)

    def translate(self, shift: tuple[int, int, int], cell: np.ndarray) -> Site:
        """This site moved by an additional integer lattice shift (shifts accumulate)."""
        moved = lattice.offset(self.position, self.fractional, shift, cell)
        total = (self.shift[0] + shift[0], self.shift[1] + shift[1], self.shift[2] + shift[2])
        return replace(self, position=moved.position, fractional=moved.fractional, shift=total)


PointKey = tuple[int, tuple[int, int, int]]


def point_key(site: Site) -> PointKey:
    """Identity of a point: (base atom index, integer image shift). The single place identity is defined."""
    return (site.index, site.shift)


def site_ref(site: Site, wrap_shift: tuple[int, int, int]) -> str:
    """The atom reference of a site, as `parse_site_ref` reads it. `wrap_shift` is the shift that put the atom
    in the cell; references are relative to that wrapped position, not the raw one."""
    shift_from_wrapped = (site.shift[0] - wrap_shift[0], site.shift[1] - wrap_shift[1], site.shift[2] - wrap_shift[2])
    if any(shift_from_wrapped):
        return f"{site.index}+{'_'.join(str(n) for n in shift_from_wrapped)}"
    return str(site.index)


def name_matches(name: str, site: Site) -> bool:
    """Whether a name (a rule's or a selection's) is this site's species label. Labels only: `C` is not `C_dna`."""
    return name == site.label


def rule_name_matches(match: RuleMatch, name: str, site: Site) -> bool:
    """Whether a rule's name is this site's label (match "labels") or its element (match "elements")."""
    return name == (site.element if match == "elements" else site.label)


def rule_names(match: RuleMatch, names: Iterable[str] | None, site: Site) -> bool:
    """Whether any of a rule's names (its ligands, or its `except` list; none is no names) is this site's label or
    element, as rule_name_matches reads each."""
    return any(rule_name_matches(match, name, site) for name in names or ())


def is_excepted(names: Iterable[str] | None, site: Site) -> bool:
    """Whether a rule's `except` list leaves the site out: a name that is the site's label or its element does, whatever
    the rule's own match (CSS's :not() takes any selector)."""
    return any(name in (site.label, site.element) for name in names or ())


def within_window(low: float, high: float, distance: float) -> bool:
    """Whether a distance lies in a rule's window, bounds included. The bounds and the distance are compared at Float32
    precision, as the trajectory bake compares them (web/src/build/motion-compile/connectivity.ts)."""
    return float(np.float32(low)) <= float(np.float32(distance)) <= float(np.float32(high))


def unit_cell_atoms(structure: Structure, periodic: tuple[bool, bool, bool]) -> Atoms:
    return Atoms(
        symbols=[atom.element for atom in structure.atoms],
        scaled_positions=[atom.fractional for atom in structure.atoms],
        cell=np.asarray(structure.lattice, dtype=float),
        pbc=periodic,
    )


def build_sites(structure: Structure, atoms: Atoms, far: FarMask) -> list[Site]:
    """One site per unit-cell atom, except the far atoms (`far`: no site, so not drawn, centered, windowed, labeled or
    displaced). A site's index is its atom's index in the file."""
    masked = set(far.atoms.tolist())
    positions = np.asarray(atoms.get_positions(), dtype=float)
    scaled = np.asarray(atoms.get_scaled_positions(wrap=False), dtype=float)
    symbols = atoms.get_chemical_symbols()
    keys = [atom.style_key or atom.element for atom in structure.atoms]
    sites: list[Site] = []
    for i, (element, pos, frac) in enumerate(zip(symbols, positions, scaled, strict=True)):
        if i in masked:
            continue
        sites.append(
            Site(
                index=i,
                element=element,
                label=keys[i] if keys else element,
                fractional=(float(frac[0]), float(frac[1]), float(frac[2])),
                position=(float(pos[0]), float(pos[1]), float(pos[2])),
            )
        )
    return sites


def snap_sites(sites: list[Site], cell: np.ndarray, eps: float, periodic: tuple[bool, bool, bool]) -> list[Site]:
    """Pull coordinates within eps of an integer onto it on periodic axes, so a structure written either way is the
    same site."""
    out: list[Site] = []
    for site in sites:
        snapped = lattice.snap(site.fractional, site.position, cell, eps, periodic)
        out.append(site if snapped is None else replace(site, fractional=snapped.fractional, position=snapped.position))
    return out


def wrap_sites(sites: list[Site], cell: np.ndarray, periodic: tuple[bool, bool, bool]) -> list[Site]:
    """Translate each (already snapped) site into [0, 1) on periodic axes. Identity stays (index, shift)."""
    out: list[Site] = []
    for site in sites:
        shift = lattice.wrap_shift(site.fractional, periodic)
        out.append(site.image(shift, cell) if any(shift) else site)
    return out


def base_box(
    sites: list[Site],
    cell: np.ndarray,
    box: dict[str, tuple[float, float]],
    periodic: tuple[bool, bool, bool],
    eps: float,
) -> list[Site]:
    """Sites in the display box (fractional range per axis, default [0, 1], inclusive with eps).

    A periodic atom on a box face is shown on both faces, on an edge 4 times, at a corner 8 times.
    Copies keep the atom's index and differ by an integer shift.
    """
    # The copies of every site are counted before any is made: a box too large for the page is refused here.
    lattice.check_box_sites(
        sum(lattice.box_image_count(site.fractional, box, periodic, eps) for site in sites), len(sites)
    )
    out: list[Site] = []
    for site in sites:
        for n in lattice.box_shifts(site.fractional, box, periodic, eps):
            out.append(replace(site.translate(n, cell), copy=True) if any(n) else site)  # type: ignore[arg-type]
    return out


def select_sites(sites: list[Site], limits: dict[str, tuple[float, float]] | None) -> list[Site]:
    """Keep sites inside the cartesian limits box (all sites when limits is empty)."""
    return [site for site in sites if lattice.within_limits(site.position, limits)]
