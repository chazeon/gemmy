"""The reader contract (docs/plans/reader-contract.md) on the synthetic cases in tests/fixtures/reader-contract. Each
case's folder holds one input file and an expected.json: the lattice rows, the elements, style keys and fractional
coordinates a read gives, or an `error` substring. Every available Python backend and the page's TypeScript reader
(fastatoms in wasm, via tests/ts_bundle.py) must give that result. The page gets the file's raw bytes and decodes them
itself, as the page does. A backend that cannot meet a rule is a strict expected failure, named by its rule.
Skips: a backend that is not installed, and node without web/node_modules (as in the other node tests)."""

from __future__ import annotations

import base64
import functools
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pytest

from gemmy.readers.record import PartialSite, partial_note
from gemmy.readers.selection import READERS, problem
from reader_rounding import ROUND_DIGITS, rounded
from ts_bundle import available as node_available
from ts_bundle import ts_entry

ts_structure = ts_entry("structure")  # the page's reader, as the page reads a file's bytes
ts_binary = ts_entry("binary")  # a PDB or GRO, read by chemfiles

CASES_DIR = Path(__file__).resolve().parents[1] / "fixtures" / "reader-contract"
NODE_CHEMFILES = (CASES_DIR.parents[2] / "web" / "vendor" / "chemfiles" / "node" / "chemfiles.node.mjs").as_uri()
PYTHON_READERS = tuple(READERS)
# (reader, case) -> the rule the reader does not meet yet, and why. A strict expected failure: when the reader starts to
# meet it, the test reports XPASS and the entry is removed.
# A one-word VASP 4 title names no element (R21). The readers read an H atom (or refuse a zero-atom structure)
# where the contract gives the title's error: a reader gap, reported rather than hidden.
_TITLE_NO_ELEMENT = (
    "a one-word VASP 4 title names no element (R21): the reader reads an H atom or refuses a zero-atom structure, "
    "where the contract gives the title's error"
)
EXPECTED_FAILURES: dict[tuple[str, str], str] = {
    (
        "ase",
        "F3-xdatcar-zero-atoms-frame",
    ): (
        "a zero-atom frame 1 (R21): ASE reads an empty structure where the contract refuses it; the page and "
        "fastatoms refuse it"
    ),
    (
        "ase",
        "F3-xdatcar-zero-atoms-single",
    ): _TITLE_NO_ELEMENT,
    (
        "fastatoms",
        "F3-xdatcar-zero-atoms-single",
    ): _TITLE_NO_ELEMENT,
    (
        "ase",
        "F3-xdatcar-config-equals-only",
    ): _TITLE_NO_ELEMENT,
    (
        "fastatoms",
        "F3-xdatcar-config-equals-only",
    ): _TITLE_NO_ELEMENT,
    (
        "ase",
        "F3-xdatcar-trailing-cut-E",
    ): _TITLE_NO_ELEMENT,
    (
        "fastatoms",
        "F3-xdatcar-trailing-cut-E",
    ): _TITLE_NO_ELEMENT,
    (
        "ase",
        "F3-xdatcar-trailing-cut-D",
    ): _TITLE_NO_ELEMENT,
    (
        "fastatoms",
        "F3-xdatcar-trailing-cut-D",
    ): _TITLE_NO_ELEMENT,
    (
        "ase",
        "F3-xdatcar-trailing-cut-1-1-dots",
    ): _TITLE_NO_ELEMENT,
    (
        "fastatoms",
        "F3-xdatcar-trailing-cut-1-1-dots",
    ): _TITLE_NO_ELEMENT,
    (
        "ase",
        "F3-xdatcar-trailing-cut-0-10-1",
    ): _TITLE_NO_ELEMENT,
    (
        "fastatoms",
        "F3-xdatcar-trailing-cut-0-10-1",
    ): _TITLE_NO_ELEMENT,
    (
        "page",
        "F3-xdatcar-zero-atoms-single",
    ): _TITLE_NO_ELEMENT,
    (
        "page",
        "F3-xdatcar-config-equals-only",
    ): _TITLE_NO_ELEMENT,
    (
        "page",
        "F3-xdatcar-trailing-cut-E",
    ): _TITLE_NO_ELEMENT,
    (
        "page",
        "F3-xdatcar-trailing-cut-D",
    ): _TITLE_NO_ELEMENT,
    (
        "page",
        "F3-xdatcar-trailing-cut-1-1-dots",
    ): _TITLE_NO_ELEMENT,
    (
        "page",
        "F3-xdatcar-trailing-cut-0-10-1",
    ): _TITLE_NO_ELEMENT,
    (
        "ase",
        "F3-xdatcar-config-c-after-complete-frame",
    ): _TITLE_NO_ELEMENT,
    (
        "fastatoms",
        "F3-xdatcar-config-c-after-complete-frame",
    ): _TITLE_NO_ELEMENT,
    (
        "page",
        "F3-xdatcar-config-c-after-complete-frame",
    ): _TITLE_NO_ELEMENT,
}


# R26: PDB and GRO files are read by chemfiles in the page. The fastatoms binding reads neither; Python reads both with
# ASE (R19.2), whatever backend the process chose.
_NO_FASTATOMS_PDB_GRO = "the fastatoms binding does not read PDB or GRO files (R26)"
_ASE_D28 = (
    "ASE reads a POSCAR head with no coordinates as a POSCAR and fails with a numpy broadcast error, which does not "
    "name the missing coordinate lines"
)
EXPECTED_FAILURES |= {
    ("ase", "D28-poscar-head-direct-terminated"): _ASE_D28,
    ("ase", "D28-poscar-blank-title-head-direct-terminated"): _ASE_D28,
    ("fastatoms", "R26-pdb-cryst1"): _NO_FASTATOMS_PDB_GRO,
    ("fastatoms", "R26-gro-box"): _NO_FASTATOMS_PDB_GRO,
    ("fastatoms-page", "R26-pdb-cryst1"): _NO_FASTATOMS_PDB_GRO,
    ("fastatoms-page", "R26-gro-box"): _NO_FASTATOMS_PDB_GRO,
}


# R0, R2, R3, R16, R27, R29 and R30 are checked on frames, ids and image flags, which a single read's structure does not
# carry. A case with a `read` section and no `lattice` is checked by the page's normalizer on every frame
# (web/test/structure/reader-contract-read.test.ts); a Python reader gives one frame, so it is held here to a
# one-frame case's exact positions.


@dataclass(frozen=True)
class Case:
    name: str
    path: Path
    types: dict[int, str] | None
    expected: dict[str, Any]

    @property
    def read_only(self) -> bool:
        """A case whose expectation is the normalizer's `read` section alone."""
        return "read" in self.expected and "lattice" not in self.expected and "error" not in self.expected

    @property
    def rule(self) -> str:
        return self.name.split("-", 1)[0]


def _cases() -> list[Case]:
    cases = []
    for folder in sorted(p for p in CASES_DIR.iterdir() if p.is_dir()):
        expected = json.loads((folder / "expected.json").read_text(encoding="utf-8"))
        inputs = [p for p in folder.iterdir() if p.name not in ("expected.json", "scan.expect.json", "README.md")]
        assert len(inputs) == 1, f"{folder.name}: one input file expected, found {[p.name for p in inputs]}"
        types = expected.get("types")
        cases.append(
            Case(
                name=folder.name,
                path=inputs[0],
                types=None if types is None else {int(k): v for k, v in types.items()},
                expected=expected,
            )
        )
    return cases


CASES = _cases()


def test_every_fixture_folder_is_a_case() -> None:
    """The parametrized lists are built from the folders: none empty, none dropped."""
    folders = [p for p in CASES_DIR.iterdir() if p.is_dir()]
    assert CASES and len(CASES) == len(folders)


def _partial_rows(sites) -> list:
    """The partly occupied sites as [index, [[symbol, occupancy], ...]] rows, occupancies rounded, in the order given.
    `sites` holds (index, occupants) pairs, the occupants a list of (symbol, occupancy) pairs."""
    return [
        [index, [[symbol, round(share, ROUND_DIGITS) + 0.0] for symbol, share in occupants]]
        for index, occupants in sites
    ]


def _summary(lattice, elements, style_keys, fractional, partial, note) -> dict[str, Any]:
    return {
        "lattice": rounded(lattice),
        "elements": list(elements),
        "style_keys": list(style_keys),
        "fractional": rounded(fractional),
        "partial": _partial_rows(partial),
        "note": note,
    }


def _outcome_from_python(case: Case, reader: str) -> dict[str, Any]:
    """The read of the case as a comparable dict: lattice, elements, style keys and fractional coordinates, or error."""
    try:
        structure = READERS[reader].read(case.path, case.types or {})
    except Exception as exc:  # the error is what the case checks
        return {"error": str(exc)}
    return _summary(
        structure.lattice,
        [a.element for a in structure.atoms],
        [a.style_key for a in structure.atoms],
        [a.fractional for a in structure.atoms],
        [(site.index, list(site.occupants.items())) for site in structure.partial],
        partial_note(structure.partial),
    )


def _is_chemfiles(case: Case) -> bool:
    return case.path.suffix in (".pdb", ".gro")


def _ts_job(case: Case) -> dict[str, Any]:
    """The page's job: the file's raw bytes (base64), decoded by the page's own decoder in the bundle. A PDB or GRO is
    read by chemfiles (node build), which the job names by its file URL."""
    options: dict[str, Any] = {"fileName": case.path.name}
    if case.types:
        options["configTypes"] = {str(k): v for k, v in case.types.items()}
    raw = base64.b64encode(case.path.read_bytes()).decode("ascii")
    if _is_chemfiles(case):
        return {"fn": "readChemFromBase64", "args": [NODE_CHEMFILES, raw, options]}
    return {"fn": "readStructureFromBase64", "args": [raw, options]}


def _ts_results(cases: list[Case]) -> list[dict[str, Any]]:
    """One result per case: the chemfiles reads run in the binary entry, the others in the structure entry."""
    chem = [case for case in cases if _is_chemfiles(case)]
    plain = [case for case in cases if not _is_chemfiles(case)]
    by_case = dict(
        zip(
            [case.name for case in chem + plain],
            ts_binary.run([_ts_job(case) for case in chem]) + ts_structure.run([_ts_job(case) for case in plain]),
            strict=True,
        )
    )
    return [by_case[case.name] for case in cases]


@functools.cache
def _ts_outcomes() -> dict[str, dict[str, Any]]:
    """The page's reader on every case, one node process per entry; the page's note for each read is a second job."""
    results = _ts_results(list(CASES))
    outcomes, reads = {}, {}
    for case, result in zip(CASES, results, strict=True):
        if "error" in result:
            outcomes[case.name] = {"error": result["error"]}
            continue
        structure = result["ok"]["structure"]
        reads[case.name] = structure["partial"]
        outcomes[case.name] = _summary(
            structure["lattice"],
            [a["element"] for a in structure["atoms"]],
            [a["styleKey"] for a in structure["atoms"]],
            [a["fractional"] for a in structure["atoms"]],
            [(site["index"], list(site["occupants"].items())) for site in structure["partial"]],
            None,
        )
    names = list(reads)
    notes = ts_structure.run([{"fn": "partialNote", "args": [reads[name]]} for name in names])
    for name, note in zip(names, notes, strict=True):
        outcomes[name]["note"] = note["ok"]
    return outcomes


def _check_read(case: Case, outcome: dict[str, Any]) -> None:
    """A Python single read against a `read` section: the last frame's elements and exact positions (fraction plus
    image flags). A case that ends in a failure is a trajectory rule, which a one-frame read does not reach."""
    read = case.expected["read"]
    if "failure" in read or len(read["fractions"]) > 1:
        pytest.skip("a trajectory rule: only the page's normalizer reads every frame")
    assert "error" not in outcome, outcome["error"]
    assert outcome["elements"] == read["elements"]
    exact = [
        [f + n for f, n in zip(fractions, flags, strict=True)]
        for fractions, flags in zip(read["fractions"][-1], read["image_flags"][-1], strict=True)
    ]
    assert outcome["fractional"] == rounded(exact)


def _check(case: Case, outcome: dict[str, Any]) -> None:
    """Holds an outcome to the case's expected result."""
    if case.read_only:
        _check_read(case, outcome)
        return
    expected = case.expected
    if "error" in expected:
        assert "error" in outcome, f"expected an error naming {expected['error']!r}, got {outcome}"
        assert expected["error"] in outcome["error"], outcome["error"]
        return
    assert "error" not in outcome, outcome["error"]
    assert outcome["lattice"] == rounded(expected["lattice"])
    assert outcome["elements"] == expected["elements"]
    assert outcome["style_keys"] == expected["style_keys"]
    assert outcome["fractional"] == expected["fractional"]
    # A case with no partial sites in its expectation has none: no note is raised where the file has none.
    expected_partial = [(site["index"], list(site["occupants"].items())) for site in expected.get("partial", [])]
    assert outcome["partial"] == _partial_rows(expected_partial)
    assert outcome["note"] == expected.get("note")


def _marks(reader: str, case: Case) -> list:
    reason = EXPECTED_FAILURES.get((reader, case.name))
    return [pytest.mark.xfail(strict=True, reason=reason)] if reason else []


def _python_params() -> list:
    params = []
    for reader in PYTHON_READERS:
        cause = problem(reader)
        if cause is not None:
            params.append(pytest.param(reader, None, id=f"{reader}-unusable", marks=pytest.mark.skip(reason=cause)))
            continue
        params += [pytest.param(reader, case, id=f"{reader}-{case.name}", marks=_marks(reader, case)) for case in CASES]
    return params


@pytest.mark.parametrize(("reader", "case"), _python_params())
def test_python_reader_meets_the_contract(reader: str, case: Case | None) -> None:
    _check(case, _outcome_from_python(case, reader))


@pytest.mark.skipif(not node_available(), reason="node or web/node_modules is missing (cd web && npm ci)")
@pytest.mark.parametrize(
    "case", [pytest.param(c, id=f"page-{c.name}", marks=_marks("page", c)) for c in CASES if not c.read_only]
)
def test_page_reader_meets_the_contract(case: Case) -> None:
    _check(case, _ts_outcomes()[case.name])


@pytest.mark.skipif(not node_available(), reason="node or web/node_modules is missing (cd web && npm ci)")
@pytest.mark.skipif(problem("fastatoms") is not None, reason="fastatoms is not usable here (uv sync --group fastatoms)")
@pytest.mark.parametrize(
    "case", [pytest.param(c, id=c.name, marks=_marks("fastatoms-page", c)) for c in CASES if not c.read_only]
)
def test_fastatoms_matches_the_page(case: Case) -> None:
    """The fastatoms binding and the page's fastatoms reader give the same read on every case."""
    python, page = _outcome_from_python(case, "fastatoms"), _ts_outcomes()[case.name]
    if "error" in python or "error" in page:
        assert "error" in python and "error" in page, (python, page)
    else:
        assert python == page


def test_ase_only_formats_are_read_by_ase(tmp_path: Path) -> None:
    """R14: a format outside the five (here ASE's own trajectory format) is read by the ASE backend, by ASE's guess."""
    from ase.build import bulk  # type: ignore

    traj = tmp_path / "bulk.traj"
    from ase.io import write  # type: ignore

    atoms = bulk("NaCl", "rocksalt", a=4.0)
    write(traj, atoms)
    structure = READERS["ase"].read(traj, {})
    assert sorted(a.element for a in structure.atoms) == sorted(atoms.get_chemical_symbols())


# The note's wording (R12) on one mixed site, several, a vacancy and none: Python and the page give each the same text,
# written out here.
NOTE_WORDING = [
    (
        [{"index": 0, "occupants": {"Co": 0.7, "Fe": 0.3}}],
        "1 mixed site: kept the larger share (Co 0.7 over Fe 0.3). Partial occupancy isn't drawn.",
    ),
    (
        [{"index": 0, "occupants": {"Co": 0.7, "Fe": 0.3}}, {"index": 3, "occupants": {"Mn": 0.5, "Ni": 0.5}}],
        "2 mixed sites: kept the larger share at each (first: Co 0.7 over Fe 0.3). Partial occupancy isn't drawn.",
    ),
    (
        [{"index": 1, "occupants": {"Cl": 0.5}}],
        "1 partly occupied site: kept the larger share (Cl 0.5). Partial occupancy isn't drawn.",
    ),
    ([], None),
]


@pytest.mark.skipif(not node_available(), reason="node or web/node_modules is missing (cd web && npm ci)")
@pytest.mark.parametrize(("sites", "text"), NOTE_WORDING)
def test_partial_note_wording_is_the_same_on_the_page(sites: list, text: str | None) -> None:
    python_sites = [PartialSite(site["index"], site["occupants"]) for site in sites]
    [page] = ts_structure.run([{"fn": "partialNote", "args": [sites]}])
    assert partial_note(python_sites) == text
    assert page["ok"] == text
