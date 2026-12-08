"""The fastatoms reader backend: the fastatoms Python binding (the same C++ as the page's reader). Its geometry is the
binding's; the elements and style keys of a LAMMPS file are gemmy's (lammps_data, lammps_dump and typemap), since the
binding names an element by its own rule. fastatoms is imported lazily."""

from __future__ import annotations

import io
from collections.abc import Mapping, Sequence
from pathlib import Path

from ..elements import element_of_label
from . import lammps_data, lammps_dump, typemap
from .extxyz import first_frame
from .formats import LAMMPS_FORMATS, format_of, read_bytes, read_text
from .record import (
    AtomRecord,
    Structure,
    cell_and_fractional,
    partial_sites,
    with_image_flags,
)
from .species_text import extxyz_species, read_poscar
from .xdatcar import first_frame_as_poscar


class FastatomsReader:
    def read(self, path: Path, types: Mapping[int, str]) -> Structure:
        fmt = format_of(path)
        if fmt is None:
            raise ValueError(f"{path.name}: cannot tell its format from its name")
        if fmt in LAMMPS_FORMATS:
            return _read_lammps(path, fmt, types)
        if fmt in ("vasp", "xdatcar"):
            if fmt == "xdatcar":
                text = first_frame_as_poscar(read_bytes(path), path.name)
            else:
                text = read_text(path)
            poscar = read_poscar(text, path.name)
            atoms = _core_read(io.StringIO("\n".join(poscar.lines) + "\n"), "vasp")
            # The binding's labels are the species line read_poscar inserted (a VASP 4 comment's labels included).
            labels = atoms.labels if poscar.species else None
            return _structure(atoms, path, atom_labels=labels, fractional_file=True)
        if fmt == "extxyz":
            text = first_frame(read_bytes(path), path.name)
            atoms = _core_read(io.StringIO(text), fmt)
            return _structure(atoms, path, atom_labels=extxyz_species(text))
        # A CIF, or any other format the binding reads from a file: its own options (a CIF's disorder rule) apply.
        atoms = _core_read(io.StringIO(read_text(path)), fmt, **_core_options(fmt))
        structure = _structure(atoms, path, fractional_file=fmt == "cif")
        if fmt == "cif":
            # The partly occupied sites (R12) come from the binding's occupancy table, by each atom's row.
            structure.partial = partial_sites(atoms.info.get("occupancy"), atoms.arrays.get("spacegroup_kinds"))
        return structure


def _core_options(fmt: str) -> dict[str, str]:
    """The binding's options for a format. A CIF file keeps the site of max occupancy where sites are disordered (R12);
    the binding's own default keeps every site."""
    return {"disorder": "max_occupancy"} if fmt == "cif" else {}


def _core_read(source, fmt: str, **options):
    """The binding's read of a file object or of text; its format error is a ValueError."""
    import fastatoms  # type: ignore

    try:
        return fastatoms.io.read(source, format=fmt, **options)
    except fastatoms.FormatError as exc:
        raise ValueError(f"cannot read the structure: {exc}") from exc


def _read_lammps(path: Path, fmt: str, types: Mapping[int, str]) -> Structure:
    """A LAMMPS file. The binding reads the text that gemmy has already made neutral: a data file with its labels as
    numbers, a dump's first frame with a neutral element column. The elements come from typemap, over the binding's."""
    if fmt == "lammps-data":
        numeric = lammps_data.normalized_data(read_text(path))
        atoms = _core_read(io.StringIO(numeric), fmt)
        atom_types = [int(t) for t in atoms.arrays["type"]]
        identities = typemap.identities_of_atoms(lammps_data.data_identities(numeric), atom_types)
        flags = [tuple(row) for row in atoms.arrays["image"]]
        frame = None
    else:
        frame = lammps_dump.first_dump_frame(read_bytes(path), path.name)
        atoms = _core_read(io.StringIO(frame.neutralized_element_column()), fmt)
        atom_types = frame.types()
        identities = frame.identities()
        flags = frame.image_flags()
    lattice, fractional, pbc, corner = _lattice_and_fractional(atoms, path.name)
    if flags is not None:
        fractional = with_image_flags(fractional, flags, pbc)
    records = typemap.lammps_records(path, fractional, atom_types, identities, types)
    if frame is not None:
        frame.with_source_ids(records)
        origin = frame.origin()
    else:
        origin = lammps_data.box_origin(numeric)
    return Structure(
        comment=path.name,
        lattice=lattice,
        pbc=pbc,
        atoms=records,
        origin=origin,
        made_up_box=corner is not None,
        made_up_corner=corner,
    )


def _structure(atoms, path: Path, atom_labels: Sequence[str] | None = None, fractional_file: bool = False) -> Structure:
    """A VASP, extended XYZ or CIF structure. An atom with a species label (R10, R11) is keyed by it, and its element is
    the label's element; otherwise the binding's symbol is the element and the key."""
    lattice, fractional, pbc, corner = _lattice_and_fractional(atoms, path.name, fractional_file)
    if atom_labels is not None:
        records = [
            AtomRecord(element=element_of_label(label), fractional=frac, style_key=label)
            for label, frac in zip(atom_labels, fractional, strict=True)
        ]
    else:
        records = [
            AtomRecord(element=symbol, fractional=frac, style_key=symbol)
            for symbol, frac in zip(atoms.symbols, fractional, strict=True)
        ]
    # The binding gives no residues: none of the formats it reads here (fastatoms' names) carries them.
    return Structure(
        comment=path.name,
        lattice=lattice,
        pbc=pbc,
        atoms=records,
        made_up_box=corner is not None,
        made_up_corner=corner,
    )


def _lattice_and_fractional(atoms, name: str, fractional_file: bool = False):
    """The lattice rows, each atom's fractional position, the periodic axes and whether the box was made up. A cell with
    no volume is made up around the atoms (record.cell_and_fractional)."""
    return cell_and_fractional(
        name,
        atoms.cell,
        lambda: atoms.scaled_positions(wrap=False),
        atoms.positions,
        atoms.pbc,
        fractional_file,
    )
