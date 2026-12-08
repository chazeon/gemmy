"""Which format a structure file is, and its text. Both reader backends use this module (R5 and R6 in
docs/plans/reader-contract.md).

The text decides first: the multi-frame layouts (a dump, an XDATCAR, an extended XYZ) by the frame scanner's sniff
(readers/scan/sniff.py), a data file's header, a CIF's data_ line, a POSCAR's layout. Only when the text has none of
those does the file name decide. Gzip is found by its magic bytes, never by the name, and a `.gz` suffix (any case) is
dropped before the name is matched."""

from __future__ import annotations

import gzip
from itertools import islice
from pathlib import Path

from .scan.sniff import DUMP, EXTXYZ, XDATCAR, sniff_row
from .text import decode, is_number, split_lines

GZIP_MAGIC = b"\x1f\x8b"
# The head of a file: every data-file and CIF signature is in its first non-blank lines (blank lines never push a
# signature out of it).
HEAD_LINES = 40
# The bytes looked at to tell a binary file from a text one (a NUL byte in them makes it binary).
BINARY_PROBE_BYTES = 1024
# The LAMMPS formats: a `types` map applies to these only.
LAMMPS_FORMATS = ("lammps-data", "lammps-dump")
# The formats the fastatoms binding must read (its names) for the fastatoms backend to be usable.
FASTATOMS_FORMATS = ("vasp", "xyz", "extxyz", "cif", "lammps-data", "lammps-dump")
# The formats only the ASE backend reads, whatever backend the process chose (R19.2): fastatoms rejects them.
ASE_ONLY_FORMATS = ("pdb", "gro")
# The three tilt labels of a restricted box's header line (xy xz yz), in the order the data reader puts them.
TILT_LABELS = ("xy", "xz", "yz")
# The suffixes that name their format, so a file with one is never LAMMPS, whatever its name starts with. PDB and GRO
# are read by ASE alone (the fastatoms binding reads neither).
_OTHER_FORMAT_BY_SUFFIX = {
    ".xyz": "extxyz",
    ".extxyz": "extxyz",
    ".cif": "cif",
    ".pdb": "pdb",
    ".ent": "pdb",
    ".gro": "gro",
}
_LAMMPS_DATA_SUFFIXES = (".data", ".lmp")
_LAMMPS_DUMP_SUFFIXES = (".dump", ".lammpstrj")


def read_bytes(path: Path) -> bytes:
    """The file's bytes, gunzipped when they start with the gzip magic (whatever its name says)."""
    return _gunzipped(path.read_bytes())


def read_text(path: Path) -> str:
    """The file's text, as read_bytes gives it, decoded."""
    return decode(read_bytes(path))


def _gunzipped(raw: bytes) -> bytes:
    """The bytes, gunzipped when they start with the gzip magic."""
    return gzip.decompress(raw) if raw.startswith(GZIP_MAGIC) else raw


def format_of(path: Path) -> str | None:
    """The format of a file, in fastatoms' names (lammps-data, lammps-dump, vasp, xdatcar, extxyz or cif).
    The text decides before the name does (format_by_content, then format_by_name). A binary file (ASE's
    trajectory, for one) has no text to decide by, so its name does. None when neither says; the reader then
    refuses or hands it to ASE."""
    raw = read_bytes(path)
    text = _text_if_text(raw)
    return (format_by_content(raw, text) if text is not None else None) or format_by_name(path)


def _text_if_text(raw: bytes) -> str | None:
    """The text of the bytes, or None when they are binary: a NUL byte in their first kilobytes, or bytes that are not
    UTF-8."""
    if b"\x00" in raw[:BINARY_PROBE_BYTES]:
        return None
    try:
        return decode(raw)
    except UnicodeDecodeError:
        return None


def format_by_content(raw: bytes, text: str) -> str | None:
    """The format a file's content announces with a strong signature, or None when it announces none. The frame
    layouts come from the scanner's sniff; the others from their headers and layouts."""
    row = sniff_row(raw)
    if row in (DUMP, XDATCAR):
        return row
    lines = split_lines(text)
    head = list(islice((line for line in _without_xyz_comment(lines, row) if line.strip()), HEAD_LINES))
    if any(_is_data_header(line) for line in head):
        return "lammps-data"
    if _first_nonblank([line for line in head if not line.lstrip().startswith("#")]).startswith("data_"):
        return "cif"
    if _is_poscar(lines):
        return "vasp"
    return row


def _without_xyz_comment(lines: list[str], row: str | None) -> list[str]:
    """The lines, minus the comment line of every frame of an extended XYZ (the line after its atom count, a line of one
    integer, which no atom row is): free text, so it can read like a data header (`100 atoms`) without being one."""
    if row != EXTXYZ:
        return lines
    kept: list[str] = []
    after_count = False
    for line in lines:
        if not after_count:
            kept.append(line)
        after_count = not after_count and line.strip().isdigit()
    return kept


def format_by_name(path: Path) -> str | None:
    """The format a file name gives, when the text gave none. A `.gz` suffix is dropped in any case."""
    name = _unzipped_name(path)
    suffix = Path(name).suffix
    if suffix in _OTHER_FORMAT_BY_SUFFIX:
        return _OTHER_FORMAT_BY_SUFFIX[suffix]
    if suffix in _LAMMPS_DATA_SUFFIXES or name.startswith("data."):
        return "lammps-data"
    if suffix in _LAMMPS_DUMP_SUFFIXES or name.startswith("dump."):
        return "lammps-dump"
    if _is_xdatcar_name(path):
        return "xdatcar"
    if _is_vasp_name(path):
        return "vasp"
    return None


def _unzipped_name(path: Path) -> str:
    """The lower-case file name without a `.gz` suffix (any case): the name that gives the format."""
    return path.name.lower().removesuffix(".gz")


def _is_xdatcar_name(path: Path) -> bool:
    """XDATCAR or *.xdatcar by name (the text rule is the scanner's sniff)."""
    return Path(_unzipped_name(path)).suffix == ".xdatcar" or "XDATCAR" in path.name.upper()


def _is_vasp_name(path: Path) -> bool:
    """POSCAR, CONTCAR or *.vasp by name (the text rule is _is_poscar)."""
    upper = path.name.upper()
    return Path(_unzipped_name(path)).suffix == ".vasp" or "POSCAR" in upper or "CONTCAR" in upper


def _first_nonblank(lines: list[str]) -> str:
    return next((line.strip() for line in lines if line.strip()), "")


def _is_data_header(line: str) -> bool:
    """A LAMMPS data file's header line: `N atoms`, `N atom types`, a box bound (`lo hi xlo xhi`) or a tilt or origin
    line. The keywords come last, so the words are checked from the end."""
    words = line.split("#", 1)[0].split()
    if len(words) == 2 and words[0].isdigit() and words[1] == "atoms":
        return True
    if len(words) == 3 and words[0].isdigit() and words[1:] == ["atom", "types"]:
        return True
    if words[-2:] in (["xlo", "xhi"], ["ylo", "yhi"], ["zlo", "zhi"], ["abc", "origin"]):
        return True
    return len(words) >= 3 and set(TILT_LABELS) <= set(words[-3:])


def _is_poscar(lines: list[str]) -> bool:
    """A POSCAR's layout: a scale factor on line 2, then three cell vectors of three numbers each (lines 3 to 5)."""
    if len(lines) < 7:
        return False
    scale = lines[1].split()
    if len(scale) != 1 or not is_number(scale[0]):
        return False
    return all(len(row) == 3 and all(is_number(x) for x in row) for row in (line.split() for line in lines[2:5]))
