"""The scanner fixtures: every scan.expect.json under tests/fixtures/reader-contract, run through both scanners in
the three ways SCAN-FORMAT.md names: one push, every two-part split, and one byte at a time (small files only: a
one-byte push re-feeds the unfinished line, so the cost is quadratic in the line length).

A case with no scan.expect.json is listed in NO_SCAN_EXPECT with its reason. The guard below fails when a fixture
folder is added without either.
"""

from __future__ import annotations

import json
import random
from pathlib import Path

import pytest

from scan_cli import scan
from scan_compare import py_reply, scanner_missing

CASES_DIR = Path(__file__).resolve().parents[1] / "fixtures" / "reader-contract"
EVERY_SPLIT_MAX_BYTES = 400
ONE_BYTE_MAX_BYTES = 300
RANDOM_SPLITS = 25

# Folders with no scan.expect.json, and why. Their layouts are not multi-frame, so the spec gives no scanner result
# (scanner spec, sniff step 4: the single-frame readers take them), or the spec and expected.json disagree.
NO_SCAN_EXPECT = {
    "R0-dump-file-order": "reading-rule case (phase 1)",
    "R16-dump-duplicate-id": "reading-rule case (phase 1)",
    "R16-dump-gapped-ids": "reading-rule case (phase 1)",
    "R16-dump-ids-are-text": "reading-rule case (phase 1)",
    "R16-dump-missing-id": "reading-rule case (phase 1)",
    "R16-dump-shuffled-frames": "reading-rule case (phase 1)",
    "R16-dump-uuid-ids": "reading-rule case (phase 1)",
    "R2-dump-flags-open-axis": "reading-rule case (phase 1)",
    "R27-xyz-no-lattice-frames": "reading-rule case (phase 1)",
    "R29-extxyz-later-cell-ignored": "reading-rule case (phase 1)",
    "R29-extxyz-later-frame-no-cell": "reading-rule case (phase 1)",
    "R3-dump-flagged-over-plain": "reading-rule case (phase 1)",
    "R3-dump-scaled-with-flags": "reading-rule case (phase 1)",
    "R3-dump-several-triplets": "reading-rule case (phase 1)",
    "R3-dump-xsu-over-flagged": "reading-rule case (phase 1)",
    "R3-dump-xu-over-flagged": "reading-rule case (phase 1)",
    "R30-extxyz-unwrapped-convention": "reading-rule case (phase 1)",
    "R30-extxyz-wrapped-by-default": "reading-rule case (phase 1)",
    "R27-poscar-zero-lattice": "POSCAR: not a multi-frame layout",
    "R26-gro-box": "GRO file: not a multi-frame layout",
    "R26-pdb-cryst1": "PDB file: not a multi-frame layout",
    "R1-data-general-triclinic": "LAMMPS data file: not a multi-frame layout",
    "R1-data-origin-tilted": "LAMMPS data file: not a multi-frame layout",
    "R1-data-rotated-triclinic": "LAMMPS data file: not a multi-frame layout",
    "R1-data-tilt-order": "LAMMPS data file: not a multi-frame layout",
    "R10-poscar-count-comment": "POSCAR: not a multi-frame layout",
    "R10-poscar-no-element": "POSCAR: not a multi-frame layout",
    "R10-poscar-species-labels": "POSCAR: not a multi-frame layout",
    "R10-poscar-vasp4-comment": "POSCAR: not a multi-frame layout",
    "R10-poscar-vasp4-comment-no-element": "POSCAR: not a multi-frame layout",
    "R12-cif-bom": "CIF: not a multi-frame layout",
    "R12-cif-disorder": "CIF: not a multi-frame layout",
    "R12-cif-labels": "CIF: not a multi-frame layout",
    "R12-cif-ordered-occupancy": "CIF: not a multi-frame layout",
    "R13-nomap-data-masses": "LAMMPS data file: not a multi-frame layout",
    "R13-nomap-mass-no-comment": "LAMMPS data file: not a multi-frame layout",
    "R13-nomap-masses-disagree": "LAMMPS data file: not a multi-frame layout",
    "R13-nomap-unnamed-types": "LAMMPS data file: not a multi-frame layout",
    "R13-type-119": "LAMMPS data file: not a multi-frame layout",
    "R2-data-image-flags": "LAMMPS data file: not a multi-frame layout",
    "R5-gzip-by-magic": "gzip of a data file: not a multi-frame layout",
    "R5-literal-filename": "POSCAR: not a multi-frame layout",
    "R6-gzip-case": "gzip of a data file: not a multi-frame layout",
    "R7-type-labels": "LAMMPS data file: not a multi-frame layout",
    "R7-type-labels-full": "LAMMPS data file: not a multi-frame layout",
    "R7-type-labels-permuted": "LAMMPS data file: not a multi-frame layout",
    "R8-map-over-mass": "LAMMPS data file: not a multi-frame layout",
    "R9-label-elements": "LAMMPS data file: not a multi-frame layout",
    "R9-no-element": "LAMMPS data file: not a multi-frame layout",
    "U-R4-extra-field-last-row": "spec (amendment S1) and expected.json disagree (a too-wide last row)",
}


def _folders() -> list[Path]:
    return sorted(p for p in CASES_DIR.iterdir() if p.is_dir())


def _input(folder: Path) -> bytes:
    names = [p for p in folder.iterdir() if p.name not in ("expected.json", "scan.expect.json", "README.md")]
    assert len(names) == 1, folder.name
    return names[0].read_bytes()


def _cases() -> list[Path]:
    return [p for p in _folders() if (p / "scan.expect.json").exists()]


def test_fixture_list_is_complete() -> None:
    """Every fixture folder is either converted or listed in NO_SCAN_EXPECT, and the converted list is not empty."""
    cases = _cases()
    assert cases, "no scan.expect.json on disk"
    unlisted = {p.name for p in _folders() if not (p / "scan.expect.json").exists()} - set(NO_SCAN_EXPECT)
    assert not unlisted, f"fixture folders with no scan.expect.json and no reason: {sorted(unlisted)}"
    assert len(cases) + len(NO_SCAN_EXPECT) == len(_folders())


def _splits(data: bytes) -> list[list[int]]:
    """The push patterns of SCAN-FORMAT.md: the whole file, every two-part split (sampled for a big file), and one byte
    at a time (small files only)."""
    rng = random.Random(len(data))  # deterministic per file size: a failure reproduces
    if len(data) <= EVERY_SPLIT_MAX_BYTES:
        patterns = [[]] + [[cut] for cut in range(1, len(data))]
    else:
        patterns = [[]] + [[rng.randrange(1, len(data))] for _ in range(RANDOM_SPLITS)]
    if len(data) <= ONE_BYTE_MAX_BYTES:
        patterns.append(list(range(1, len(data))))
    return patterns


# Fixtures a scanner does not meet yet, by (side, folder): a strict xfail named by the rule and the spec clause.
# Found when scan-tests met scan-ts and scan-py (the differential's shrunk inputs, see the merge report).
KNOWN_SCANNER_DIVERGENCES: dict[tuple[str, str], str] = {}


def _scanner_params() -> list:
    params = []
    for side in ("python", "ts"):
        for folder in _cases():
            reason = KNOWN_SCANNER_DIVERGENCES.get((side, folder.name))
            marks = [pytest.mark.xfail(strict=True, reason=reason)] if reason else []
            params.append(pytest.param(side, folder, id=f"{folder.name}-{side}", marks=marks))
    return params


@pytest.mark.parametrize(("side", "folder"), _scanner_params())
def test_scanner_meets_the_fixture(side: str, folder: Path) -> None:
    missing = scanner_missing()
    if missing is not None:
        pytest.skip(missing)
    data = _input(folder)
    expect = json.loads((folder / "scan.expect.json").read_text(encoding="utf-8"))
    run = py_reply if side == "python" else scan
    for splits in _splits(data):
        reply = run(data, folder.name, splits)
        assert reply == expect, f"{side} at splits {splits[:5]}"


# The split-invariance rule of SCAN-FORMAT.md for the Python scanner in-process (from Track B's version): every input
# gives the same frames, end and error however it is pushed. Every case is small, so the two-part splits and the
# one-byte pushes are exhaustive here.


def _outcome(data: bytes, pushes: list[tuple[bytes, bool]]) -> tuple:
    from gemmy.readers.scan.driver import create_scanner
    from gemmy.readers.scan.log import FrameError

    scanner = create_scanner("input")
    refs = []
    try:
        for chunk, final in pushes:
            refs.extend(scanner.push(chunk))
            if final:
                refs.extend(scanner.finish())
    except FrameError as error:
        return ("error", error.frame, error.text)
    header = [(r.number, r.start, r.end, r.timestep, r.header) for r in refs]
    return ("ok", header, scanner.end.frames, scanner.end.dropped_tail)


def _input_bytes(name: str) -> bytes:
    return _input(CASES_DIR / name)


# The in-process Python split tests compare the Python scanner with itself, so only a crash is a divergence there.
PYTHON_SPLIT_CRASHES: dict[str, str] = {}


def _python_split_params() -> list:
    """Every folder for the in-process Python split tests; a folder the Python scanner crashes on is a strict xfail."""
    params = []
    for folder in _folders():
        reason = PYTHON_SPLIT_CRASHES.get(folder.name)
        marks = [pytest.mark.xfail(strict=True, reason=reason)] if reason else []
        params.append(pytest.param(folder.name, marks=marks, id=folder.name))
    return params


@pytest.mark.parametrize("case", _python_split_params())
def test_python_every_two_part_split_gives_the_whole_read(case: str) -> None:
    data = _input_bytes(case)
    whole = _outcome(data, [(data, True)])
    for split in range(len(data) + 1):
        assert _outcome(data, [(data[:split], False), (data[split:], True)]) == whole, (case, split)


@pytest.mark.parametrize("case", _python_split_params())
def test_python_one_byte_at_a_time_gives_the_whole_read(case: str) -> None:
    data = _input_bytes(case)
    pushes = [(data[i : i + 1], i == len(data) - 1) for i in range(len(data))] or [(b"", True)]
    assert _outcome(data, pushes) == _outcome(data, [(data, True)]), case
