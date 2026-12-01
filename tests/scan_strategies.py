"""Hypothesis generators of trajectory files for the frame scanner (docs/plans/trajectory-clean-design.md, §7.3).

Three layouts: LAMMPS dump, extended XYZ and XDATCAR. A valid trajectory is built as a list of lines with their
terminators, so the mutations can drop a row or add blank lines and still write valid bytes. Numbers come only from the
grammar of scan-spec-amendments.md S3: integers `[0-9]+`, reals with an `E` or Fortran `D` exponent.
Blank lines appear only where the spec allows them. The generators emit no byte flips and no hostile files.
"""

from __future__ import annotations

import gzip
import os
import random
from dataclasses import dataclass

from hypothesis import HealthCheck, settings
from hypothesis import seed as hypothesis_seed
from hypothesis import strategies as st

LAYOUTS = ("lammps-dump", "extxyz", "xdatcar")

# The fuzz budget (scripts/check.sh). The default run sets no GEMMY_SCAN_EXAMPLES: it is derandomized, so it repeats the
# same examples. A run with a budget (check.sh --slow) draws fresh examples from a seed, GEMMY_SCAN_SEED if set, else a
# random one; the seed is noted, so a failure prints it.
EXAMPLES = int(os.environ.get("GEMMY_SCAN_EXAMPLES", "200"))
RANDOM_BUDGET = "GEMMY_SCAN_EXAMPLES" in os.environ
SEED = int(os.environ.get("GEMMY_SCAN_SEED") or random.SystemRandom().randrange(2**31)) if RANDOM_BUDGET else None
SEED_NOTE = f"scanner fuzz: random examples, seed {SEED}" if RANDOM_BUDGET else "scanner fuzz: derandomized"


def budget(test):
    """The Hypothesis settings of a scanner fuzz test: EXAMPLES examples, derandomized unless a budget is given."""
    budgeted = settings(
        max_examples=EXAMPLES,
        deadline=None,
        derandomize=not RANDOM_BUDGET,
        suppress_health_check=[HealthCheck.too_slow, HealthCheck.data_too_large],
    )(test)
    return hypothesis_seed(SEED)(budgeted) if RANDOM_BUDGET else budgeted


INTEGER_RE = r"[0-9]{1,4}"
REAL_RE = r"[+-]?([0-9]{1,3}(\.[0-9]{0,3})?|\.[0-9]{1,3})([eEdD][+-]?[0-9]{1,2})?"
SYMBOLS = ("Fe", "O", "Mg", "Na")
EOLS = ("\n", "\r\n", "\r")


@dataclass(frozen=True)
class Line:
    text: str
    row: bool = False  # an atom row: the mutations may drop it
    eol: str = "\n"


@dataclass(frozen=True)
class Trajectory:
    layout: str
    lines: tuple[Line, ...]
    bom: bool
    frames: int  # complete frames in the file, as written

    def data(self) -> bytes:
        body = "".join(line.text + line.eol for line in self.lines).encode("utf-8")
        return (b"\xef\xbb\xbf" if self.bom else b"") + body


@dataclass(frozen=True)
class Case:
    """A file to scan. gzipped: the page decodes it before the scanner, so the scanner gets the inner bytes."""

    data: bytes
    gzipped: bool

    def scanner_bytes(self) -> bytes:
        return gzip.decompress(self.data) if self.gzipped else self.data


REAL = st.from_regex(REAL_RE, fullmatch=True)


def _eol_strategy(mixed: bool):
    if mixed:
        return st.sampled_from(EOLS)
    return st.just("\n")


def _blank():
    return st.from_regex(r"[ \t]{0,3}", fullmatch=True)


def _ints(lo: int, hi: int):
    return st.integers(lo, hi).map(str)


# -- LAMMPS dump -------------------------------------------------------------------------------------------------------


@st.composite
def dump_trajectory(draw, *, mixed_eol: bool | None = None):
    mixed = draw(st.booleans()) if mixed_eol is None else mixed_eol
    eol = _eol_strategy(mixed)
    coords = draw(st.sampled_from([("x", "y", "z"), ("xs", "ys", "zs")]))
    extra = draw(st.sampled_from([(), ("element",), ("ix", "iy", "iz")]))
    columns = ("id", "type", *coords, *extra)
    lines: list[Line] = []
    frames = draw(st.integers(1, 3))

    def add(text: str, row: bool = False) -> None:
        lines.append(Line(text, row, draw(eol)))

    for _ in range(frames):
        add("ITEM: TIMESTEP")
        add(draw(_ints(0, 9999)))
        if draw(st.booleans()):
            add("ITEM: TIME")
            add(draw(REAL))
        if draw(st.booleans()):
            add("ITEM: UNITS")
            add("metal")
        n = draw(st.integers(1, 3))
        add("ITEM: NUMBER OF ATOMS")
        add(str(n))
        add("ITEM: BOX BOUNDS pp pp pp")
        for _axis in range(3):
            add(f"{draw(REAL)} {draw(REAL)}")
        if draw(st.booleans()):
            add("ITEM: EXTRA")
            add(draw(st.from_regex(r"[a-z]{1,6}", fullmatch=True)))
        add("ITEM: ATOMS " + " ".join(columns))
        for i in range(n):
            if draw(st.booleans()):
                add(draw(_blank()))
            fields = [str(i + 1), draw(_ints(1, 3))]
            for _axis in coords:
                fields.append(draw(REAL))
            for name in extra:
                fields.append(draw(st.sampled_from(SYMBOLS)) if name == "element" else draw(_ints(0, 2)))
            add(" ".join(fields), row=True)
    return Trajectory("lammps-dump", tuple(lines), draw(st.booleans()), frames)


# -- extended XYZ ------------------------------------------------------------------------------------------------------

# (Properties text, column kinds in order): S a symbol, I an integer, R3 three reals. The widths give C (S2, R-a).
PROPERTY_SETS = (
    ("species:S:1:pos:R:3", ("S", "R3")),
    ("species:S:1:Z:I:1:pos:R:3", ("S", "I", "R3")),
    ("species:S:1:pos:R:3:id:I:1", ("S", "R3", "I")),
)


@st.composite
def extxyz_trajectory(draw, *, mixed_eol: bool | None = None):
    mixed = draw(st.booleans()) if mixed_eol is None else mixed_eol
    eol = _eol_strategy(mixed)
    lines: list[Line] = []
    frames = draw(st.integers(1, 3))

    def add(text: str, row: bool = False) -> None:
        lines.append(Line(text, row, draw(eol)))

    for _ in range(frames):
        n = draw(st.integers(1, 3))
        add(str(n))
        props, kinds = draw(st.sampled_from(PROPERTY_SETS))
        add(f'Lattice="4 0 0 0 4 0 0 0 4" Properties={props} pbc="T T T"')
        for _row in range(n):
            if draw(st.booleans()):
                add(draw(_blank()))  # a blank line between rows is skipped
            fields = []
            for kind in kinds:
                if kind == "S":
                    fields.append(draw(st.sampled_from(SYMBOLS)))
                elif kind == "I":
                    fields.append(draw(_ints(0, 99)))
                else:
                    fields.extend(draw(REAL) for _ in range(3))
            add(" ".join(fields), row=True)
        for k in range(draw(st.integers(0, 3))):
            add(f"VEC{k + 1} {draw(REAL)} 0 0")  # S2: right after the rows, at most three
        if draw(st.booleans()):
            add(draw(_blank()))  # a blank line before the next count is allowed
    return Trajectory("extxyz", tuple(lines), draw(st.booleans()), frames)


# -- XDATCAR -----------------------------------------------------------------------------------------------------------


@st.composite
def xdatcar_trajectory(draw, *, mixed_eol: bool | None = None):
    mixed = draw(st.booleans()) if mixed_eol is None else mixed_eol
    eol = _eol_strategy(mixed)
    lines: list[Line] = []

    def add(text: str, row: bool = False) -> None:
        lines.append(Line(text, row, draw(eol)))

    def header(vasp5: bool, title: str, n: int) -> None:
        add(title)
        add(draw(REAL))
        for _ in range(3):
            add(" ".join(draw(REAL) for _ in range(3)))
        if vasp5:
            add("Fe O")
        first = draw(st.integers(0, n))  # the counts of the two species sum to the frame's row count
        add(f"{first} {n - first}")

    def config(direct: bool, number: int) -> None:
        word = "Direct" if direct else "Cartesian"
        pad = " " * draw(st.integers(0, 2))
        add(f"{pad}{word} configuration={' ' * draw(st.integers(0, 5))}{number}")

    vasp5 = draw(st.booleans())
    frames = draw(st.integers(1, 3))
    for number in range(1, frames + 1):
        n = draw(st.integers(1, 3))
        if number == 1:  # line 0 may be a blank title (START)
            title = draw(st.sampled_from(["Fe O", "frame title", "Fe_pv O", ""]))
            header(vasp5, title, n)
        elif draw(st.booleans()):  # a frame with its own header (a variable cell)
            header(vasp5, draw(st.sampled_from(["Fe O", "frame title"])), n)
        config(draw(st.booleans()), number)
        for _ in range(n):
            if draw(st.booleans()):
                add(draw(_blank()))
            add(" ".join(draw(REAL) for _ in range(3)), row=True)
        if draw(st.booleans()):
            add(draw(_blank()))  # blank lines between frames are skipped
    return Trajectory("xdatcar", tuple(lines), draw(st.booleans()), frames)


TRAJECTORIES = {
    "lammps-dump": dump_trajectory,
    "extxyz": extxyz_trajectory,
    "xdatcar": xdatcar_trajectory,
}


# -- mutations ---------------------------------------------------------------------------------------------------------


def _header_cut(draw, traj: Trajectory) -> int:
    """A byte offset inside one of the file's header or configuration lines (its non-row lines), so a cut lands where
    a VASP header is being written: a cut configuration line, a header's last line, the line before a header."""
    spans = []
    at = len(b"\xef\xbb\xbf") if traj.bom else 0
    for line in traj.lines:
        size = len((line.text + line.eol).encode("utf-8"))
        if not line.row and line.text.strip():
            spans.append((at, at + size))
        at += size
    start, end = draw(st.sampled_from(spans))
    return draw(st.integers(max(1, start), end))


def _with_lines(traj: Trajectory, lines) -> Trajectory:
    return Trajectory(traj.layout, tuple(lines), traj.bom, traj.frames)


@st.composite
def mutated_case(draw, layout: str):
    """One realistic mutation of a valid trajectory, or the unchanged file (about one case in six)."""
    base = draw(TRAJECTORIES[layout]())
    other = draw(TRAJECTORIES[layout]())
    kind = draw(st.sampled_from(["valid", "truncate", "cut-then-good", "drop-row", "blank-tail", "gzip"]))
    data = base.data()
    if kind == "truncate":  # a run being written: cut at a random byte, often inside an XDATCAR header
        at = _header_cut(draw, base) if layout == "xdatcar" and draw(st.booleans()) else None
        data = data[: at if at is not None else draw(st.integers(1, len(data)))]
    elif kind == "cut-then-good":  # a cut frame followed by a good one
        # The appended file's BOM is dropped: a BOM is only read at the start of a file (the spec's BOM rule).
        data = data[: draw(st.integers(1, len(data)))] + other.data().removeprefix(b"\xef\xbb\xbf")
    elif kind == "drop-row":
        rows = [i for i, line in enumerate(base.lines) if line.row]
        if rows:
            drop = draw(st.sampled_from(rows))
            data = _with_lines(base, [line for i, line in enumerate(base.lines) if i != drop]).data()
    elif kind == "blank-tail":  # blank lines after the file, and padding spaces on a final line
        tail = draw(st.lists(st.sampled_from(["", " ", "\t", "   "]), min_size=1, max_size=4))
        data = data + "".join(t + draw(_eol_strategy(False)) for t in tail).encode("utf-8")
    elif kind == "gzip":
        return Case(gzip.compress(data), gzipped=True)
    return Case(data, gzipped=False)


def valid_trajectory(layout: str):
    return TRAJECTORIES[layout]()


def random_split_points(data: bytes, rng: random.Random, count: int) -> list[int]:
    """Ascending split offsets strictly inside the file: the differential's random two-part and multi-part pushes."""
    if len(data) < 2:
        return []
    return sorted(rng.sample(range(1, len(data)), min(count, len(data) - 1)))
