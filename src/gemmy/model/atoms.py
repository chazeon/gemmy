"""The atom table of a read (twin of web/src/core/model/atoms.ts). Outer process: the buffers are read-only numpy
arrays."""

from __future__ import annotations

from dataclasses import dataclass

from .ids import AtomId, Buffer


@dataclass(frozen=True, slots=True)
class Name:
    """Twin of Name (atoms.ts): a label and its element, the pair a style is keyed by."""

    label: str
    element: str


@dataclass(frozen=True, slots=True)
class ResidueRecord:
    """Twin of ResidueRecord (atoms.ts): a residue's name and the first of its atoms."""

    name: str
    first_atom: AtomId


@dataclass(frozen=True, slots=True)
class AtomTable:
    """Twin of AtomTable (atoms.ts): one row per atom in canonical order; the per-atom buffers may be None."""

    count: int
    source_id: tuple[str, ...] | None
    label: tuple[str, ...]
    element: tuple[str, ...]
    residue: Buffer | None
    residues: tuple[ResidueRecord, ...]
    type: Buffer | None


@dataclass(frozen=True, slots=True)
class FarMask:
    """Twin of FarMask (atoms.ts): the atoms a neighbor search leaves out at a cutoff, by file index, sorted."""

    cutoff: float
    atoms: Buffer
