"""An extended XYZ's first complete frame as the reader backends take it (R4, R11, R24 in
docs/plans/reader-contract.md). The frame comes from the scanner (readers/scan). Its VEC lines (S2) are the cell, so
they stay in the text the backends read; the species are checked here, in the frame that is read (R-m)."""

from __future__ import annotations

from .scan.driver import first_complete_frame
from .scan.extxyz import properties_names
from .text import split_lines

# The comment line's Properties must name a species column: the atom parse needs one (R11).
SPECIES_NAME = "species"


def first_frame(data: bytes, name: str) -> str:
    """The text of the first complete frame alone: its count line, its comment line, its rows and its VEC lines."""
    frame = first_complete_frame(data, name)
    _require_species(split_lines(frame.text)[1], name, 1)
    return frame.text


def _require_species(comment: str, name: str, number: int) -> None:
    """Raises when the frame's Properties name no species column."""
    names = properties_names(comment.encode("utf-8"))
    if names is not None and SPECIES_NAME not in names[0::3]:
        raise ValueError(f"{name}: frame {number}'s Properties name no species column")
