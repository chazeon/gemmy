"""The structure a reader gives: plain records, the same shape for every reader backend and for the compile stages."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field

from ..model.wire import Vec3

# The axes a file says are periodic (R25), per lattice vector a, b, c.
Pbc = tuple[bool, bool, bool]

# A cell with less volume has no cell. A structure with atoms and no cell gets a made-up one (box_around).
NO_VOLUME = 1e-9
# The space the made-up box leaves between its atoms and each of its six faces, in angstroms. The same value as
# NO_CELL_MARGIN in web/src/core/geom/made-up-box.ts (tests/py-config/test_shared_constants.py checks they match).
NO_CELL_MARGIN = 2.0
# An occupancy within this of 1 is whole (a CIF's rounding is not a vacancy).
WHOLE_TOLERANCE = 1e-6


@dataclass(slots=True)
class AtomRecord:
    element: str
    fractional: Vec3
    style_key: str | None = None
    # The file's own id of the atom, as written (R0, R16): a name compared as text. None when the file has none.
    source_id: str | None = None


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
    # The source origin (R1): the point the file's positions are measured from, in the file's frame. Zeros when the file
    # has none.
    origin: Vec3 = (0.0, 0.0, 0.0)
    # True when the reader made the box (a file with no cell, box_around): its axes are open, and its corner is not a
    # cell origin the file gave.
    made_up_box: bool = False
    # The made-up box's corner (box_around): the point the box starts at, in the file's frame, which is the origin TS's
    # made-up box has (R27; the TS twin is madeUpCorner). None when the file has a cell.
    made_up_corner: Vec3 | None = None
    # Each atom's residue number, or None when the file gives the atom none, and None for the whole field when the file
    # has no residues at all. Atoms of one residue share a number: the residue is the file's membership (a PDB's chain,
    # residue number, insertion code and name; a GRO's residue number), numbered in first-seen order. TS's chemfiles
    # reads can leave one atom with no residue while its neighbours keep theirs (a PDB line whose residue number is not
    # a number), so the per-atom None is part of the contract, as TS has it.
    residues: tuple[int | None, ...] | None = None


def no_cell_error(name: str) -> ValueError:
    """The refusal of a read that has neither a cell nor an atom to put a made-up cell around."""
    return ValueError(f"{name} has no cell; give it a lattice (non-periodic axes can be a box around the atoms).")


def zero_cell_error(name: str) -> ValueError:
    """The refusal of a file whose positions are fractions of its cell (a POSCAR, an XDATCAR, a CIF) when the cell is
    zero: the fractions have no place. The TS twin is zeroCellError in web/src/core/geom/made-up-box.ts."""
    return ValueError(f"{name}: its cell is zero, so its fractional positions have no place")


def box_around(positions: Sequence[Vec3]) -> tuple[tuple[Vec3, Vec3, Vec3], list[Vec3], Vec3]:
    """The made-up cell of a structure with no cell: its lattice, its atoms' fractional coordinates in it, its corner.
    The box is axis-aligned around the atoms' extent with NO_CELL_MARGIN on every side (each side is the extent + 2 x
    NO_CELL_MARGIN). The corner is the minimum minus the margin: the atoms keep their coordinates, and the box starts
    below them (R27). The TS twin is boxAround in web/src/core/geom/made-up-box.ts, which returns the same corner."""
    lows = [min(p[k] for p in positions) - NO_CELL_MARGIN for k in range(3)]
    sides = [max(p[k] for p in positions) + NO_CELL_MARGIN - lows[k] for k in range(3)]
    lattice = ((sides[0], 0.0, 0.0), (0.0, sides[1], 0.0), (0.0, 0.0, sides[2]))
    fractional = [float_triple([(p[k] - lows[k]) / sides[k] for k in range(3)]) for p in positions]
    return lattice, fractional, float_triple(lows)


def cell_and_fractional(
    name: str, cell, scaled_positions, positions, pbc, fractional_file: bool = False
) -> tuple[tuple[Vec3, Vec3, Vec3], list[Vec3], Pbc, Vec3 | None]:
    """A read's lattice rows, each atom's fractional position, periodic axes and the corner of the box made up around
    the atoms (None when the file has a cell). A cell with no volume and at least one atom is made up around the atoms
    and is periodic on no axis (box_around); with no
    atom it is refused. A file whose positions are fractions of its cell (`fractional_file`: a POSCAR, an XDATCAR, a
    CIF) has no positions to put a box around, so it is refused too. `scaled_positions` is a function, since a cell with
    no volume cannot give them."""
    a, b, c = lattice_rows(cell)
    volume = (
        a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])
    )
    if abs(volume) >= NO_VOLUME:
        return (a, b, c), [float_triple(p) for p in scaled_positions()], pbc_triple(pbc), None
    if len(positions) == 0:
        raise no_cell_error(name)
    if fractional_file:
        raise zero_cell_error(name)
    lattice, fractional, corner = box_around([float_triple(p) for p in positions])
    return lattice, fractional, (False, False, False), corner


def with_image_flags(fractional: Sequence[Vec3], flags: Sequence[Sequence[int]], pbc: Pbc) -> list[Vec3]:
    """The fractional positions with each atom's image flags added on the periodic axes (R2): the exact position, which
    the read does not fold back into the cell."""
    return [
        (
            f[0] + (n[0] if pbc[0] else 0),
            f[1] + (n[1] if pbc[1] else 0),
            f[2] + (n[2] if pbc[2] else 0),
        )
        for f, n in zip(fractional, flags, strict=True)
    ]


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
    warning both show it. None when there are none. The wording is web/src/read/structure/partial.ts's partialNote, and
    the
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
