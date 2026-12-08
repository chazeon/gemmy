"""A VASP XDATCAR trajectory, read as one structure: its first complete frame, written out as the POSCAR it is (the
contract's R19 to R22 and R24, in docs/plans/reader-contract.md). The frame's text comes from the scanner
(readers/scan),
which holds the header and the frame's rules; here its configuration line becomes the `Direct` or `Cartesian` a POSCAR
reader takes (R10), since the scanner keeps the line as VASP writes it."""

from __future__ import annotations

from .scan.driver import first_complete_frame
from .text import split_lines

# The configuration line is after a VASP 4 header's six lines or a VASP 5 header's seven: never before index 6.
FIRST_CONFIGURATION_LINE = 6


def first_frame_as_poscar(data: bytes, name: str) -> str:
    """The first complete frame of an XDATCAR, as a POSCAR text: its header, its configuration line (as `Direct` or
    `Cartesian`) and its rows."""
    lines = split_lines(first_complete_frame(data, name).text)
    at = next(index for index in range(FIRST_CONFIGURATION_LINE, len(lines)) if "configuration=" in lines[index])
    lines[at] = lines[at].split()[0]
    return "\n".join(lines) + "\n"
