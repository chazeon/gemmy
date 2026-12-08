"""One frame of a read (twin of web/src/core/model/frames.ts). Outer process only: the buffers are read-only numpy
arrays."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from .ids import Bool3, Buffer, FrameIndex

CellKind = Literal["file", "made-up"]


@dataclass(frozen=True, slots=True)
class Cell:
    """Twin of Cell (frames.ts): lattice rows (9 floats) and origin (3), in Å."""

    lattice: Buffer
    origin: Buffer


@dataclass(frozen=True, slots=True)
class FramePositions:
    """Twin of FramePositions (frames.ts): fractions and image flags, 3 per atom."""

    fractions: Buffer
    image_flags: Buffer


@dataclass(frozen=True, slots=True)
class Frame:
    """Twin of Frame (frames.ts): one frame's cell, the file's pbc, its timestep and its positions."""

    index: FrameIndex
    cell: Cell
    raw_pbc: Bool3
    timestep: float | None
    positions: FramePositions
