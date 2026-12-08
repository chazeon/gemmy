"""Reader edge-case parity: the same small synthetic input read by the ASE backend, the fastatoms binding and the page's
reader (tests/ts_bundle.py), held to hand-written expectations and to each other. It extends the harness of
tests/readers/test_reader_contract.py (the rounding, the readers table, the page's job through readStructureFromBase64)
with
what its fixture folders do not compare: `pbc` (R25), and POSCAR, extended XYZ, dump and data-file inputs the fixtures
do not hold. The fixture folders are shared with the scanner tests, so these cases are written here as text.

A case's `expected` holds what the contract gives, worked out by hand: `pbc`, and any of `elements`, `style_keys`,
`fractional` and `lattice` the case is about, or `error`. Where a backend does not meet it, XFAIL names the rule and the
reason (strict: the entry goes when the backend meets the rule). The second test holds the backends equal to each other
on every field, whether or not the case states it.
"""

from __future__ import annotations

import base64
import functools
import gzip
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import pytest

from gemmy.readers.selection import READERS, problem
from reader_rounding import rounded
from ts_bundle import available as node_available
from ts_bundle import ts_entry

bundle = ts_entry("structure")

pytestmark = pytest.mark.skipif(not node_available(), reason="node or web/node_modules is missing (cd web && npm ci)")

BACKENDS = ("ase", "fastatoms", "page")
POSCAR_BODY = "1.0\n4 0 0\n0 4 0\n0 0 4\nFe\n2\nDirect\n0.25 0.25 0.25\n0.75 0.5 0.0\n"
FRACTIONAL = [[0.25, 0.25, 0.25], [0.75, 0.5, 0.0]]
CUBE = [[4.0, 0.0, 0.0], [0.0, 4.0, 0.0], [0.0, 0.0, 4.0]]
ALL, NONE = (True, True, True), (False, False, False)
FE_FE = {"elements": ["Fe", "Fe"]}
FE_FE_KEYED = {"elements": ["Fe", "Fe"], "style_keys": ["Fe", "Fe"], "fractional": FRACTIONAL}


@dataclass(frozen=True)
class Edge:
    name: str  # the rule the case is about, then what it holds
    file_name: str
    content: str | bytes
    expected: dict[str, Any]
    types: dict[int, str] = field(default_factory=dict)


def _poscar(**swaps: str) -> str:
    text = "Fe\n" + POSCAR_BODY
    for old, new in swaps.items():
        text = text.replace(old.replace("_", " "), new)
    return text


def _extxyz(header_extra: str = "", comment_extra: str = "", lattice: str = "4 0 0 0 4 0 0 0 4") -> str:
    return (
        f'2\nLattice="{lattice}" {header_extra} Properties=species:S:1:pos:R:3 {comment_extra}\n'
        "Fe 1.0 1.0 1.0\nFe 3.0 2.0 0.0\n"
    )


def _dump(codes: str, tilt: str = "") -> str:
    rows = "0.0 4.0 0.0\n0.0 4.0 0.0\n0.0 4.0 0.0\n" if tilt else "0.0 4.0\n0.0 4.0\n0.0 4.0\n"
    return (
        "ITEM: TIMESTEP\n0\nITEM: NUMBER OF ATOMS\n2\n"
        f"ITEM: BOX BOUNDS {tilt}{codes}\n{rows}"
        "ITEM: ATOMS id type x y z\n1 1 1.0 1.0 1.0\n2 1 3.0 2.0 0.0\n"
    )


def _dump_box(codes: str) -> Edge:
    pbc = tuple("p" in code for code in codes.split())
    return Edge(f"R25-dump-bounds-{codes.replace(' ', '-')}", "box.dump", _dump(codes), {"pbc": pbc})


DATA = (
    "gemmy data\n\n2 atoms\n1 atom types\n\n0 4 xlo xhi\n0 4 ylo yhi\n0 4 zlo zhi\n\nMasses\n\n1 55.845 # Fe\n\n"
    "Atoms # atomic\n\n1 1 1.0 1.0 1.0\n2 1 3.0 2.0 0.0\n"
)
CIF = (
    "data_fe\n_cell_length_a 4\n_cell_length_b 4\n_cell_length_c 4\n_cell_angle_alpha 90\n_cell_angle_beta 90\n"
    "_cell_angle_gamma 90\nloop_\n_atom_site_label\n_atom_site_type_symbol\n"
    "_atom_site_fract_x\n_atom_site_fract_y\n_atom_site_fract_z\n"
    "Fe1 Fe 0.25 0.25 0.25\nFe2 Fe 0.75 0.5 0.0\n"
)

EDGES = [
    # R25: the periodic flags of each format.
    Edge("R25-poscar-all-periodic", "POSCAR", _poscar(), {"pbc": ALL, **FE_FE}),
    Edge("R25-data-all-periodic", "box.data", DATA, {"pbc": ALL, **FE_FE}),
    Edge("R25-cif-all-periodic", "fe.cif", CIF, {"pbc": ALL, **FE_FE_KEYED}),
    Edge("R25-extxyz-no-pbc-key", "a.extxyz", _extxyz(), {"pbc": ALL, **FE_FE_KEYED}),
    Edge("R25-extxyz-pbc-TTF", "a.extxyz", _extxyz('pbc="T T F"'), {"pbc": (True, True, False), **FE_FE_KEYED}),
    Edge("R25-extxyz-pbc-FTT", "a.extxyz", _extxyz('pbc="F T T"'), {"pbc": (False, True, True)}),
    Edge("R25-extxyz-pbc-FFF", "a.extxyz", _extxyz('pbc="F F F"'), {"pbc": NONE}),
    Edge("R25-extxyz-pbc-digits", "a.extxyz", _extxyz('pbc="1 0 1"'), {"pbc": (True, False, True)}),
    Edge("R25-extxyz-pbc-words", "a.extxyz", _extxyz('pbc="true false true"'), {"pbc": (True, False, True)}),
    Edge("R25-extxyz-pbc-unquoted-T", "a.extxyz", _extxyz("pbc=T"), {"pbc": ALL}),
    Edge("R25-extxyz-pbc-inside-quoted-value", "a.extxyz", _extxyz("", 'note="pbc=F F F"'), {"pbc": ALL}),
    *[
        _dump_box(codes)
        for codes in ("pp pp pp", "pp pp ff", "ff ff ff", "pf sp ss", "sm pp ff", "fp pm mp", "ss ss ss", "pp ff pp")
    ],
    Edge("R25-dump-tilted-bounds", "box.dump", _dump("pp pp ff", tilt="xy xz yz "), {"pbc": (True, True, False)}),
    Edge(
        "R25-dump-first-frame-bounds",
        "box.dump",
        _dump("ff pp pp") + _dump("pp pp pp"),
        {"pbc": (False, True, True)},
    ),
    # R10 and R5: POSCAR titles and layouts.
    Edge("R10-poscar-numeric-title", "POSCAR", "1.5\n" + POSCAR_BODY, {"pbc": ALL, **FE_FE, "fractional": FRACTIONAL}),
    Edge(
        "R10-poscar-selective-dynamics",
        "POSCAR",
        _poscar(Direct="Selective dynamics\nDirect")
        .replace("0.25 0.25 0.25", "0.25 0.25 0.25 T T F")
        .replace("0.75 0.5 0.0", "0.75 0.5 0.0 F F F"),
        {"pbc": ALL, **FE_FE, "fractional": FRACTIONAL},
    ),
    Edge(
        "R10-poscar-cartesian",
        "POSCAR",
        _poscar().replace("Direct\n0.25 0.25 0.25\n0.75 0.5 0.0\n", "Cartesian\n1.0 1.0 1.0\n3.0 2.0 0.0\n"),
        {"pbc": ALL, "fractional": FRACTIONAL},
    ),
    Edge(
        "R10-poscar-scale-two",
        "POSCAR",
        "Fe\n2.0\n2 0 0\n0 2 0\n0 0 2\nFe\n2\nDirect\n0.25 0.25 0.25\n0.75 0.5 0.0\n",
        {"pbc": ALL, "lattice": CUBE, "fractional": FRACTIONAL},
    ),
    Edge(
        "R10-poscar-negative-scale-is-volume",
        "POSCAR",
        "Fe\n-64.0\n1 0 0\n0 1 0\n0 0 1\nFe\n2\nDirect\n0.25 0.25 0.25\n0.75 0.5 0.0\n",
        {"pbc": ALL, "lattice": CUBE},
    ),
    Edge("R10-poscar-crlf", "POSCAR", _poscar().replace("\n", "\r\n"), {"pbc": ALL, **FE_FE}),
    Edge("R10-poscar-lone-cr", "POSCAR", _poscar().replace("\n", "\r"), {"pbc": ALL, **FE_FE}),
    Edge("R5-extxyz-lone-cr", "a.extxyz", _extxyz().replace("\n", "\r"), {"pbc": ALL, **FE_FE}),
    Edge("R5-data-lone-cr", "box.data", DATA.replace("\n", "\r"), {"pbc": ALL, **FE_FE}),
    Edge("R5-dump-lone-cr", "box.dump", _dump("pp pp ff").replace("\n", "\r"), {"pbc": (True, True, False)}),
    Edge("R5-cif-lone-cr", "fe.cif", CIF.replace("\n", "\r"), {"pbc": ALL, **FE_FE_KEYED}),
    Edge("R5-cif-crlf", "fe.cif", CIF.replace("\n", "\r\n"), {"pbc": ALL, **FE_FE_KEYED}),
    Edge(
        "R5-poscar-mixed-line-ends",
        "POSCAR",
        _poscar().replace("\n", "\r", 3).replace("\n", "\r\n", 2),
        {"pbc": ALL, **FE_FE},
    ),
    Edge("R10-poscar-tab-separated", "POSCAR", _poscar().replace(" ", "\t"), {"pbc": ALL, **FE_FE}),
    Edge("R10-poscar-comments-after-bang", "POSCAR", _poscar(Fe_2="Fe ! s\n2 ! n"), {"pbc": ALL, **FE_FE}),
    Edge(
        "R10-poscar-species-labels",
        "POSCAR",
        "x\n1.0\n4 0 0\n0 4 0\n0 0 4\nFe_pv O\n1 1\nDirect\n0 0 0\n0.5 0.5 0.5\n",
        {"pbc": ALL, "elements": ["Fe", "O"], "style_keys": ["Fe_pv", "O"]},
    ),
    Edge("R5-poscar-no-final-newline", "POSCAR", _poscar().rstrip("\n"), {"pbc": ALL, **FE_FE}),
    Edge("R5-poscar-gzip-by-magic", "structure.dat", gzip.compress(_poscar().encode()), {"pbc": ALL, **FE_FE}),
    Edge("R6-poscar-vasp-suffix", "fe.vasp", _poscar(), {"pbc": ALL, **FE_FE}),
    # R11 and R5: extended XYZ comments.
    Edge("R5-xyz-comment-looks-like-data-header", "a.xyz", _extxyz("", 'note="100 atoms"'), {"pbc": ALL, **FE_FE}),
    Edge("R11-extxyz-equals-in-quoted-value", "a.xyz", _extxyz("", 'note="a=b c=d"'), {"pbc": ALL, **FE_FE}),
    Edge(
        "R11-extxyz-extra-column",
        "a.xyz",
        '2\nLattice="4 0 0 0 4 0 0 0 4" Properties=species:S:1:pos:R:3:mass:R:1\n'
        "Fe 1.0 1.0 1.0 55.8\nFe 3.0 2.0 0.0 55.8\n",
        {"pbc": ALL, **FE_FE},
    ),
    Edge(
        "R11-extxyz-single-quoted-lattice",
        "a.xyz",
        "2\nLattice='4 0 0 0 4 0 0 0 4' Properties=species:S:1:pos:R:3\nFe 1.0 1.0 1.0\nFe 3.0 2.0 0.0\n",
        {"pbc": ALL, "lattice": CUBE},
    ),
    Edge("R11-extxyz-species-case", "a.xyz", _extxyz().replace("Fe", "fe"), {"elements": ["Fe", "Fe"]}),
    Edge(
        "R11-extxyz-triclinic-lattice",
        "a.xyz",
        _extxyz(lattice="4 0 0 -1 4 0 0.5 0.25 4"),
        {"pbc": ALL, "lattice": [[4, 0, 0], [-1, 4, 0], [0.5, 0.25, 4]]},
    ),
    # R8, R9 and R13 on a dump and a data file.
    Edge(
        "R8-dump-map-label",
        "box.dump",
        _dump("pp pp pp"),
        {"pbc": ALL, "elements": ["Fe", "Fe"], "style_keys": ["Fe1", "Fe1"]},
        {1: "Fe1"},
    ),
    Edge("R9-dump-map-label-names-no-element", "box.dump", _dump("pp pp pp"), {"error": "Qq"}, {1: "Qq"}),
    Edge(
        "R13-data-mass-comment-wins",
        "box.data",
        DATA.replace("55.845 # Fe", "55.845 # Mg"),
        {"pbc": ALL, "elements": ["Mg", "Mg"], "style_keys": ["Mg", "Mg"]},
    ),
    Edge(
        "R13-data-mass-comment-with-number",
        "box.data",
        DATA.replace("55.845 # Fe", "55.845 # Fe1"),
        {"pbc": ALL, "elements": ["Fe", "Fe"], "style_keys": ["Fe1", "Fe1"]},
    ),
    Edge(
        "R13-data-mass-only",
        "box.data",
        DATA.replace(" # Fe", ""),
        {"pbc": ALL, "elements": ["Fe", "Fe"], "style_keys": ["1", "1"]},
    ),
    Edge(
        "R13-data-unknown-mass",
        "box.data",
        DATA.replace("55.845 # Fe", "7777"),
        {"pbc": ALL, "elements": ["X", "X"], "style_keys": ["1", "1"]},
    ),
    Edge("R5-data-blank-title-any-name", "box.txt", DATA.replace("gemmy data", ""), {"pbc": ALL, **FE_FE}),
    Edge("R5-data-crlf", "box.data", DATA.replace("\n", "\r\n"), {"pbc": ALL, **FE_FE}),
]

# (backend, case) -> why the backend does not meet the rule. Strict: the entry goes when the backend meets it.
_LINE_BREAKS = (
    "the contract's line breaks (LF, CRLF or a lone CR, in any mix; reader-contract.md, top) are not all split"
)
XFAIL: dict[tuple[str, str], str] = {
    ("ase", "R5-cif-lone-cr"): f"{_LINE_BREAKS}: ASE's CIF read gives no atoms for a lone-CR file",
}


def _raw(edge: Edge) -> bytes:
    return edge.content if isinstance(edge.content, bytes) else edge.content.encode()


def _outcome_python(edge: Edge, reader: str, path: Path) -> dict[str, Any]:
    try:
        s = READERS[reader].read(path, dict(edge.types))
    except Exception as exc:  # the error is what a case checks
        return {"error": str(exc)}
    return {
        "pbc": tuple(s.pbc),
        "lattice": rounded(s.lattice),
        "elements": [a.element for a in s.atoms],
        "style_keys": [a.style_key for a in s.atoms],
        "fractional": rounded([a.fractional for a in s.atoms]),
    }


@functools.cache
def _page_outcomes() -> dict[str, dict[str, Any]]:
    jobs = []
    for edge in EDGES:
        options: dict[str, Any] = {"fileName": edge.file_name}
        if edge.types:
            options["configTypes"] = {str(k): v for k, v in edge.types.items()}
        jobs.append({"fn": "readStructureFromBase64", "args": [base64.b64encode(_raw(edge)).decode("ascii"), options]})
    outcomes = {}
    for edge, result in zip(EDGES, bundle.run(jobs), strict=True):
        if "error" in result:
            outcomes[edge.name] = {"error": result["error"]}
            continue
        s = result["ok"]["structure"]
        outcomes[edge.name] = {
            "pbc": tuple(s["pbc"]),
            "lattice": rounded(s["lattice"]),
            "elements": [a["element"] for a in s["atoms"]],
            "style_keys": [a["styleKey"] for a in s["atoms"]],
            "fractional": rounded([a["fractional"] for a in s["atoms"]]),
        }
    return outcomes


def _outcome(edge: Edge, backend: str, tmp_path: Path) -> dict[str, Any]:
    if backend == "page":
        return _page_outcomes()[edge.name]
    if (cause := problem(backend)) is not None:
        pytest.skip(cause)
    path = tmp_path / backend / edge.name / edge.file_name
    path.parent.mkdir(parents=True)
    path.write_bytes(_raw(edge))
    return _outcome_python(edge, backend, path)


def _marks(backend: str, edge: Edge) -> list:
    reason = XFAIL.get((backend, edge.name))
    return [pytest.mark.xfail(strict=True, reason=reason)] if reason else []


@pytest.mark.parametrize(
    ("backend", "edge"),
    [pytest.param(b, e, id=f"{b}-{e.name}", marks=_marks(b, e)) for e in EDGES for b in BACKENDS],
)
def test_backend_meets_the_edge_case(backend: str, edge: Edge, tmp_path: Path) -> None:
    got = _outcome(edge, backend, tmp_path)
    expected = edge.expected
    if "error" in expected:
        assert "error" in got and expected["error"] in got["error"], got
        return
    assert "error" not in got, got["error"]
    for key, want in expected.items():
        if key == "pbc":
            assert got[key] == tuple(want), key
        elif key in ("lattice", "fractional"):
            assert got[key] == rounded(want), key
        else:
            assert got[key] == want, key


def _agree_marks(edge: Edge) -> list:
    """The case is a known difference when any backend has an XFAIL entry for it."""
    reasons = [r for (b, name), r in XFAIL.items() if name == edge.name]
    return [pytest.mark.xfail(strict=True, reason=reasons[0])] if reasons else []


@pytest.mark.parametrize("edge", [pytest.param(e, id=e.name, marks=_agree_marks(e)) for e in EDGES])
def test_the_backends_agree_on_the_edge_case(edge: Edge, tmp_path: Path) -> None:
    """Every backend gives the same read of the case on every field, or all of them refuse it."""
    outcomes = {b: _outcome(edge, b, tmp_path) for b in BACKENDS}
    refused = {b for b, o in outcomes.items() if "error" in o}
    assert not refused or refused == set(BACKENDS), outcomes
    if not refused:
        assert outcomes["ase"] == outcomes["fastatoms"] == outcomes["page"], outcomes
