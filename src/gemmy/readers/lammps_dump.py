"""LAMMPS dump text, read by both reader backends. The backends give positions, cells and type numbers; this module
gives what they do not: a dump's first complete frame, with the columns it needs and the element column neutral (R3,
R4, R8, R13 in docs/plans/reader-contract.md). The frame comes from the scanner (readers/scan), which is the one place
the dump grammar lives. Nothing here imports ASE or numpy."""

from __future__ import annotations

from dataclasses import dataclass

from ..model.wire import Vec3
from .record import AtomRecord
from .scan.classify import dump_header
from .scan.driver import first_complete_frame
from .text import split_lines
from .typemap import Identity

# The coordinate triplets of a dump (R3) and the image flag columns.
PLAIN = ("x", "y", "z")
SCALED = ("xs", "ys", "zs")
UNWRAPPED = ("xu", "yu", "zu")
SCALED_UNWRAPPED = ("xsu", "ysu", "zsu")
COORDINATE_TRIPLETS = (PLAIN, SCALED, UNWRAPPED, SCALED_UNWRAPPED)
SCALED_TRIPLETS = (SCALED, SCALED_UNWRAPPED)
IMAGE_FLAGS = ("ix", "iy", "iz")
# The triplets a frame is read with, the first one it has complete being its own (R3): the unwrapped (exact) ones, then
# the wrapped ones with image flags (exact), then the wrapped ones alone.
EXACT_TRIPLETS = (UNWRAPPED, SCALED_UNWRAPPED)
WRAPPED_TRIPLETS = (PLAIN, SCALED)
# The element column of a dump is replaced with this before a backend reads it: the backend must not fail on a symbol
# gemmy does not know, since the element is decided by the map or gemmy's rule (R8, R13).
NEUTRAL_ELEMENT = "X"


@dataclass(frozen=True)
class DumpFrame:
    """The first complete frame of a dump: its header lines (every block before ATOMS), its ATOMS columns, the
    coordinate triplet it is read with, and its rows in the file's order."""

    header: tuple[str, ...]
    columns: tuple[str, ...]
    triplet: tuple[str, str, str]
    rows: tuple[tuple[str, ...], ...]

    @property
    def scaled(self) -> bool:
        """Whether the triplet holds fractions of the cell (already measured from the box origin)."""
        return self.triplet in SCALED_TRIPLETS

    @property
    def flagged(self) -> bool:
        """Whether the frame's position is its wrapped triplet plus its image flags (R2, R3)."""
        return self.triplet in WRAPPED_TRIPLETS and set(IMAGE_FLAGS) <= set(self.columns)

    def ids(self) -> list[str] | None:
        """Each atom's id as the file writes it (R16), or None when the frame has no id column."""
        id_column = self._column("id")
        return None if id_column is None else [row[id_column] for row in self.rows]

    def image_flags(self) -> list[tuple[int, int, int]] | None:
        """Each atom's image flags when the position is flagged, else None."""
        if not self.flagged:
            return None
        x, y, z = (self.columns.index(name) for name in IMAGE_FLAGS)
        return [(int(row[x]), int(row[y]), int(row[z])) for row in self.rows]

    def origin(self) -> Vec3:
        """The frame's origin (R1), from its BOX BOUNDS block: the lower corner of a restricted box (a tilted box's
        bounds are its bounding box, so the corner is the bounds less the negative tilts), or the fourth word of each
        vector line of a general triclinic box (`abc origin`). Zero when the header has no BOX BOUNDS block. The TS
        twin is originIn in web/src/read/structure/dump-bytes.ts."""
        at = next((i for i, line in enumerate(self.header) if line.startswith("ITEM: BOX BOUNDS")), None)
        if at is None:
            return (0.0, 0.0, 0.0)
        names = self.header[at].split()[3:]
        rows = [line.split() for line in self.header[at + 1 : at + 4]]
        if "abc" in names:
            return (float(rows[0][3]), float(rows[1][3]), float(rows[2][3]))

        def tilt(label: str) -> float:
            # A tilt is the third word of the box line at its position in the BOUNDS header (xy on the first line, ...).
            if label not in names or names.index(label) >= 3 or len(rows[names.index(label)]) < 3:
                return 0.0
            return float(rows[names.index(label)][2])

        xy, xz, yz = tilt("xy"), tilt("xz"), tilt("yz")
        return (
            float(rows[0][0]) - min(0.0, xy, xz, xy + xz),
            float(rows[1][0]) - min(0.0, yz),
            float(rows[2][0]),
        )

    def with_source_ids(self, records: list[AtomRecord]) -> list[AtomRecord]:
        """The records with each atom's id from the frame (R16): unchanged when the frame has no id column."""
        for record, atom_id in zip(records, self.ids() or [None] * len(records), strict=True):
            record.source_id = atom_id
        return records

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
        """The frame as a backend reads it: its header, then only its chosen coordinate triplet, the element column
        neutral and the id column the row's number. The map or gemmy's rule decides the elements, so a backend's own
        element reading is not used; the ids are the file's text (ids()), and a backend that sorts rows by id keeps the
        file's order when its ids are the row numbers. The image flags are applied by gemmy (image_flags).
        TODO(text-columns): the backends parse ids as integers (word and UUID ids would fail) and the pinned fastatoms
        has no `order` option; when a backend reads `id` as text in file order (docs/plans/upstream.md), drop the
        rewrite."""
        other_triplets = {name for triplet in COORDINATE_TRIPLETS if triplet != self.triplet for name in triplet}
        dropped = other_triplets | set(IMAGE_FLAGS)
        kept = [i for i, name in enumerate(self.columns) if name not in dropped]
        item_line = "ITEM: ATOMS " + " ".join(self.columns[i] for i in kept)
        lines = [*self.header, item_line]
        lines += [" ".join(self._neutral_value(row, i, number) for i in kept) for number, row in enumerate(self.rows)]
        return "\n".join(lines) + "\n"

    def _column(self, name: str) -> int | None:
        """The index of the named ATOMS column, or None when the frame has no such column."""
        return self.columns.index(name) if name in self.columns else None

    def _neutral_value(self, row: tuple[str, ...], column: int, number: int) -> str:
        """The row's value at `column`; the neutral element symbol for the element column and the row's number (from 1)
        for the id column."""
        name = self.columns[column]
        if name == "element":
            return NEUTRAL_ELEMENT
        return str(number + 1) if name == "id" else row[column]


def first_dump_frame(data: bytes, name: str) -> DumpFrame:
    """The first complete frame of the dump's bytes (R4): the scanner's frame, read as its header, ATOMS columns and
    rows. A frame cut short at the end of a growing dump is not read; one cut short with a frame after it is an
    error."""
    lines = split_lines(first_complete_frame(data, name).text)
    return _dump_frame(lines, name)


def _dump_frame(lines: list[str], name: str) -> DumpFrame:
    """The frame's lines as the backends read them: the header before its ITEM: ATOMS line, the ATOMS columns, the
    chosen coordinate triplet and the rows, in the file's order (R0). An id twice in the frame is an error (R16)."""
    at = next(index for index, line in enumerate(lines) if _is_atoms_item(line))
    columns = tuple(dump_header(lines[at])[1])
    triplet = _coordinate_triplet(columns, name)
    rows = [tuple(line.split()) for line in lines[at + 1 :]]
    if "id" in columns:
        _check_ids_are_unique([row[columns.index("id")] for row in rows], name)
    return DumpFrame(header=tuple(lines[:at]), columns=columns, triplet=triplet, rows=tuple(rows))


def _check_ids_are_unique(ids: list[str], name: str) -> None:
    """An id is its text (R16): "7" and "007" differ. The text is the TS normalizer's (normalize/ids.ts)."""
    seen: set[str] = set()
    for atom_id in ids:
        if atom_id in seen:
            raise ValueError(f"{name}: the id {atom_id} appears twice")
        seen.add(atom_id)


def _is_atoms_item(line: str) -> bool:
    item = dump_header(line)
    return item is not None and item[0] == "ATOMS"


def _coordinate_triplet(columns: tuple[str, ...], name: str) -> tuple[str, str, str]:
    """The triplet a frame is read with (R3): the first complete one of the unwrapped triplets, the wrapped ones when
    the frame has image flags, then the wrapped ones alone."""
    has = set(columns)
    flagged = WRAPPED_TRIPLETS if set(IMAGE_FLAGS) <= has else ()
    for triplet in (*EXACT_TRIPLETS, *flagged, *WRAPPED_TRIPLETS):
        if set(triplet) <= has:
            return triplet
    raise ValueError(f"{name}: the dump's columns have no coordinates (x y z, xs ys zs, xu yu zu or xsu ysu zsu)")
