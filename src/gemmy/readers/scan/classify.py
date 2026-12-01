"""What the machines read from a line: blanks, fields, the number grammar (S3), the header signature (matchHeader) and
the LAMMPS ITEM line (dumpHeader). Field separators are spaces and tabs only (S5)."""

from __future__ import annotations

import re
from collections.abc import Callable, Sequence
from enum import Enum

INTEGER = re.compile(rb"[0-9]+")
REAL = re.compile(rb"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eEdD][+-]?[0-9]+)?")
CONFIGURATION = re.compile(rb"[ \t]*(?:Direct|Cartesian) configuration=")
CONFIGURATION_WORDS = (b"Direct configuration=", b"Cartesian configuration=")
# The text a number cut at the end of a line can have: an exact prefix of a real (S3), with at most one dot and an
# exponent only after a mantissa.
REAL_PREFIX = re.compile(rb"[+-]?(?:(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eEdD][+-]?[0-9]*)?|\.?)")
FIELD_SEPARATOR = re.compile(rb"[ \t]+")
# The ITEM names with spaces in them; every other ITEM line's name is its first word.
DUMP_MULTI_WORD_ITEMS = ("NUMBER OF ATOMS", "BOX BOUNDS")
# A VASP 4 header has 6 lines (the counts are the 6th), a VASP 5 header 7 (the species are the 6th, the counts the 7th).
VASP4_COUNTS = 5
VASP5_COUNTS = 6


class Match(Enum):
    """The tri-state of matchHeader: a header starts here, does not, or the lines run out inside a valid header."""

    YES = "yes"
    NO = "no"
    PREFIX = "prefix"


def is_blank(body: bytes) -> bool:
    return not body.strip(b" \t")


def fields(body: bytes) -> list[bytes]:
    return [field for field in FIELD_SEPARATOR.split(body) if field]


def is_integer(token: bytes) -> bool:
    return INTEGER.fullmatch(token) is not None


def is_real(token: bytes) -> bool:
    return REAL.fullmatch(token) is not None


# A count of 2^64 or more saturates at this value (README, S3): no frame has that many rows, so it never completes.
SATURATED_COUNT = 2**64
_SATURATED_DIGITS = len(str(SATURATED_COUNT))


def count_value(token: bytes) -> int:
    """The value of an integer token, saturated at SATURATED_COUNT. Leading zeros do not count toward its length, and a
    token too long for int() is saturated without being converted."""
    digits = token.lstrip(b"0") or b"0"
    if len(digits) > _SATURATED_DIGITS:
        return SATURATED_COUNT
    return min(int(digits), SATURATED_COUNT)


def atom_count(body: bytes) -> int | None:
    """The count a line gives (digits alone, blanks around them), or None when the line is not one."""
    text = body.strip(b" \t")
    return count_value(text) if is_integer(text) else None


def is_configuration(body: bytes) -> bool:
    return CONFIGURATION.match(body) is not None


def is_configuration_prefix(body: bytes) -> bool:
    """A configuration line cut short: its text, without spaces and tabs at either end, starts one of the two words."""
    text = body.strip(b" \t")
    return bool(text) and any(word.startswith(text) for word in CONFIGURATION_WORDS)


def _is_scale(body: bytes) -> bool:
    words = fields(body)
    return len(words) == 1 and is_real(words[0])


def _is_cell_row(body: bytes) -> bool:
    words = fields(body)
    return len(words) == 3 and all(is_real(word) for word in words)


def _is_counts(body: bytes) -> bool:
    words = fields(body)
    return bool(words) and all(is_integer(word) for word in words)


def _is_scale_prefix(body: bytes) -> bool:
    words = fields(body)
    return len(words) == 1 and REAL_PREFIX.fullmatch(words[0]) is not None


def _is_cell_row_prefix(body: bytes) -> bool:
    words = fields(body)
    return (
        0 < len(words) <= 3
        and all(is_real(word) for word in words[:-1])
        and REAL_PREFIX.fullmatch(words[-1]) is not None
    )


def _cut_verdict(
    bodies: Sequence[bytes],
    index: int,
    full: Callable[[bytes], bool],
    prefix: Callable[[bytes], bool],
    cut: bool,
) -> Match | None:
    """None when the line at `index` is a whole line of its place in the header. Otherwise PREFIX when the line is the
    cut last line and a prefix of such a line, and NO when not."""
    if full(bodies[index]):
        return None
    if cut and index == len(bodies) - 1 and prefix(bodies[index]):
        return Match.PREFIX
    return Match.NO


def match_header(bodies: Sequence[bytes], at_end: bool, cut: bool = False) -> Match:
    """Whether a header starts at the first of `bodies` (its title line, blank included). The header is a scale, three
    cell rows, then a VASP 4 counts line or a VASP 5 species and counts line, and a configuration line after them.
    `at_end` says the bodies run to the end of the file: only then is a cut configuration line a prefix. `cut` says the
    last body is the unterminated last line of the file: a prefix of the line that belongs at its place is a PREFIX."""
    if len(bodies) <= 1:
        # A header prefix is two lines or more (R-i): one line is no header tail.
        return Match.NO
    verdict = _cut_verdict(bodies, 1, _is_scale, _is_scale_prefix, cut)
    if verdict is not None:
        return verdict
    for index in (2, 3, 4):
        if index >= len(bodies):
            return Match.PREFIX
        verdict = _cut_verdict(bodies, index, _is_cell_row, _is_cell_row_prefix, cut)
        if verdict is not None:
            return verdict
    if len(bodies) <= VASP4_COUNTS:
        return Match.PREFIX
    if _is_counts(bodies[VASP4_COUNTS]):
        config_at = VASP4_COUNTS + 1
    else:
        # VASP 5: any other line is the species line, blank included; species are not framing (R-m).
        if len(bodies) <= VASP5_COUNTS:
            return Match.PREFIX
        if not _is_counts(bodies[VASP5_COUNTS]):
            return Match.NO
        config_at = VASP5_COUNTS + 1
    if config_at >= len(bodies):
        return Match.PREFIX
    if is_configuration(bodies[config_at]):
        return Match.YES
    if at_end and config_at == len(bodies) - 1 and is_configuration_prefix(bodies[config_at]):
        return Match.PREFIX
    return Match.NO


def dump_header(line: str) -> tuple[str, list[str]] | None:
    """A LAMMPS dump's ITEM line, indented or not: its block name and its arguments. None for a line that is not one. A
    multi-word name matches on whole words, so TIME is not TIMESTEP."""
    body = line.strip(" \t")
    if not body.startswith("ITEM:"):
        return None
    words = [word for word in re.split(r"[ \t]+", body.removeprefix("ITEM:")) if word]
    for name in DUMP_MULTI_WORD_ITEMS:
        name_words = name.split()
        if words[: len(name_words)] == name_words:
            return name, words[len(name_words) :]
    key, *args = words or [""]
    return key, args
