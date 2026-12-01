"""LAMMPS dump text, read by both reader backends. The backends give positions, cells and type numbers; this module
gives what they do not: a dump's last complete frame, with the columns it needs and the element column neutral (R3,
R4, R8, R13 in docs/plans/reader-contract.md). The frame comes from the scanner (readers/scan), which is the one place
the dump grammar lives. Nothing here imports ASE or numpy."""

from __future__ import annotations

from dataclasses import dataclass

from .scan.classify import dump_header
from .scan.driver import last_complete_frame
from .text import split_lines
from .typemap import Identity

# The coordinate triplets of a dump (R3), in the order a frame is read with: the first one a frame has is its own.
PLAIN = ("x", "y", "z")
SCALED = ("xs", "ys", "zs")
UNWRAPPED = ("xu", "yu", "zu")
SCALED_UNWRAPPED = ("xsu", "ysu", "zsu")
COORDINATE_TRIPLETS = (PLAIN, SCALED, UNWRAPPED, SCALED_UNWRAPPED)
SCALED_TRIPLETS = (SCALED, SCALED_UNWRAPPED)
# The element column of a dump is replaced with this before a backend reads it: the backend must not fail on a symbol
# gemmy does not know, since the element is decided by the map or gemmy's rule (R8, R13).
NEUTRAL_ELEMENT = "X"


@dataclass(frozen=True)
class DumpFrame:
    """The last complete frame of a dump: its header lines (every block before ATOMS), its ATOMS columns, the coordinate
    triplet it is read with, and its rows in id order."""

    header: tuple[str, ...]
    columns: tuple[str, ...]
    triplet: tuple[str, str, str]
    rows: tuple[tuple[str, ...], ...]

    @property
    def scaled(self) -> bool:
        """Whether the triplet holds fractions of the cell (already measured from the box origin)."""
        return self.triplet in SCALED_TRIPLETS

    def types(self) -> list[int] | None:
        """Each atom's type number, or None when the frame has no type column."""
        type_column = self._column("type")
        if type_column is None:
            return None
        return [int(row[type_column]) for row in self.rows]

    def identities(self) -> list[Identity]:
        """Each atom's element label (the element column) and mass (the mass column), for the no-map rule. A column the
        frame lacks gives None."""
        label_column = self._column("element")
        mass_column = self._column("mass")
        identities = []
        for row in self.rows:
            label = None if label_column is None else row[label_column]
            mass = None if mass_column is None else float(row[mass_column])
            identities.append(Identity(label=label, mass=mass))
        return identities

    def neutralized_element_column(self) -> str:
        """The frame as a backend reads it: its header, then only its chosen coordinate triplet, and the element column
        neutral. The map or gemmy's rule decides the elements, so a backend's own element reading is not used."""
        other_triplets = {name for triplet in COORDINATE_TRIPLETS if triplet != self.triplet for name in triplet}
        kept = [i for i, name in enumerate(self.columns) if name not in other_triplets]
        item_line = "ITEM: ATOMS " + " ".join(self.columns[i] for i in kept)
        lines = [*self.header, item_line]
        lines += [" ".join(self._neutral_value(row, i) for i in kept) for row in self.rows]
        return "\n".join(lines) + "\n"

    def _column(self, name: str) -> int | None:
        """The index of the named ATOMS column, or None when the frame has no such column."""
        return self.columns.index(name) if name in self.columns else None

    def _neutral_value(self, row: tuple[str, ...], column: int) -> str:
        """The row's value at `column`, or the neutral element symbol when that column is the element column."""
        return NEUTRAL_ELEMENT if self.columns[column] == "element" else row[column]


def last_dump_frame(data: bytes, name: str) -> DumpFrame:
    """The last complete frame of the dump's bytes (R4): the scanner's frame, read as its header, ATOMS columns and
    rows. A frame cut short at the end of a growing dump is not read; one cut short with a frame after it is an
    error."""
    lines = split_lines(last_complete_frame(data, name).text)
    return _dump_frame(lines, name)


def _dump_frame(lines: list[str], name: str) -> DumpFrame:
    """The frame's lines as the backends read them: the header before its ITEM: ATOMS line, the ATOMS columns, the
    chosen
    coordinate triplet and the rows, in id order."""
    at = next(index for index, line in enumerate(lines) if _is_atoms_item(line))
    columns = tuple(dump_header(lines[at])[1])
    triplet = _coordinate_triplet(columns, name)
    rows = [tuple(line.split()) for line in lines[at + 1 :]]
    if "id" in columns:
        # Rows come in id order, so an atom has the same index in the backend's read as in the file's frame.
        id_column = columns.index("id")
        rows.sort(key=lambda row: int(row[id_column]))
    return DumpFrame(header=tuple(lines[:at]), columns=columns, triplet=triplet, rows=tuple(rows))


def _is_atoms_item(line: str) -> bool:
    item = dump_header(line)
    return item is not None and item[0] == "ATOMS"


def _coordinate_triplet(columns: tuple[str, ...], name: str) -> tuple[str, str, str]:
    """The first coordinate triplet the columns hold (R3)."""
    for triplet in COORDINATE_TRIPLETS:
        if set(triplet) <= set(columns):
            return triplet
    raise ValueError(f"{name}: the dump's columns have no coordinates (x y z, xs ys zs, xu yu zu or xsu ysu zsu)")
