"""The published read of a run (twin of web/src/core/model/trajectory.ts). Outer process; one frame is held here."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from .ids import AtomId, FrameIndex


@dataclass(frozen=True, slots=True)
class DroppedTail:
    """Twin of the dropped-tail ReadNote (trajectory.ts): an incomplete last frame was dropped."""

    kind: Literal["dropped-tail"]
    kept: int


@dataclass(frozen=True, slots=True)
class HalfCell:
    """Twin of the half-cell ReadNote (trajectory.ts): a bonded pair jumped by about a cell on this frame."""

    kind: Literal["half-cell"]
    frame: FrameIndex
    atoms: tuple[AtomId, ...]


@dataclass(frozen=True, slots=True)
class CellIgnored:
    """Twin of the cell-ignored ReadNote (trajectory.ts): a cell that appeared after frame 1 had none."""

    kind: Literal["cell-ignored"]
    frame: FrameIndex


@dataclass(frozen=True, slots=True)
class FarAtom:
    """Twin of the far-atom ReadNote (trajectory.ts): an atom became too far for the neighbor search on this frame."""

    kind: Literal["far-atom"]
    frame: FrameIndex
    atom: AtomId


ReadNote = DroppedTail | HalfCell | CellIgnored | FarAtom


@dataclass(frozen=True, slots=True)
class ReadFailure:
    """Twin of ReadFailure (trajectory.ts): the frame and stage where the read stopped, with its text."""

    frame: FrameIndex
    stage: Literal["scan", "decode", "normalize"]
    text: str
