"""The structure a reader gives: plain records, the same shape for every reader backend and for the compile stages."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field

from ..scene import Vec3

# The axes a file says are periodic (R25), per lattice vector a, b, c.
Pbc = tuple[bool, bool, bool]

# A cell with less volume has no cell. A structure with atoms and no cell gets a made-up one (box_around).
NO_VOLUME = 1e-9
# The space the made-up box leaves between its atoms and each of its six faces, in angstroms. The same value as
# NO_CELL_MARGIN in web/src/structure/made-up-box.ts (tests/test_shared_constants.py checks they match).
NO_CELL_MARGIN = 2.0
# An occupancy within this of 1 is whole (a CIF's rounding is not a vacancy).
WHOLE_TOLERANCE = 1e-6


@dataclass(slots=True)
class AtomRecord:
    element: str
    fractional: Vec3
    style_key: str | None = None


@dataclass(slots=True)
class PartialSite:
    """A kept site whose occupants are not one species at occupancy 1 (R12): the index of its atom, and each occupant's
    symbol with its occupancy, the largest share first."""

    index: int
    occupants: dict[str, float]


@dataclass(slots=True)
class Structure:
    comment: str
    lattice: tuple[Vec3, Vec3, Vec3]
    # The axes the file says are periodic (R25). A config that omits cell.periodic takes these.
    pbc: Pbc
    atoms: list[AtomRecord]
    # The kept sites that are partly occupied (R12); empty unless the file has an occupancy table.
    partial: list[PartialSite] = field(default_factory=list)


def no_cell_error(name: str) -> ValueError:
    """The refusal of a read that has neither a cell nor an atom to put a made-up cell around."""
    return ValueError(f"{name} has no cell; give it a lattice (non-periodic axes can be a box around the atoms).")


def zero_cell_error(name: str) -> ValueError:
    """The refusal of a file whose positions are fractions of its cell (a POSCAR, an XDATCAR, a CIF) when the cell is
    zero: the fractions have no place. The TS twin is zeroCellError in web/src/structure/made-up-box.ts."""
    return ValueError(f"{name}: its cell is zero, so its fractional positions have no place")


def box_around(positions: Sequence[Vec3]) -> tuple[tuple[Vec3, Vec3, Vec3], list[Vec3]]:
    """The made-up cell of a structure with no cell, and its atoms' fractional coordinates in it: an axis-aligned box
    around the atoms' extent with NO_CELL_MARGIN on every side (each side is the extent + 2 x NO_CELL_MARGIN). The
    box's corner is the origin, so the atoms are translated by it and keep their distances. The TS twin is boxAround in
    web/src/structure/made-up-box.ts."""
    lows = [min(p[k] for p in positions) - NO_CELL_MARGIN for k in range(3)]
    sides = [max(p[k] for p in positions) + NO_CELL_MARGIN - lows[k] for k in range(3)]
    lattice = ((sides[0], 0.0, 0.0), (0.0, sides[1], 0.0), (0.0, 0.0, sides[2]))
    fractional = [float_triple([(p[k] - lows[k]) / sides[k] for k in range(3)]) for p in positions]
    return lattice, fractional


def cell_and_fractional(
    name: str, cell, scaled_positions, positions, pbc, fractional_file: bool = False
) -> tuple[tuple[Vec3, Vec3, Vec3], list[Vec3], Pbc]:
    """A read's lattice rows, each atom's fractional position and periodic axes. A cell with no volume and at least one
    atom is made up around the atoms and is periodic on no axis (box_around); with no atom it is refused. A file whose
    positions are fractions of its cell (`fractional_file`: a POSCAR, an XDATCAR, a CIF) has no positions to put a box
    around, so it is refused too. `scaled_positions` is a function, since a cell with no volume cannot give them."""
    a, b, c = lattice_rows(cell)
    volume = (
        a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])
    )
    if abs(volume) >= NO_VOLUME:
        return (a, b, c), [float_triple(p) for p in scaled_positions()], pbc_triple(pbc)
    if len(positions) == 0:
        raise no_cell_error(name)
    if fractional_file:
        raise zero_cell_error(name)
    lattice, fractional = box_around([float_triple(p) for p in positions])
    return lattice, fractional, (False, False, False)


def pbc_triple(values) -> Pbc:
    """The three periodic flags of a reader's atoms (an array or a sequence of bools) as a bool triple."""
    x, y, z = values
    return (bool(x), bool(y), bool(z))


def float_triple(values) -> Vec3:
    """Three numbers (an array row or a tuple) as a float triple."""
    x, y, z = values
    return (float(x), float(y), float(z))


def lattice_rows(cell) -> tuple[Vec3, Vec3, Vec3]:
    """The three lattice rows of a cell (an array or nested sequence) as float triples."""
    return tuple(float_triple(row) for row in cell)


def partial_sites(
    occupancy: Mapping[str, Mapping[str, float]] | None, kinds: Sequence[int] | None
) -> list[PartialSite]:
    """The partly occupied sites of a CIF (R12). `occupancy` is the binding's or ASE's table (a row of the asymmetric
    unit -> {symbol: occupancy}) and `kinds` gives each atom's row. An atom is partial when its row is not one species
    at occupancy 1. No table (a CIF with no occupancy column) gives none."""
    if not occupancy or kinds is None:
        return []
    sites = []
    for index, kind in enumerate(kinds):
        row = occupancy.get(str(int(kind)))
        if row is None or _is_whole(row):
            continue
        ranked = sorted(((symbol, float(share)) for symbol, share in row.items()), key=lambda item: (-item[1], item[0]))
        sites.append(PartialSite(index=index, occupants=dict(ranked)))
    return sites


def _is_whole(row: Mapping[str, float]) -> bool:
    return len(row) == 1 and abs(float(next(iter(row.values()))) - 1.0) <= WHOLE_TOLERANCE


def partial_note(sites: Sequence[PartialSite]) -> str | None:
    """The one line that says a read's partly occupied sites (R12): the page's message line and `gemmy compile`'s
    warning both show it. None when there are none. The wording is web/src/structure/partial.ts's partialNote, and the
    contract test holds both to the same text."""
    if not sites:
        return None
    count = len(sites)
    kind = "mixed" if all(len(site.occupants) > 1 for site in sites) else "partly occupied"
    first = " over ".join(f"{symbol} {_share_text(share)}" for symbol, share in sites[0].occupants.items())
    kept = f"kept the larger share ({first})" if count == 1 else f"kept the larger share at each (first: {first})"
    noun = "site" if count == 1 else "sites"
    return f"{count} {kind} {noun}: {kept}. Partial occupancy isn't drawn."


def _share_text(share: float) -> str:
    return f"{round(share, 6):g}"
