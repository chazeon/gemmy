"""The ASE reader backend. ASE parses each file; gemmy then corrects what ASE gives to the reader contract
(docs/plans/reader-contract.md). LAMMPS text is handled in lammps_data and lammps_dump, element and label decisions
in typemap, so this module reads as the reader: parse, measure from the box origin, then records. ASE is imported
lazily."""

from __future__ import annotations

import io
import re
from collections.abc import Mapping, Sequence
from pathlib import Path

from ..elements import element_of_label
from . import lammps_data, lammps_dump, md_text, typemap
from .extxyz import first_frame
from .formats import format_of, read_bytes
from .record import (
    AtomRecord,
    Structure,
    cell_and_fractional,
    partial_sites,
    with_image_flags,
)
from .species_text import SPECIES_LINE, extxyz_species, read_poscar
from .text import decode
from .xdatcar import first_frame_as_poscar

# gemmy's format names as ASE's: ASE reads a dump with the lammps-dump-text reader.
ASE_FORMAT = {
    "lammps-data": "lammps-data",
    "lammps-dump": "lammps-dump-text",
    "vasp": "vasp",
    "extxyz": "extxyz",
    "cif": "cif",
    "pdb": "proteindatabank",
    "gro": "gromacs",
}


# A Fortran D exponent (S3), which ASE does not read: the E form it stands for.
FORTRAN_EXPONENT = re.compile(r"(?<=[0-9.])[dD](?=[+-]?[0-9])")


class _NoElements(dict):
    """ASE's `Z_of_type` for a data file: every type is atomic number 0, the dummy X. ASE would otherwise guess elements
    from masses or the type numbers and index its table with them, which fails for a type above 118. ASE tests the
    mapping's truth before it reads it, so the mapping is true even though it is empty."""

    def __bool__(self) -> bool:
        return True

    def __missing__(self, type_number: int) -> int:
        return 0


class AseReader:
    def read(self, path: Path, types: Mapping[int, str]) -> Structure:
        # A missing ASE is reported before the file is opened.
        _ase_read_function()
        fmt = format_of(path)
        if fmt is None:
            return _from_atoms(_ase_guessed(path), path.name)
        raw = read_bytes(path)
        text = decode(raw)
        if fmt == "lammps-data":
            return _read_data(path, text, types)
        if fmt == "lammps-dump":
            return _read_dump(path, raw, types)
        if fmt == "vasp":
            return _read_vasp(path, text)
        if fmt == "xdatcar":
            return _read_vasp(path, _ase_poscar_text(first_frame_as_poscar(raw, path.name)))
        if fmt == "extxyz":
            return _read_extxyz(path, raw)
        if fmt == "pdb":
            return _read_pdb(path, text)
        if fmt == "gro":
            return _read_gro(path, text)
        return _read_cif(path, text)


def _ase_read_function():
    """ASE's read function, imported here: a missing ASE is a RuntimeError, raised before any file is read."""
    try:
        from ase.io import read  # type: ignore
    except ImportError as exc:
        raise RuntimeError(
            "ASE is required to load structure input. Install compile deps with: pip install gemmy"
        ) from exc
    return read


def _ase_guessed(path: Path):
    """A format outside gemmy's five, read by ASE's own guess from the name. ASE opens the file in the mode its format
    reads (a PDB is text, its trajectory is binary), so the name is passed rather than an open handle. Index 0 is the
    file's first frame (frame 1, as the TS readers take it), not ASE's default last frame."""
    return _ase_read_function()(str(path), index=0)


def _ase_read(text: str, fmt: str, **options):
    return _ase_read_function()(io.StringIO(text), format=ASE_FORMAT[fmt], **options)


def _ase_poscar_text(poscar: str) -> str:
    """The POSCAR text with the Fortran D exponents of its scale (line 2) and cell (lines 3 to 5) written as E: the
    canonical XDATCAR text keeps them, and ASE reads only E."""
    lines = poscar.split("\n")
    lines[1:5] = [FORTRAN_EXPONENT.sub("E", line) for line in lines[1:5]]
    return "\n".join(lines)


def _read_vasp(path: Path, text: str) -> Structure:
    """A POSCAR. Its species are its labels as written (Fe_pv, or Fe2 from a VASP 4 comment), each keyed by its label;
    ASE reads the element each label names, so the species line it reads is the elements."""
    poscar = read_poscar(text, path.name)
    lines = poscar.lines
    style_keys = None
    if poscar.species:
        # Writing the species line again when the labels are already elements changes nothing ASE reads.
        elements = [element_of_label(label) for label in poscar.species]
        lines[SPECIES_LINE] = " ".join(elements)
        style_keys = [label for label, count in zip(poscar.species, poscar.counts, strict=True) for _ in range(count)]
    return _from_atoms(_ase_read("\n".join(lines) + "\n", "vasp"), path.name, style_keys, fractional_file=True)


def _read_extxyz(path: Path, raw: bytes) -> Structure:
    """An extended XYZ's first complete frame (R24). Its species column decides each atom's element and label over any Z
    column (R11)."""
    text = first_frame(raw, path.name)
    atoms = _ase_read(text, "extxyz")
    species = extxyz_species(text)
    if species is None:
        return _from_atoms(atoms, path.name)
    return _from_atoms(atoms, path.name, style_keys=species, elements=[element_of_label(s) for s in species])


def _read_pdb(path: Path, text: str) -> Structure:
    """A PDB's first model. Its residues are the chain, residue number, insertion code and name of each atom's line
    (md_text), as chemfiles groups them; ASE keeps none of the chain or the insertion code."""
    md = md_text.pdb_atoms(text)
    atoms = _ase_read(text, "pdb", index=0)
    _check_md_atoms(path, md, atoms)
    return _from_md_atoms(atoms, path.name, md)


def _read_gro(path: Path, text: str) -> Structure:
    """A GRO's first frame (a GRO file can hold several, one after another; ASE reads only one). Its residues are its
    residue numbers, as chemfiles groups them."""
    frame = md_text.gro_first_frame(text)
    md = md_text.gro_atoms(frame)
    atoms = _ase_read(frame, "gro")
    _check_md_atoms(path, md, atoms)
    return _from_md_atoms(atoms, path.name, md)


def _check_md_atoms(path: Path, md: Sequence[md_text.MdAtom], atoms) -> None:
    """The text's atoms and ASE's must be the same atoms, in the same order."""
    if len(md) != len(atoms):
        raise ValueError(f"{path.name}: ASE reads {len(atoms)} atoms, and its text has {len(md)}")


def _from_md_atoms(atoms, name: str, md: Sequence[md_text.MdAtom]) -> Structure:
    """A PDB or GRO structure: each atom's label is its name as written, its element is TS's guess (md_text), and its
    residue is its membership (md_text)."""
    residues = md_text.residue_numbers(md)
    return _from_atoms(
        atoms,
        name,
        style_keys=[atom.name for atom in md],
        elements=md_text.elements_of(md, residues),
        residues=residues,
    )


def _read_cif(path: Path, text: str) -> Structure:
    """A CIF. ASE keeps the site of maximum occupancy where sites are disordered (R12), and its info holds the occupancy
    table, with each atom's row in spacegroup_kinds: those give the partly occupied sites."""
    atoms = _ase_read(text, "cif")
    structure = _from_atoms(atoms, path.name, fractional_file=True)
    structure.partial = partial_sites(atoms.info.get("occupancy"), atoms.arrays.get("spacegroup_kinds"))
    return structure


def _read_data(path: Path, text: str, types: Mapping[int, str]) -> Structure:
    """A LAMMPS data file, measured from its box origin: a restricted box's lower bounds (read from its header), plus
    the displacement ASE gives a general triclinic box (`abc origin`)."""
    numeric = lammps_data.normalized_data(text)
    atoms = _ase_read(numeric, "lammps-data", Z_of_type=_NoElements())
    _move_to_origin(atoms, _displacement(atoms) + _lower_bounds(numeric))
    lattice, fractional, pbc, corner = _cell_and_fractional(atoms, path.name)
    atom_types = [int(t) for t in atoms.arrays["type"]]
    identities = typemap.identities_of_atoms(lammps_data.data_identities(numeric), atom_types)
    records = typemap.lammps_records(path, fractional, atom_types, identities, types)
    return Structure(
        comment=path.name,
        lattice=lattice,
        pbc=pbc,
        atoms=records,
        origin=lammps_data.box_origin(numeric),
        made_up_box=corner is not None,
        made_up_corner=corner,
    )


def _read_dump(path: Path, raw: bytes, types: Mapping[int, str]) -> Structure:
    """A LAMMPS dump's first complete frame. Its positions are measured from the box origin unless its coordinates are
    scaled, which are fractions already. ASE's species for the types are neutral (see
    DumpFrame.neutralized_element_column)."""
    frame = lammps_dump.first_dump_frame(raw, path.name)
    atom_types = frame.types()
    type_count = max(atom_types or [], default=0)
    neutral_species = [typemap.DUMMY_ELEMENT] * type_count
    atoms = _ase_read(frame.neutralized_element_column(), "lammps-dump", specorder=neutral_species)
    if not frame.scaled:
        _move_to_origin(atoms, _displacement(atoms))
    lattice, fractional, pbc, corner = _cell_and_fractional(atoms, path.name)
    if (flags := frame.image_flags()) is not None:
        fractional = with_image_flags(fractional, flags, pbc)
    records = frame.with_source_ids(typemap.lammps_records(path, fractional, atom_types, frame.identities(), types))
    return Structure(
        comment=path.name,
        lattice=lattice,
        pbc=pbc,
        atoms=records,
        origin=frame.origin(),
        made_up_box=corner is not None,
        made_up_corner=corner,
    )


def _displacement(atoms):
    """ASE's cell displacement: the box origin of a LAMMPS box (a dump's absolute coordinates, a general data box)."""
    import numpy as np  # type: ignore

    return np.asarray(atoms.get_celldisp(), dtype=float).reshape(3)


def _lower_bounds(numeric_text: str):
    import numpy as np  # type: ignore

    return np.asarray(lammps_data.restricted_lower_bounds(numeric_text), dtype=float)


def _move_to_origin(atoms, origin) -> None:
    """Positions measured from the box origin, as LAMMPS writes them absolute."""
    atoms.positions = atoms.positions - origin


def _cell_and_fractional(atoms, name: str, fractional_file: bool = False):
    """The lattice rows, each atom's fractional position, the periodic axes and whether the box was made up. A cell with
    no volume is made up around the atoms (record.cell_and_fractional)."""
    return cell_and_fractional(
        name,
        atoms.get_cell().array,
        lambda: atoms.get_scaled_positions(wrap=False),
        atoms.get_positions(),
        atoms.pbc,
        fractional_file,
    )


def _from_atoms(
    atoms,
    name: str,
    style_keys: Sequence[str] | None = None,
    elements: Sequence[str] | None = None,
    fractional_file: bool = False,
    residues: Sequence[int | None] | None = None,
) -> Structure:
    """A structure whose atoms are keyed by their symbols, or by `style_keys` when they are given (one per atom). Their
    elements are the symbols, or `elements` when given. `residues` numbers each atom's residue (a PDB or GRO's)."""
    lattice, fractional, pbc, corner = _cell_and_fractional(atoms, name, fractional_file)
    symbols = atoms.get_chemical_symbols()
    if style_keys is not None and len(style_keys) != len(symbols):
        raise ValueError(f"{name}: {len(style_keys)} style keys for {len(symbols)} atoms")
    keys = symbols if style_keys is None else style_keys
    atom_elements = symbols if elements is None else elements
    records = [
        AtomRecord(element=element, fractional=frac, style_key=key)
        for element, frac, key in zip(atom_elements, fractional, keys, strict=True)
    ]
    return Structure(
        comment=name,
        lattice=lattice,
        pbc=pbc,
        atoms=records,
        made_up_box=corner is not None,
        made_up_corner=corner,
        residues=None if residues is None else tuple(residues),
    )
