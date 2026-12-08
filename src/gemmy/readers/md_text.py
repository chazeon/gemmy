"""The atoms of a PDB or GRO file's first frame as the TS readers give them (web/src/read/binary/chemfiles.ts, which
chemfiles reads). ASE gives the positions and the cell; these lines give what ASE does not keep: the chain and the
insertion code that make a PDB residue distinct, the GRO residue number, and the PDB element column. Stdlib only."""

from __future__ import annotations

import re
from collections.abc import Hashable, Sequence
from dataclasses import dataclass

from ..elements import element_symbol


@dataclass(frozen=True, slots=True)
class MdAtom:
    # The atom's name as written, trimmed: its label (chemfiles' atom name).
    name: str
    # The residue name as written on the atom's own line.
    residue: str
    # What makes the atom's residue distinct in the file: a PDB's chain, residue sequence number, insertion code and
    # residue name; a GRO's residue number (chemfiles groups by these, whether or not the atoms are next to each other).
    key: Hashable
    # The PDB element column (columns 77 and 78), trimmed; "" for a GRO, which has none.
    column: str


def pdb_atoms(text: str) -> list[MdAtom]:
    """The atoms of a PDB's first model: its ATOM and HETATM lines up to the first END line (the model's end, as ASE
    reads it)."""
    atoms = []
    for line in text.splitlines():
        if line.startswith("END"):
            break
        if line.startswith(("ATOM", "HETATM")):
            chain = line[21:22]
            resseq = line[22:26].strip()
            icode = line[26:27]
            residue = line[17:20].strip()
            atoms.append(
                MdAtom(
                    name=line[12:16].strip(),
                    residue=residue,
                    key=(chain, resseq, icode, residue),
                    column=line[76:78].strip(),
                )
            )
    return atoms


def gro_first_frame(text: str) -> str:
    """The text of a GRO's first frame: its title, its atom count, the atom rows and its box line. A GRO file can hold
    several frames, one after another, each of this shape."""
    lines = text.splitlines(keepends=True)
    count = int(lines[1].strip())
    return "".join(lines[: count + 3])


def gro_atoms(text: str) -> list[MdAtom]:
    """The atoms of a GRO's first frame (the text gro_first_frame gives): the residue number is the first five columns,
    the residue name the next five, the atom name columns 11 to 15. A GRO has no element column."""
    lines = text.splitlines()
    count = int(lines[1].strip())
    atoms = []
    for line in lines[2 : 2 + count]:
        atoms.append(
            MdAtom(
                name=line[10:15].strip(),
                residue=line[5:10].strip(),
                key=int(line[0:5]),
                column="",
            )
        )
    return atoms


def residue_numbers(atoms: Sequence[MdAtom]) -> tuple[int, ...]:
    """Each atom's residue number, numbered from 0 in the order each residue first appears. Atoms of one residue share a
    number, whatever lies between them in the file. TS numbers a residue by its lowest atom index instead (chemfiles'
    residue ids are the same partition), so the two agree on which atoms share a residue."""
    numbers: dict[Hashable, int] = {}
    return tuple(numbers.setdefault(atom.key, len(numbers)) for atom in atoms)


# The element a PDB or GRO atom has when no element column gives one (the TS twin: guessElement in
# web/src/read/binary/element-guess.ts, which this follows line for line).
DUMMY_ELEMENT = "X"


def guess_element(atom_name: str, residue_name: str, column: str) -> str:
    """The element of an atom: a non-blank element column that spells an element wins, in any case (FE is Fe, even for
    an atom FE of residue HEM). Otherwise the atom's name: an ion name that carries its charge (NA+, CL-) is its
    letters; an atom named like its residue (NA in NA) is its two letters; any other name is its first letter."""
    column = column.strip()
    if re.fullmatch(r"[A-Za-z]{1,2}", column) and (symbol := _symbol_or_none(column)) is not None:
        return symbol
    name = re.sub(r"^[0-9]+", "", atom_name.strip()).upper()
    charged = re.fullmatch(r"([A-Z]{1,2})[0-9]*[+-]", name)
    if charged is not None:
        return _symbol_or_none(charged.group(1)) or _first_letter_element(name)
    residue = re.sub(r"[0-9]*[+-]?$", "", residue_name.strip().upper(), count=1)
    if name == residue and len(name) == 2:
        return _symbol_or_none(name) or _first_letter_element(name)
    return _first_letter_element(name)


def elements_of(atoms: Sequence[MdAtom], residues: Sequence[int | None]) -> list[str]:
    """Each atom's element by guess_element. An atom's residue name is its residue's first atom's (chemfiles names a
    residue for its first atom, so a GRO atom of a residue made by another name takes that name)."""
    first_name: dict[int | None, str] = {}
    for atom, number in zip(atoms, residues, strict=True):
        first_name.setdefault(number, atom.residue)
    return [
        guess_element(atom.name, first_name[number], atom.column) for atom, number in zip(atoms, residues, strict=True)
    ]


def _symbol_or_none(letters: str) -> str | None:
    """The symbol the letters spell in any case, or None when they spell none."""
    try:
        return element_symbol(letters)
    except ValueError:
        return None


def _first_letter_element(name: str) -> str:
    """The element the first capital letter of the name names, or the dummy element."""
    letter = re.search(r"[A-Z]", name)
    symbol = _symbol_or_none(letter.group(0)) if letter else None
    return symbol or DUMMY_ELEMENT
