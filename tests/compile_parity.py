"""Compile-parity helpers: the TypeScript compile (engine/assemble-frame.ts `compileStructureFrame`, through the engine
entry) against Python's one-frame compile (compile/assemble_frame.py `compile_structure`), for the fixtures, the
committed examples, the LAMMPS inputs and the color-scheme variants. The parity test is
tests/py-compile/test_scene_parity.py; the other areas that check a compile against Python import the check from here
(tests/compile, tests/config, tests/detect, tests/py-compile).

The comparison: after a JSON round trip, every field compares exactly, except the geometric numbers (positions,
fractions, cell and box vectors and origins, radii and vectors), which compare within GEOMETRIC_TOLERANCE per component.
A hull's winding is checked on both documents, then its facets (the sets of point keys of each plane) are compared,
since two hull libraries may choose different diagonals on one facet. A ring's faces compare exactly. The warnings of
both compilers must be the same. Both documents must validate as (validate_scene).

Fixtures are discovered from disk (every tests/fixtures/*/scene.golden.json).
"""

from __future__ import annotations

import base64
import copy
import dataclasses
import functools
import json
import warnings
from dataclasses import dataclass
from operator import itemgetter
from pathlib import Path
from typing import Any

import pytest

from ts_bundle import ts_entry

engine = ts_entry("engine")

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "tests" / "fixtures"
EXAMPLES = ROOT / "examples"
WEB = ROOT / "web"
NODE_CHEMFILES = (WEB / "vendor" / "chemfiles" / "node" / "chemfiles.node.mjs").as_uri()
# Examples above 5000 atoms run under -m slow.
LARGE_EXAMPLES = frozenset({"apoferritin", "nav17-6j8i", "nucleosome-1kx5"})
# Two unit vectors (or their offsets) closer than this are the same plane. Positions are compared rounded, so the
# plane of a facet is found from the exact positions of each side, not the rounded ones.
PLANE_TOLERANCE = 1e-6
# A ring's centroid is the mean of its members (computed in both compilers), so it agrees to rounding only.
CENTER_TOLERANCE = 1e-6
# The geometric fields: their numbers compare within GEOMETRIC_TOLERANCE per component (R18.7). Other numbers are exact.
GEOMETRIC_FIELDS = frozenset({"position", "fractional", "vectors", "origin", "radius", "vector"})
GEOMETRIC_TOLERANCE = 1e-9
# The ref a computed point (a cluster centroid, which no atom is) has in the document: none.
COMPUTED_KEY_REF = ""


@dataclass(frozen=True)
class Case:
    id: str
    config: Path
    structure: Path
    # Fixtures: the stored scene.golden.json, compared directly as well.
    golden: Path | None = None
    # The source_comment the golden file holds, when this structure's file name differs (wrap's POSCAR.alt).
    golden_comment: str | None = None
    # The `scheme` table the case's config is given (both sides compile with it), or None to leave the config as it is.
    scheme: tuple[tuple[str, str], ...] | None = None


def _fixture_cases() -> list[Case]:
    """Every fixture with a stored scene.golden.json. Each POSCAR* file in it is a case: POSCAR.alt (wrap) compiles to
    the same golden, whose source_comment names POSCAR."""
    cases = []
    for golden in sorted(FIXTURES.glob("*/scene.golden.json")):
        folder = golden.parent
        config = folder / "config.json"
        for structure in sorted(folder.glob("POSCAR*")):
            if structure.name == "POSCAR":
                cases.append(Case(folder.name, config, structure, golden))
            else:
                suffix = structure.suffix.removeprefix(".")
                cases.append(Case(f"{folder.name}-{suffix}", config, structure, golden, "POSCAR"))
    return cases


def _example_cases() -> list[Case]:
    cases = []
    for directory in sorted(p for p in EXAMPLES.iterdir() if (p / "config.json").exists()):
        config = directory / "config.json"
        structure = directory / json.loads(config.read_text(encoding="utf-8"))["structure"]
        cases.append(Case(f"example-{directory.name}", config, structure))
    return cases


# LAMMPS files read through the config's `types` map: a dump under its own config (no golden), and the MgO data file
# under a map that renames its types (the map wins over the Masses comments, which say Mg).
LAMMPS_CASES = [
    Case("lammps-types-dump", FIXTURES / "lammps-types" / "config.json", FIXTURES / "lammps-types" / "types.dump"),
    Case(
        "lammps-types-data",
        FIXTURES / "lammps-types" / "config-data.json",
        FIXTURES / "structures" / "lammps-masses" / "mgo-masses.data",
    ),
]
# The color schemes, over every fixture and example in both compiles: the atoms' scheme, and the bonds' gray.
SCHEME_VARIANTS = {
    "jmol-gray": {"atoms": "jmol", "bonds": "gray"},
    "jmol-white": {"atoms": "jmol", "bonds": "white"},
    "vesta": {"atoms": "vesta"},
}


def _with_schemes(cases: list[Case]) -> list[Case]:
    return [
        dataclasses.replace(case, id=f"{case.id}-{name}", golden=None, scheme=tuple(scheme.items()))
        for case in cases
        for name, scheme in SCHEME_VARIANTS.items()
    ]


ALL_CASES = _fixture_cases() + LAMMPS_CASES + _example_cases()
ALL_CASES += _with_schemes(
    [c for c in _fixture_cases() + _example_cases() if c.config.parent.name not in LARGE_EXAMPLES]
)
SMALL_CASES = [c for c in ALL_CASES if c.id.removeprefix("example-") not in LARGE_EXAMPLES]
LARGE_CASES = [c for c in ALL_CASES if c.id.removeprefix("example-") in LARGE_EXAMPLES]


# ---------------------------------------------------------------------------
# The two sides
# ---------------------------------------------------------------------------


def ts_job(case: Case) -> dict[str, Any]:
    """The compile's job for a case. A PDB is read by chemfiles, as the page reads it; every other structure by the
    fastatoms reader. The files the config names are sent with it, as written."""
    from gemmy.config import referenced_files

    raw = json.loads(case.config.read_text(encoding="utf-8"))
    config_text = case.config.read_text(encoding="utf-8")
    if case.scheme is not None:
        config_text = json.dumps({**raw, "scheme": dict(case.scheme)})
    sidecars = {
        name: (case.config.parent / name).read_text(encoding="utf-8") for name in referenced_files(raw, structure=False)
    }
    if case.structure.suffix == ".pdb":
        raw_bytes = base64.b64encode(case.structure.read_bytes()).decode("ascii")
        return {
            "fn": "compileChemFixture",
            "args": [NODE_CHEMFILES, case.structure.name, raw_bytes, case.config.name, config_text, sidecars],
        }
    text = case.structure.read_text(encoding="utf-8")
    return {"fn": "compileFixture", "args": [case.structure.name, text, case.config.name, config_text, sidecars]}


def unwrap(ids: list[str], results: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    for case_id, result in zip(ids, results, strict=True):
        assert "ok" in result, f"{case_id}: TypeScript compile failed: {result.get('type')}: {result.get('error')}"
        out[case_id] = result["ok"]
    return out


@functools.cache
def _ts_small(cases: tuple[Case, ...]) -> dict[str, dict[str, Any]]:
    """Every case compiled in one node process: {case id: {"scene": ..., "warnings": [...]}}."""
    return unwrap([c.id for c in cases], engine.run([ts_job(case) for case in cases]))


def ts_document(case: Case) -> dict[str, Any]:
    """The TypeScript document of a case, with its warnings: {"scene": ..., "warnings": [...]}."""
    cases = tuple(SMALL_CASES) if case in SMALL_CASES else (case,)
    return _ts_small(cases)[case.id]


def python_document(
    config_path: Path, structure: Path, scheme: tuple[tuple[str, str], ...] | None = None
) -> tuple[dict[str, Any], list[str]]:
    """The document of a config and a structure file from Python, after a JSON round trip, and the warnings the
    stages raised. A `scheme` table (as a case gives it) replaces the config's."""
    from gemmy.compile.assemble_frame import compile_structure
    from gemmy.compile.pipeline import load_labels, load_vectors
    from gemmy.config import SchemeConfig, load_scene_config
    from gemmy.readers import load_structure

    config = load_scene_config(config_path)
    if scheme is not None:
        config = config.model_copy(update={"scheme": SchemeConfig(**dict(scheme))})
    atoms = load_structure(structure, config.types)
    base = config_path.parent
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        document = compile_structure(atoms, config, load_labels(config, atoms, base), load_vectors(config, base))
    messages = [str(w.message) for w in caught if issubclass(w.category, UserWarning)]
    return json.loads(json.dumps(document)), messages


def compile_json(config_path: Path, structure: Path | None = None) -> dict[str, Any]:
    """The validated JSON of a config (and its structure, else the config's own) through the file compile."""
    from gemmy.compile.pipeline import compile_scene_from_files
    from gemmy.model.scene_file import scene_to_dict

    return scene_to_dict(compile_scene_from_files(config_path, structure))


def compile_job(name: str, text: str, config_name: str, config_text: str, sidecars: dict[str, str]) -> dict[str, Any]:
    """The TypeScript compile of a structure text and a config text (both as the page reads them)."""
    return {"fn": "compileFixture", "args": [name, text, config_name, config_text, sidecars]}


def ts_compile(jobs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Runs compile jobs in one node process: one {"ok": {"scene", "warnings"}} or {"error"} per job."""
    return engine.run(jobs)


# ---------------------------------------------------------------------------
# Comparison
# ---------------------------------------------------------------------------


def _sub(a: list[float], b: list[float]) -> list[float]:
    return [a[k] - b[k] for k in range(3)]


def _cross(a: list[float], b: list[float]) -> list[float]:
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]


def _dot(a: list[float], b: list[float]) -> float:
    return sum(a[k] * b[k] for k in range(3))


def adapted(doc: dict[str, Any]) -> dict[str, Any]:
    """The document in the shape the geometry checks read: a point's id and position, a computed point (no ref) with
    the computed element, the atoms, and each topology's point ids and faces."""
    from gemmy.compile.pipeline import COMPUTED_ELEMENT

    return {
        "points": [
            {
                "id": point["key"],
                "position": point["position"],
                "element": COMPUTED_ELEMENT if point["ref"] == COMPUTED_KEY_REF else point["element"],
                "ref": point["ref"] or None,
            }
            for point in doc["points"]
        ],
        "topologies": [
            {"id": topo["key"], "point_ids": topo["points"], "faces": topo["faces"]} for topo in doc["topologies"]
        ],
        "primitives": {"atoms": [{"point_id": atom["point"]} for atom in doc["atoms"]]},
    }


def _positions(scene: dict[str, Any]) -> dict[str, list[float]]:
    return {point["id"]: point["position"] for point in scene["points"]}


def _is_flat(topo: dict[str, Any]) -> bool:
    """A flat polygon: every face's reverse is also a face of the same topology (its fan, drawn from both sides)."""
    faces = {tuple(face) for face in topo["faces"]}
    return bool(faces) and all((f[0], f[2], f[1]) in faces for f in faces)


def _computed_point_ids(scene: dict[str, Any]) -> set[str]:
    """The computed centers: points with no reference that no atom primitive draws (a cluster's centroid)."""
    from gemmy.compile.pipeline import COMPUTED_ELEMENT

    atom_points = {atom["point_id"] for atom in scene["primitives"]["atoms"]}
    computed = {point["id"] for point in scene["points"] if point["ref"] is None and point["id"] not in atom_points}
    elements = {point["id"]: point["element"] for point in scene["points"]}
    assert all(elements[pid] == COMPUTED_ELEMENT for pid in computed), (
        "a computed center must have the computed element"
    )
    return computed


def _is_fan(topo: dict[str, Any], computed: set[str]) -> bool:
    """A cluster ring: a fan around a computed centroid, which is the topology's last point. The fan is drawn from both
    sides like a flat polygon, but its members need not lie in one plane (a chair ring is not flat)."""
    return topo["point_ids"][-1] in computed


def _assert_orientation(scene: dict[str, Any], case_id: str) -> None:
    """Solids: every triangle's normal points away from the centroid of its topology's points (a convex hull's
    interior). Flat polygons: each triangle is matched by its reverse, and all the points lie in one plane. Ring fans:
    see _assert_fan. A topology that has reverses but is not flat fails the planarity check, so it cannot pass as a
    polygon."""
    points = _positions(scene)
    computed = _computed_point_ids(scene)
    for topo in scene["topologies"]:
        ids = topo["point_ids"]
        if _is_fan(topo, computed):
            _assert_fan(points, computed, topo, case_id)
            continue
        if _is_flat(topo):
            _assert_flat(points, topo, case_id)
            continue
        centroid = [sum(points[pid][k] for pid in ids) / len(ids) for k in range(3)]
        for face in topo["faces"]:
            a, b, c = (points[ids[k]] for k in face)
            normal = _cross(_sub(b, a), _sub(c, a))
            center = [(a[k] + b[k] + c[k]) / 3 for k in range(3)]
            assert _dot(normal, _sub(center, centroid)) > 0, (
                f"{case_id}: topologies[{topo['id']}].faces {face} points inward"
            )


def _assert_fan(points: dict[str, list[float]], computed: set[str], topo: dict[str, Any], case_id: str) -> None:
    """A ring fan: the computed centroid is the mean of the ring's members, the members are atoms, and each triangle has
    its reverse (n triangles from the centroid, twice). No plane check: the ring need not be flat."""
    ids = topo["point_ids"]
    members, center = ids[:-1], ids[-1]
    assert not any(pid in computed for pid in members), f"{case_id}: topologies[{topo['id']}] has a computed member"
    mean = [sum(points[pid][k] for pid in members) / len(members) for k in range(3)]
    assert all(abs(points[center][k] - mean[k]) <= CENTER_TOLERANCE for k in range(3)), (
        f"{case_id}: topologies[{topo['id']}] centroid is not the mean of its members"
    )
    faces = {tuple(face) for face in topo["faces"]}
    assert len(topo["faces"]) == 2 * len(members), f"{case_id}: topologies[{topo['id']}] is not a two-sided fan"
    assert all((f[0], f[2], f[1]) in faces for f in faces), f"{case_id}: topologies[{topo['id']}] is one-sided"


def _assert_flat(points: dict[str, list[float]], topo: dict[str, Any], case_id: str) -> None:
    ids = topo["point_ids"]
    a, b, c = (points[ids[k]] for k in topo["faces"][0])
    normal = _cross(_sub(b, a), _sub(c, a))
    length = _dot(normal, normal) ** 0.5
    assert length > 0, f"{case_id}: topologies[{topo['id']}] starts with a degenerate face"
    unit = [x / length for x in normal]
    size = max(_dot(_sub(points[pid], a), _sub(points[pid], a)) ** 0.5 for pid in ids)
    for pid in ids:
        off_plane = abs(_dot(_sub(points[pid], a), unit))
        assert off_plane <= PLANE_TOLERANCE * size, f"{case_id}: topologies[{topo['id']}] point {pid} is off the plane"


def _facets(scene: dict[str, Any], topo: dict[str, Any]) -> list[list[str]]:
    """The topology's facets: its triangles grouped by plane (exact positions, the same plane up to a sign), each
    facet as the sorted point ids of its corners. The result is sorted, so it is comparable across the two sides."""
    points = _positions(scene)
    ids = topo["point_ids"]
    planes: list[tuple[list[float], float, set[str]]] = []
    for face in topo["faces"]:
        corners = [ids[k] for k in face]
        a, b, c = (points[pid] for pid in corners)
        normal = _cross(_sub(b, a), _sub(c, a))
        length = _dot(normal, normal) ** 0.5
        assert length > 0, f"{topo['id']}: face {face} is degenerate"
        unit = [x / length for x in normal]
        offset = _dot(unit, a)
        for known, known_offset, members in planes:
            same = all(abs(unit[k] - known[k]) <= PLANE_TOLERANCE for k in range(3))
            flipped = all(abs(unit[k] + known[k]) <= PLANE_TOLERANCE for k in range(3))
            if (same and abs(offset - known_offset) <= PLANE_TOLERANCE) or (
                flipped and abs(offset + known_offset) <= PLANE_TOLERANCE
            ):
                members.update(corners)
                break
        else:
            planes.append((unit, offset, set(corners)))
    return sorted(sorted(members) for _, _, members in planes)


def _facet_form(scene: dict[str, Any]) -> dict[str, Any]:
    """The scene with each hull topology's faces replaced by its facets (computed on the scene's own exact positions).
    A ring's fan keeps its faces as they are: it is compared exactly."""
    computed = _computed_point_ids(scene)
    out = copy.deepcopy(scene)
    for topo in out["topologies"]:
        if _is_fan(topo, computed):
            continue
        topo["facets"] = _facets(scene, topo)
        del topo["faces"]
    return out


def scene_by_key(scene: dict[str, Any]) -> dict[str, Any]:
    """Order the scene's keyed collections for comparison (R52.1). Keep order within records."""
    collections = ("points", "topologies", "atoms", "bonds", "polyhedra", "clusters", "arrows")
    return {**scene, **{name: sorted(scene[name], key=itemgetter("key")) for name in collections}}


def form(doc: dict[str, Any], case_id: str) -> dict[str, Any]:
    """The document as the parity check compares it. Its winding is checked first. Each hull's faces are replaced by its
    facets, computed on the document's own positions; a ring keeps its faces, which compare exactly."""
    shaped = adapted(doc)
    _assert_orientation(shaped, case_id)
    facets = {topo["id"]: topo for topo in _facet_form(shaped)["topologies"]}
    out = copy.deepcopy(doc)
    for topo in out["topologies"]:
        if topo["kind"] == "hull":
            del topo["faces"]
            topo["facets"] = facets[topo["key"]]["facets"]
    return scene_by_key(out)


def _is_number(value: Any) -> bool:
    return isinstance(value, int | float) and not isinstance(value, bool)


def difference(ts: Any, py: Any, path: str, leaf: str | None = None) -> str | None:
    """The path of the first place two documents differ (ts is the TypeScript side), or None. A geometric field's
    numbers compare within GEOMETRIC_TOLERANCE; any other value exactly."""
    if isinstance(ts, dict) and isinstance(py, dict):
        if ts.keys() != py.keys():
            only_ts = sorted(set(ts) - set(py))
            only_py = sorted(set(py) - set(ts))
            return f"{path}: keys differ (only in ts {only_ts}, only in python {only_py})"
        for key in ts:
            found = difference(ts[key], py[key], f"{path}.{key}", key)
            if found is not None:
                return found
        return None
    if isinstance(ts, list) and isinstance(py, list):
        if len(ts) != len(py):
            return f"{path}: length {len(ts)} (ts) != {len(py)} (python)"
        for index, (x, y) in enumerate(zip(ts, py, strict=True)):
            found = difference(x, y, f"{path}[{index}]", leaf)
            if found is not None:
                return found
        return None
    if leaf in GEOMETRIC_FIELDS and _is_number(ts) and _is_number(py):
        if abs(ts - py) > GEOMETRIC_TOLERANCE:
            return f"{path}: ts={ts!r} python={py!r} (more than {GEOMETRIC_TOLERANCE} apart)"
        return None
    if isinstance(ts, bool) != isinstance(py, bool) or ts != py:
        return f"{path}: ts={ts!r} python={py!r}"
    return None


def documents_difference(ts: dict[str, Any], python: dict[str, Any], case_id: str) -> str | None:
    """The first difference between a TypeScript and a Python document, after both are put in the parity form."""
    return difference(form(ts, case_id), form(python, case_id), "document")


def check_parity(case: Case) -> None:
    """The TypeScript and Python documents of a case are equal, with the same warnings, and both are valid."""
    from gemmy.model.scene import validate_scene

    result = ts_document(case)
    python, python_warnings = python_document(case.config, case.structure, case.scheme)
    assert result["warnings"] == python_warnings, (
        f"{case.id}: warnings differ: typescript {result['warnings']} python {python_warnings}"
    )
    ts = result["scene"]
    assert validate_scene(copy.deepcopy(ts)) == [], f"{case.id}: the TypeScript document is not valid"
    assert validate_scene(copy.deepcopy(python)) == [], f"{case.id}: the Python document is not valid"
    found = documents_difference(ts, python, case.id)
    assert found is None, f"{case.id}: first difference from Python at {found}"


def skip_without_node() -> pytest.MarkDecorator:
    """Skips a test that needs node and the built TypeScript bundles (ts_bundle.available)."""
    from ts_bundle import available

    return pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")
