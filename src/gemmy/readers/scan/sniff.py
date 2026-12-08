"""Format by content (web/src/read/scan/README.md, Format by content): the first state of the driver. It reads lines
until it
decides, with no size limit: rule 1, a first non-blank line that starts ITEM: is a dump; rule 2, a header at line 0,
at the blank line just before the first non-blank line, or at that first non-blank line (matchHeader yes, or prefix at
the final push) is an XDATCAR; rule 3, a count line followed by a comment line, and not a POSCAR, is an extended XYZ;
anything else is no multi-frame row."""

from __future__ import annotations

from .classify import Match, atom_count, fields, is_blank, is_configuration_prefix, is_real, match_header
from .lines import Line, Lines

DUMP = "lammps-dump"
EXTXYZ = "extxyz"
XDATCAR = "xdatcar"
UNDECIDED = "undecided"
# Enough lines for a header from line 0 (its title and seven lines after it) and for one from the first non-blank line.
HEAD_LINES = 8
TAIL_LINES = 9
# A POSCAR check reads the first non-blank line as line 1: its scale is line 2 and its cell rows lines 3 to 5 (indexes
# 1 to 4 of the tail).
POSCAR_LINES = 5


class Sniffer:
    def __init__(self) -> None:
        self._head: list[bytes] = []
        self._tail: list[bytes] = []
        # The blank line just before the first non-blank line, or None: a blank XDATCAR title there is a header.
        self._lead: bytes | None = None
        # Lines taken so far, and the index of the first non-blank line.
        self._count = 0
        self._first = 0
        # Whether the last line taken is the unterminated last line of the file (a cut line).
        self._cut = False

    @property
    def has_text(self) -> bool:
        """Whether a non-blank line has been taken: the first one is the start of the format."""
        return bool(self._tail)

    def add(self, line: Line) -> None:
        """Takes the next line. `_head` is lines 0 onward; `_tail` starts at the first non-blank line."""
        body = line.body
        if len(self._head) < HEAD_LINES:
            self._head.append(body)
        if self._tail:
            if len(self._tail) < TAIL_LINES:
                self._tail.append(body)
        elif is_blank(body):
            self._lead = body
        else:
            self._first = self._count
            self._tail.append(body)
        self._count += 1
        self._cut = not line.terminated

    def decide(self, final: bool) -> str | None:
        """The row format, None when the text is no multi-frame row, or UNDECIDED while more lines could decide it."""
        if not self._tail:
            return None if final else UNDECIDED
        if self._tail[0].strip(b" \t").startswith(b"ITEM:"):
            return DUMP
        if not final and len(self._tail) < TAIL_LINES:
            return UNDECIDED
        # A window's last line is the input's last line only at final, and only when no line follows the window.
        head_at_end = final and self._count <= HEAD_LINES
        tail_at_end = final and self._count - self._first <= TAIL_LINES
        windows = [(self._head, head_at_end)]
        if self._lead is not None:
            windows.append(([self._lead, *self._tail], tail_at_end))
        windows.append((self._tail, tail_at_end))
        for window, at_end in windows:
            verdict = match_header(window, at_end, cut=self._cut and at_end)
            if verdict is Match.YES:
                return XDATCAR
            # Decided 28: a terminated bare "Direct" last line is a POSCAR's coordinate-mode line, no XDATCAR evidence.
            complete_direct = at_end and not self._cut and is_configuration_prefix(window[-1])
            if verdict is Match.PREFIX and not complete_direct:
                if not final:
                    return UNDECIDED
                return XDATCAR
        if self._lead is not None and _is_poscar([self._lead, *self._tail]):
            return None  # a POSCAR with a blank title: its scale is the first non-blank line, no atom count
        if atom_count(self._tail[0]) is None or len(self._tail) < 2:
            return None
        return None if _is_poscar(self._tail) else EXTXYZ


def _is_poscar(tail: list[bytes]) -> bool:
    """A scale number on line 2, then three cell rows of three numbers (lines 3 to 5), counted from the first non-blank
    line."""
    if len(tail) < POSCAR_LINES:
        return False
    scale = fields(tail[1])
    rows = [fields(line) for line in tail[2:POSCAR_LINES]]
    return len(scale) == 1 and is_real(scale[0]) and all(len(row) == 3 and all(is_real(x) for x in row) for row in rows)


def sniff_row(data: bytes) -> str | None:
    """The row format of a whole file's bytes (the driver's own sniff, run to the end)."""
    sniffer = Sniffer()
    for line in Lines(0, bom_checked=False).feed(data, final=True):
        sniffer.add(line)
    return sniffer.decide(final=True)
