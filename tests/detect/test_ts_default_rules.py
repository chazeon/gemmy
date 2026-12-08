"""Default bond rules (web/src/build/detect/default-rules.ts): the rules the page derives for a structure opened without
a
config. They are checked in node (tests/ts_bundle.py), and an exported config is read back by Python: it validates, and
compiled by Python it gives the scene the page compiles from the same rules.
"""

from __future__ import annotations

import functools
import importlib.util
import json
from pathlib import Path
from typing import Any

import pytest

from cluster_structures import MOLECULE_NAME, molecule_extxyz, poscar
from ts_bundle import available, ts_entry

bundle = ts_entry("config")
engine = ts_entry("engine")

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "tests" / "fixtures"
EXAMPLES = ROOT / "examples"
# The config of nothing: every key takes its default (src/gemmy/defaults.json).
DEFAULTS_TEXT = "{}"
DEPS_AVAILABLE = all(importlib.util.find_spec(m) is not None for m in ("ase", "numpy", "scipy", "pydantic"))
TOLERANCE = 1e-9
BOND_MIN = 0.4  # default-rules.ts BOND_MIN_DISTANCE
ELEMENT_STYLES = ROOT / "src" / "gemmy" / "element_radii.json"
SCHEMES = ROOT / "src" / "gemmy" / "schemes"

pytestmark = [
    pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)"),
    pytest.mark.skipif(not DEPS_AVAILABLE, reason="ASE, NumPy, SciPy and pydantic are required for these tests"),
]

# Synthetic structures on purpose. The dummy case: Mg, an O 1.0 A away (so Mg-O has a rule) and an X 1.0 A from Mg. X
# would bond to Mg if it had a radius; the dummy has none, so no rule names X.
DUMMY_POSCAR = """Mg, O and a dummy X
1.0
2.0 0.0 0.0
0.0 2.0 0.0
0.0 0.0 2.0
Mg O X
1 1 1
Direct
0.0 0.0 0.0
0.5 0.0 0.0
0.0 0.5 0.0
"""

# Pure fcc copper: its nearest neighbors (2.55 A) lie inside the Cu-Cu window, but two metals get no rule.
COPPER_POSCAR = """Cu, fcc conventional cell
1.0
3.61 0.0 0.0
0.0 3.61 0.0
0.0 0.0 3.61
Cu
4
Direct
0.0 0.0 0.0
0.0 0.5 0.5
0.5 0.0 0.5
0.5 0.5 0.0
"""


def _pairs(rules: list[dict[str, Any]]) -> set[frozenset[str]]:
    return {frozenset((rule["a"], rule["b"])) for rule in rules}


def _renamed(rule: dict[str, Any]) -> dict[str, Any]:
    """A rule as configToData writes it: its distances under min and max, no default `match` and no unset key."""
    names = {"min_distance": "min", "max_distance": "max"}
    return {
        names.get(key, key): value
        for key, value in rule.items()
        if (key, value) != ("match", "labels") and value is not None
    }


def _job(name: str, text: str) -> dict[str, Any]:
    return {"fn": "defaultRulesFixture", "args": [name, text, DEFAULTS_TEXT]}


def _unwrap(result: dict[str, Any]) -> dict[str, Any]:
    assert "ok" in result, f"TypeScript failed: {result.get('type')}: {result.get('error')}"
    return result["ok"]


@functools.cache
def _derived(path: str) -> dict[str, Any]:
    """The defaultRulesFixture of a structure file (cached: each file is read once per test process)."""
    file = Path(path)
    return _unwrap(bundle.run([_job(file.name, file.read_text(encoding="utf-8"))])[0])


# ---- the rules the page derives ------------------------------------------------------------------------------------


def test_rock_salt_mgo_gets_only_mg_o_with_the_nearest_neighbor_in_its_window() -> None:
    rules = _derived(str(FIXTURES / "rocksalt" / "POSCAR"))["rules"]
    assert _pairs(rules) == {frozenset({"Mg", "O"})}  # no Mg-Mg (two metals), no O-O
    [mg_o] = rules
    assert mg_o["min_distance"] <= 2.1 <= mg_o["max_distance"]  # the Mg-O distance: half the 4.2 A cell edge


def test_rules_are_ordered_by_atomic_number_of_the_element_pair() -> None:
    rules = _derived(str(EXAMPLES / "uio-66" / "POSCAR"))["rules"]
    # C (6), O (8), Zr (40): each pair has its lower atomic number first.
    assert [(rule["a"], rule["b"]) for rule in rules] == [("C", "C"), ("C", "O"), ("O", "Zr")]


def test_uio_66_gets_no_zr_zr_rule() -> None:
    # Zr-Zr contacts (up to 4.0 A) lie inside the window, but Zr is a metal.
    rules = _derived(str(EXAMPLES / "uio-66" / "POSCAR"))["rules"]
    assert frozenset({"Zr"}) not in _pairs(rules)


def test_pure_fcc_copper_gets_no_default_bonds() -> None:
    result = _unwrap(bundle.run([_job("POSCAR", COPPER_POSCAR)])[0])
    assert result["rules"] == []


def test_dry_ice_gets_c_o_and_no_c_c() -> None:
    rules = _derived(str(EXAMPLES / "dry-ice" / "POSCAR"))["rules"]
    assert _pairs(rules) == {frozenset({"C", "O"})}


def test_stishovite_gets_si_o() -> None:
    rules = _derived(str(EXAMPLES / "stishovite" / "POSCAR"))["rules"]
    assert _pairs(rules) == {frozenset({"Si", "O"})}


def test_a_dummy_x_atom_gets_no_rule() -> None:
    result = _unwrap(bundle.run([_job("POSCAR", DUMMY_POSCAR)])[0])
    assert "X" in result["elements"]
    assert _pairs(result["rules"]) == {frozenset({"Mg", "O"})}


MIXED_RINGS = FIXTURES / "mixed-labels" / "rings" / "POSCAR"
MIXED_SILICA = FIXTURES / "mixed-labels" / "silica" / "POSCAR"


def test_an_element_with_two_labels_gets_one_element_rule() -> None:
    # C and C_dna are both carbon: one window (C-C), and one element rule (match "elements") serves every label pair.
    rules = _derived(str(MIXED_RINGS))["rules"]
    assert [(rule["a"], rule["b"], rule["match"]) for rule in rules] == [("C", "C", "elements")]
    # The C-C window: two covalent radii of 0.76 A, plus the 15% tolerance, from the bond minimum.
    for rule in rules:
        assert rule["min_distance"] == pytest.approx(BOND_MIN)
        assert rule["max_distance"] == pytest.approx(2 * 0.76 * 1.15, abs=1e-6)


def test_a_second_si_label_shares_the_si_o_element_rule() -> None:
    # Si and Si_b are silicon, each bonded to O: one O-Si element rule serves both, and O-O gets none.
    rules = _derived(str(MIXED_SILICA))["rules"]
    assert [(rule["a"], rule["b"], rule["match"]) for rule in rules] == [("O", "Si", "elements")]


def test_water_with_pdb_names_gets_one_h_o_element_rule(tmp_path: Path) -> None:
    # OW, HW1 and HW2: hydrogen has two labels, so the O-H bonds are one rule by element, not two by label.
    water = tmp_path / "POSCAR"
    water.write_text(
        "water\n1.0\n10 0 0\n0 10 0\n0 0 10\nOW HW1 HW2\n1 1 1\nCartesian\n5 5 5\n5.96 5 5\n5 5.96 5\n",
        encoding="utf-8",
    )
    rules = _derived(str(water))["rules"]
    assert [(rule["a"], rule["b"], rule["match"]) for rule in rules] == [("H", "O", "elements")]


def test_an_element_with_one_label_keeps_label_rules() -> None:
    rules = _derived(str(EXAMPLES / "stishovite" / "POSCAR"))["rules"]
    assert {rule["match"] for rule in rules} == {"labels"}


def test_every_default_rule_completes_nothing() -> None:
    # complete "ends" would pull in the atom across a box face, a dangling atom outside the box.
    for path in [FIXTURES / "rocksalt" / "POSCAR", EXAMPLES / "stishovite" / "POSCAR"]:
        assert {rule["complete"] for rule in _derived(str(path))["rules"]} == {"none"}


def test_a_structure_opened_alone_pulls_in_no_atoms_beyond_its_box(tmp_path: Path) -> None:
    # Stishovite's bonds reach across the cell faces. With complete "none" every point lies in the cell (its faces
    # included), so no O is pulled in from outside it.
    from compile_parity import compile_json

    (result,) = bundle.run(
        [
            {
                "fn": "defaultConfigFixture",
                "args": ["POSCAR", (EXAMPLES / "stishovite" / "POSCAR").read_text(encoding="utf-8")],
            }
        ]
    )
    data = _unwrap(result)["data"]
    # The bonds are the rules under test. Polyhedra are left out: they draw ligand images outside the box on purpose.
    data["polyhedra"] = []
    config_path = tmp_path / "config.json"
    config_path.write_text(json.dumps(data), encoding="utf-8")
    python_scene = compile_json(config_path, EXAMPLES / "stishovite" / "POSCAR")
    for point in python_scene["points"]:
        assert all(-TOLERANCE <= f <= 1 + TOLERANCE for f in point["fractional"]), point


# ---- the rules validate, and export --------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "path",
    [FIXTURES / "rocksalt" / "POSCAR", EXAMPLES / "dry-ice" / "POSCAR", EXAMPLES / "stishovite" / "POSCAR"],
    ids=["rocksalt", "dry-ice", "stishovite"],
)
def test_the_rules_export_as_the_rules_they_are(path: Path) -> None:
    derived = _derived(str(path))
    assert derived["exportedRules"] == [_renamed(rule) for rule in derived["rules"]]


@pytest.mark.parametrize(
    "path",
    [FIXTURES / "rocksalt" / "POSCAR", EXAMPLES / "dry-ice" / "POSCAR", EXAMPLES / "stishovite" / "POSCAR"],
    ids=["rocksalt", "dry-ice", "stishovite"],
)
def test_python_accepts_the_exported_config(path: Path, tmp_path: Path) -> None:
    from gemmy.config import load_scene_config

    derived = _derived(str(path))
    config_path = tmp_path / "config.json"
    config_path.write_text(derived["json"], encoding="utf-8")
    bonds = [rule.model_dump(mode="json") for rule in load_scene_config(config_path).bonds]
    assert bonds == derived["rules"]


# ---- the exported config compiles to the page's scene --------------------------------------------------------------


def _first_difference(a: Any, b: Any, path: str = "scene") -> str | None:
    """The path of the first place two JSON-like values differ (a is the TypeScript side), or None if equal. Python's
    tuples are lists here, as JSON writes them."""
    if isinstance(a, dict) and isinstance(b, dict):
        if a.keys() != b.keys():
            return (
                f"{path}: keys differ (only in ts {sorted(set(a) - set(b))}, only in python {sorted(set(b) - set(a))})"
            )
        for key in a:
            found = _first_difference(a[key], b[key], f"{path}.{key}")
            if found is not None:
                return found
        return None
    if isinstance(a, list) and isinstance(b, (list, tuple)):
        if len(a) != len(b):
            return f"{path}: length {len(a)} (ts) != {len(b)} (python)"
        for index, (x, y) in enumerate(zip(a, b, strict=True)):
            found = _first_difference(x, y, f"{path}[{index}]")
            if found is not None:
                return found
        return None
    if isinstance(a, bool) != isinstance(b, bool) or a != b:
        return f"{path}: ts={a!r} python={b!r}"
    return None


@pytest.mark.parametrize(
    "path",
    [FIXTURES / "rocksalt" / "POSCAR", EXAMPLES / "dry-ice" / "POSCAR"],
    ids=["rocksalt", "dry-ice"],
)
def test_the_exported_config_gives_the_same_scene_in_python_and_typescript(path: Path, tmp_path: Path) -> None:
    from compile_parity import compile_json, scene_by_key

    derived = _derived(str(path))
    config_path = tmp_path / "config.json"
    config_path.write_text(derived["json"], encoding="utf-8")
    compiled = _unwrap(
        engine.run(
            [
                {
                    "fn": "compileFixture",
                    "args": [path.name, path.read_text(encoding="utf-8"), "config.json", derived["json"], {}],
                }
            ]
        )[0]
    )
    python_scene = compile_json(config_path, path)
    difference = _first_difference(scene_by_key(compiled["scene"]), scene_by_key(python_scene))
    assert difference is None, f"{path.name}: first difference from Python at {difference}"


# ---- the cell a structure opened alone gets (defaultConfig) --------------------------------------------------------


def _default_cell(path: Path) -> dict[str, Any]:
    return _default_config_of(path)


def test_a_poscar_alone_is_periodic_on_all_three_axes_and_shows_the_unit_cell() -> None:
    cell = _default_cell(FIXTURES / "rocksalt" / "POSCAR")
    assert cell["periodic"] == [True, True, True]
    assert "box" not in cell  # the window is the unit cell


# A C2 pair in a 5 A box: C has its VESTA color, and a C-C pair is a bond.
CARBON_POSCAR = """C2 in a box
1.0
5.0 0.0 0.0
0.0 5.0 0.0
0.0 0.0 5.0
C
2
Cartesian
0.0 0.0 0.0
1.3 0.0 0.0
"""


def _default_config(name: str, text: str) -> dict[str, Any]:
    """The config a structure opened alone gets (defaultConfig), as the page's fixture reports it."""
    (result,) = bundle.run([{"fn": "defaultConfigFixture", "args": [name, text]}])
    return _unwrap(result)


def _default_config_of(path: Path) -> dict[str, Any]:
    return _default_config(path.name, path.read_text(encoding="utf-8"))


def _table_entry(symbol: str, scheme: str = "vesta") -> dict[str, Any]:
    """The color and radius a scheme gives an element, from the files the page and the compile share."""
    hex_color = json.loads((SCHEMES / f"{scheme}.json").read_text(encoding="utf-8"))["colors"][symbol]
    radius = json.loads(ELEMENT_STYLES.read_text(encoding="utf-8"))["radii"][symbol]
    return {"color": [int(hex_color[i : i + 2], 16) / 255 for i in (1, 3, 5)] + [1.0], "radius": radius}


def test_carbon_alone_gets_no_color_and_no_polyhedra() -> None:
    config = _default_config("POSCAR", CARBON_POSCAR)
    assert config["elementStyles"] == {}  # the scheme gives C its color; opening writes none
    assert config["polyhedra"] == 0


def test_stishovite_alone_gets_si_o_bonds_and_one_si_o6_polyhedron_and_writes_no_color() -> None:
    config = _default_config_of(EXAMPLES / "stishovite" / "POSCAR")
    assert config["elementStyles"] == {}
    assert {frozenset(pair) for pair in config["bonds"]} == {frozenset({"Si", "O"})}
    assert config["polyhedra"] == 1
    assert all("color" not in rule for rule in config["data"]["polyhedra"] + config["data"]["bonds"])


def test_an_unknown_element_has_no_default_entry_and_takes_the_built_in_gray() -> None:
    config = _default_config_of(FIXTURES / "rocksalt" / "POSCAR")
    assert config["elementStyles"] == {} and "default" not in config["elements"]
    dummy = _default_config("POSCAR", DUMMY_POSCAR)
    assert dummy["elementStyles"] == {} and "default" not in dummy["elements"]  # the X atom is the built-in gray


def test_an_extxyz_with_no_pbc_is_not_periodic() -> None:
    # The apoferritin extxyz says pbc="F F F", so its cell is shown with every axis off.
    cell = _default_cell(EXAMPLES / "apoferritin" / "apoferritin.extxyz")
    assert cell["periodic"] == [False, False, False]
    assert "box" not in cell  # the window is the unit cell


# ---- detection options (tolerance, metal pairs) ---------------------------------------------------------------------


def _detected(path: Path, tolerance: float, metal_pairs: bool) -> list[dict[str, Any]]:
    job = {
        "fn": "detectedRulesFixture",
        "args": [path.name, path.read_text(encoding="utf-8"), DEFAULTS_TEXT, tolerance, metal_pairs],
    }
    return _unwrap(bundle.run([job])[0])


def test_the_default_options_give_the_default_rules() -> None:
    assert (
        _detected(FIXTURES / "rocksalt" / "POSCAR", 0.15, False)
        == _derived(str(FIXTURES / "rocksalt" / "POSCAR"))["rules"]
    )


def test_metal_metal_on_gives_mg_mg_in_rocksalt() -> None:
    # Off (the default), Mg-Mg has no rule; on, its window is the one Mg-Mg pair of two metals gets.
    assert frozenset({"Mg"}) not in _pairs(_detected(FIXTURES / "rocksalt" / "POSCAR", 0.15, False))
    assert frozenset({"Mg"}) in _pairs(_detected(FIXTURES / "rocksalt" / "POSCAR", 0.15, True))


# ---- default polyhedra (web/src/build/detect/default-shapes.ts) ------------------------------------------------------

# Rock salt NaCl: the conventional 8-atom cell, a = 5.64 A. Each Na has six Cl neighbors at 2.82 A. Na-Na (3.99 A) is
# two metals, so it has no window.
NACL_POSCAR = """NaCl, rock salt
1.0
5.64 0.0 0.0
0.0 5.64 0.0
0.0 0.0 5.64
Na Cl
4 4
Direct
0.0 0.0 0.0
0.0 0.5 0.5
0.5 0.0 0.5
0.5 0.5 0.0
0.5 0.0 0.0
0.0 0.5 0.0
0.0 0.0 0.5
0.5 0.5 0.5
"""

# A water molecule in a box: O is an anion and H is never a center, so no element centers a polyhedron.
WATER_POSCAR = """H2O in a box
1.0
10.0 0.0 0.0
0.0 10.0 0.0
0.0 0.0 10.0
O H
1 2
Cartesian
0.0 0.0 0.0
0.96 0.0 0.0
-0.24 0.93 0.0
"""


def _default_polyhedra(name: str, text: str) -> list[dict[str, Any]]:
    (result,) = bundle.run([{"fn": "defaultPolyhedraFixture", "args": [name, text]}])
    return _unwrap(result)


def _polyhedron_names(text: str, tmp_path: Path) -> tuple[list[str], int]:
    """The name of each polyhedron the page's default config compiles to, and how many points of the center element
    the scene holds (image centers included), read back by Python."""
    from compile_parity import compile_json

    config = _unwrap(bundle.run([{"fn": "defaultConfigFixture", "args": ["POSCAR", text]}])[0])["data"]
    config_path = tmp_path / "config.json"
    config_path.write_text(json.dumps(config), encoding="utf-8")
    poscar = tmp_path / "POSCAR"
    poscar.write_text(text, encoding="utf-8")
    scene = compile_json(config_path, poscar)
    names = [primitive["name"] for primitive in _shapes(scene)]
    center = next(rule["center"] for rule in config["polyhedra"])
    return names, sum(point["element"] == center for point in scene["points"])


def test_stishovite_gets_one_si_o_polyhedron() -> None:
    rules = _default_polyhedra("POSCAR", (EXAMPLES / "stishovite" / "POSCAR").read_text(encoding="utf-8"))
    assert [(rule["center"], rule["ligands"]) for rule in rules] == [("Si", ["O"])]


def test_stishovite_has_one_si_o6_polyhedron_per_si_point_image_centers_included(tmp_path: Path) -> None:
    text = (EXAMPLES / "stishovite" / "POSCAR").read_text(encoding="utf-8")
    names, centers = _polyhedron_names(text, tmp_path)
    assert names == ["SiO6"] * centers
    assert centers > 2  # the two Si of the cell, and the Si images on its faces and edges


def test_rock_salt_nacl_gets_one_na_cl_polyhedron_of_six(tmp_path: Path) -> None:
    rules = _default_polyhedra("POSCAR", NACL_POSCAR)
    assert [(rule["center"], rule["ligands"]) for rule in rules] == [("Na", ["Cl"])]
    names, centers = _polyhedron_names(NACL_POSCAR, tmp_path)
    assert names == ["NaCl6"] * centers
    assert centers > 4  # the four Na of the cell, and the Na images on its faces and edges


def test_a_molecule_with_no_anion_center_gets_no_polyhedra() -> None:
    assert _default_polyhedra("POSCAR", WATER_POSCAR) == []


def test_a_protein_carbon_with_few_anion_neighbors_gets_no_polyhedron() -> None:
    # The C2 pair has no O or F neighbor, so its carbons have a median of 0 anion neighbors: below MIN_COORDINATION.
    assert _default_polyhedra("POSCAR", CARBON_POSCAR) == []


# ---- a detected polyhedron hides the bonds it covers by its own key; an uncovered bond is drawn ------

# An SiO6 octahedron in a 10 A cube, and an H2 pair far from it: the Si-O bonds are the polyhedron's edges; the H-H
# bond is one no polyhedron covers.
SIO6_AND_H2_POSCAR = """SiO6 and H2
1.0
10.0 0.0 0.0
0.0 10.0 0.0
0.0 0.0 10.0
Si O H
1 6 2
Direct
0.0 0.0 0.0
0.18 0.0 0.0
-0.18 0.0 0.0
0.0 0.18 0.0
0.0 -0.18 0.0
0.0 0.0 0.18
0.0 0.0 -0.18
0.5 0.5 0.5
0.5 0.5 0.56
"""


def _scene_of(name: str, text: str, data: dict[str, Any]) -> dict[str, Any]:
    job = {"fn": "compileFixture", "args": [name, text, "config.json", json.dumps(data), {}]}
    return _unwrap(engine.run([job])[0])["scene"]


def _shapes(scene: dict[str, Any]) -> list[dict[str, Any]]:
    """Every polyhedron and cluster ring of a scene as one shape: its name, its center point key and its ligand
    point keys (a ring's last ligand is its centroid). A ring's name is its cluster rule's, in config order."""
    shapes = [
        {"name": poly["name"], "center": poly["center"], "ligands": poly["ligands"]} for poly in scene["polyhedra"]
    ]
    topologies = {topo["key"]: topo["points"] for topo in scene["topologies"]}
    for ring in scene["clusters"]:
        shapes.append(
            {
                "name": scene["rules"]["clusters"][ring["rule"]],
                "center": ring["centroid"],
                "ligands": topologies[ring["topology"]],
            }
        )
    return shapes


def _atoms(scene: dict[str, Any]) -> list[dict[str, Any]]:
    """Each drawn atom of a scene, with its label and element."""
    points = {point["key"]: point for point in scene["points"]}
    return [{"label": points[a["point"]]["label"], "element": points[a["point"]]["element"]} for a in scene["atoms"]]


def _drawn_bond_pairs(scene: dict[str, Any]) -> set[frozenset[str]]:
    elements = {point["key"]: point["element"] for point in scene["points"]}
    return {frozenset(elements[end] for end in bond["points"]) for bond in scene["bonds"]}


def test_a_detected_polyhedron_hides_its_bonds_and_center_by_its_key_and_writes_no_visible() -> None:
    data = _default_config("POSCAR", SIO6_AND_H2_POSCAR)["data"]
    assert [rule["hide_covered_bonds"] for rule in data["polyhedra"]] == [True]
    assert all(rule["visible"] is True for rule in data["bonds"])
    assert data.get("elements", {}).get("Si", {}).get("visible") is not False
    scene = _scene_of("POSCAR", SIO6_AND_H2_POSCAR, data)
    assert frozenset({"H"}) in _drawn_bond_pairs(scene)  # the H-H bond: no polyhedron joins H to anything
    assert frozenset({"Si", "O"}) not in _drawn_bond_pairs(scene)
    assert "Si" not in {atom["label"] for atom in _atoms(scene)}


def test_without_the_key_the_polyhedron_covers_nothing() -> None:
    data = _default_config("POSCAR", SIO6_AND_H2_POSCAR)["data"]
    data["polyhedra"][0]["hide_covered_bonds"] = False
    scene = _scene_of("POSCAR", SIO6_AND_H2_POSCAR, data)
    assert frozenset({"Si", "O"}) in _drawn_bond_pairs(scene)
    assert "Si" in {atom["label"] for atom in _atoms(scene)}


# ---- automatic polyhedra take their center's color (style-resolve.ts shapeColorOf) ----------------------------------


def _redetected(path: Path, colors: dict[str, list[float]]) -> dict[str, Any]:
    """The config of a structure opened alone, its element colors set to `colors`, with its automatic polyhedra
    Re-detected (redetectedPolyhedraFixture): the colors the compile draws them in before and after, the file form."""
    job = {"fn": "redetectedPolyhedraFixture", "args": [path.name, path.read_text(encoding="utf-8"), colors]}
    return _unwrap(bundle.run([job])[0])


def test_detected_polyhedra_set_no_color_so_they_follow_their_center() -> None:
    for text, center in (((EXAMPLES / "stishovite" / "POSCAR").read_text(encoding="utf-8"), "Si"), (NACL_POSCAR, "Na")):
        [rule] = _default_polyhedra("POSCAR", text)
        assert rule["center"] == center
        assert rule["color"] is None


def test_redetect_gives_the_same_color() -> None:
    result = _redetected(EXAMPLES / "stishovite" / "POSCAR", {})
    assert result["after"] == result["before"] and list(result["before"].values())[0] == pytest.approx(
        _table_entry("Si", "vesta")["color"]  # Auto: a crystal takes VESTA
    )


def test_a_polyhedron_follows_the_color_the_config_gives_its_center_before_and_after_redetect() -> None:
    override = [0.1, 0.9, 0.1, 1.0]
    result = _redetected(EXAMPLES / "stishovite" / "POSCAR", {"Si": override})
    assert list(result["before"].values()) == [override] == list(result["after"].values())
    # The exported config validates in Python, and its polyhedron rule carries no color.
    from gemmy.config import scene_config_from_dict

    config = scene_config_from_dict(result["data"])
    assert [rule.color for rule in config.polyhedra] == [None]


# ---- the center atoms a detected polyhedron hides (hide_covered_bonds, no element style written) ------------------


def test_stishovite_default_config_writes_no_style_for_si_and_hides_it_by_the_polyhedron() -> None:
    path = EXAMPLES / "stishovite" / "POSCAR"
    data = _default_config_of(path)["data"]
    assert "Si" not in data.get("elements", {}) and "Si" not in data.get("element_styles", {})
    scene = _scene_of(path.name, path.read_text(encoding="utf-8"), data)
    shown = {atom["label"] for atom in _atoms(scene)}
    assert "Si" not in shown and "O" in shown


# ---- automatic polyhedra build on image centers (default-shapes.ts, config-edit-polyhedra.ts) --------------------


def test_stishovite_automatic_polyhedron_builds_on_image_centers() -> None:
    [rule] = _default_polyhedra("POSCAR", (EXAMPLES / "stishovite" / "POSCAR").read_text(encoding="utf-8"))
    assert rule["image_centers"] is True


def test_uio_66_automatic_polyhedra_build_on_image_centers() -> None:
    rules = _default_polyhedra("POSCAR", (EXAMPLES / "uio-66" / "POSCAR").read_text(encoding="utf-8"))
    assert [rule["center"] for rule in rules] == ["Zr"]
    assert all(rule["image_centers"] is True for rule in rules)


def test_collinear_center_with_no_polyhedron_keeps_its_atoms_and_bonds_drawn() -> None:
    """Mg with four collinear O: detection counts four ligands and makes a polyhedron rule that hides what it covers,
    but the compile skips it (its ligands have no hull, polyhedra.ts), so nothing is drawn and nothing is hidden: the Mg
    atoms and the Mg-O bonds stay drawn."""
    text = poscar(
        20.0,
        [
            ("Mg", (10.0, 10.0, 10.0)),
            ("O", (12.0, 10.0, 10.0)),
            ("O", (12.2, 10.0, 10.0)),
            ("O", (8.0, 10.0, 10.0)),
            ("O", (7.8, 10.0, 10.0)),
        ],
    )
    data = _default_config("POSCAR", text)["data"]
    assert [rule["center"] for rule in data["polyhedra"]] == ["Mg"]
    scene = _scene_of("POSCAR", text, data)
    assert _shapes(scene) == []
    assert "Mg" in {atom["label"] for atom in _atoms(scene)}
    assert frozenset({"Mg", "O"}) in _drawn_bond_pairs(scene)


def test_redetect_keeps_image_centers_on() -> None:
    result = _redetected(EXAMPLES / "uio-66" / "POSCAR", {})
    assert result["data"]["polyhedra"]
    assert all(rule["image_centers"] is True for rule in result["data"]["polyhedra"])


def test_uio_66_in_a_window_of_2x2x2_gets_one_polyhedron_per_zr_point() -> None:
    # Every Zr point of the window is a center, its periodic images included, and each draws its polyhedron.
    data = _default_config_of(EXAMPLES / "uio-66" / "POSCAR")["data"]
    data["cells"]["box"] = {"a": [0, 2], "b": [0, 2], "c": [0, 2]}
    text = (EXAMPLES / "uio-66" / "POSCAR").read_text(encoding="utf-8")
    (result,) = engine.run([{"fn": "compileFixture", "args": ["POSCAR", text, "config.json", json.dumps(data), {}]}])
    scene = _unwrap(result)["scene"]
    zr_points = [point for point in scene["points"] if point["element"] == "Zr"]
    assert len(zr_points) > 54  # more than the 54 of the unit cell: the images are in the scene
    ring_names = {rule["name"] for rule in data["clusters"]}  # the ring polygons are not polyhedra of Zr
    zr_polyhedra = [p for p in _shapes(scene) if p["name"] not in ring_names]
    assert len(zr_polyhedra) == len(zr_points)


# ---- automatic rings (web/src/build/detect/default-rings.ts) -----------------------------------------

# A chair cyclohexane in a 10 A box: six carbons on a 1.45 A hexagon, alternately 0.25 A above and below its mean plane.
# Its bonds are 1.53 A (inside the C-C window), and its ring is not flat, so it gets no ring.


def _chair_poscar() -> str:
    import math

    radius, puckering = 1.446, 0.25
    lines = []
    for k in range(6):
        angle = math.radians(60 * k)
        height = puckering if k % 2 == 0 else -puckering
        lines.append(f"{radius * math.cos(angle):.6f} {radius * math.sin(angle):.6f} {height:.6f}")
    return (
        "cyclohexane chair in a box\n1.0\n10.0 0.0 0.0\n0.0 10.0 0.0\n0.0 0.0 10.0\nC\n6\nCartesian\n"
        + "\n".join(lines)
        + "\n"
    )


CHAIR_POSCAR = _chair_poscar()


def _default_rings(name: str, text: str) -> list[dict[str, Any]]:
    (result,) = bundle.run([{"fn": "defaultRingsFixture", "args": [name, text]}])
    return _unwrap(result)


def _ring_polygons(config: dict[str, Any], poscar: Path, tmp_path: Path) -> list[tuple[str, list[float]]]:
    """Each ring polygon the default config's scene draws: its name and the fractional centroid of its corners."""
    from compile_parity import compile_json

    config_path = tmp_path / "config.json"
    config_path.write_text(json.dumps(config), encoding="utf-8")
    scene = compile_json(config_path, poscar)
    ring_names = {rule["name"] for rule in config["clusters"]}
    points = {point["key"]: point for point in scene["points"]}
    polygons = []
    for primitive in _shapes(scene):
        if primitive["name"] not in ring_names:
            continue
        corners = [points[point_id]["fractional"] for point_id in primitive["ligands"]]
        centroid = [sum(corner[axis] for corner in corners) / len(corners) for axis in range(3)]
        polygons.append((primitive["name"], centroid))
    return polygons


def test_benzene_in_a_box_gets_one_c6_ring_rule_and_one_ring(tmp_path: Path) -> None:
    text = molecule_extxyz((FIXTURES / "benzene" / "POSCAR").read_text(encoding="utf-8"))
    rules = _default_rings(MOLECULE_NAME, text)
    assert [(rule["kind"], rule["atoms"], rule["name"]) for rule in rules] == [("ring", ["C"], "C 6-ring")]
    config = _default_config(MOLECULE_NAME, text)["data"]
    molecule = tmp_path / MOLECULE_NAME
    molecule.write_text(text, encoding="utf-8")
    assert [name for name, _ in _ring_polygons(config, molecule, tmp_path)] == ["C 6-ring"]


def test_naphthalene_gets_two_c6_rings(tmp_path: Path) -> None:
    text = molecule_extxyz((FIXTURES / "naphthalene" / "POSCAR").read_text(encoding="utf-8"))
    assert [rule["name"] for rule in _default_rings(MOLECULE_NAME, text)] == ["C 6-ring"]
    config = _default_config(MOLECULE_NAME, text)["data"]
    molecule = tmp_path / MOLECULE_NAME
    molecule.write_text(text, encoding="utf-8")
    assert [name for name, _ in _ring_polygons(config, molecule, tmp_path)] == ["C 6-ring", "C 6-ring"]


def test_a_puckered_cyclohexane_gets_no_ring() -> None:
    assert _default_rings("POSCAR", CHAIR_POSCAR) == []


def test_rings_of_two_labels_of_carbon_are_one_element_rule() -> None:
    # Two flat benzene-like rings, one of C and one of C_dna (a label of carbon): carbon has two labels, so one rule
    # names the element and draws both.
    text = MIXED_RINGS.read_text(encoding="utf-8")
    rules = _default_rings("POSCAR", text)
    assert [(rule["atoms"], rule["match"], rule["name"]) for rule in rules] == [(["C"], "elements", "C 6-ring")]


def test_stishovite_gets_no_ring() -> None:
    assert _default_rings("POSCAR", (EXAMPLES / "stishovite" / "POSCAR").read_text(encoding="utf-8")) == []


def test_uio_66_gets_its_24_bdc_benzene_rings(tmp_path: Path) -> None:
    # UiO-66's conventional cell has four formula units, six BDC linkers each: 24 C6 rings. Twelve of them lie on a cell
    # face, and the polygons on a face are drawn on both faces, as their atoms are: 36 polygons in all.
    text = (EXAMPLES / "uio-66" / "POSCAR").read_text(encoding="utf-8")
    assert [rule["name"] for rule in _default_rings("POSCAR", text)] == ["C 6-ring"]
    # A crystal gets no automatic rings (structureKindOf), so the rings are added by hand here, as the user would.
    config = _default_config("POSCAR", text)["data"]
    config["clusters"] = _default_rings("POSCAR", text)
    poscar = tmp_path / "POSCAR"
    poscar.write_text(text, encoding="utf-8")
    polygons = _ring_polygons(config, poscar, tmp_path)
    assert len(polygons) == 36
    distinct = {tuple(round(x % 1.0, 4) % 1.0 for x in centroid) for _, centroid in polygons}
    assert len(distinct) == 24


def _benzene_molecule() -> str:
    return molecule_extxyz((FIXTURES / "benzene" / "POSCAR").read_text(encoding="utf-8"))


def _automatic_rings(name: str, text: str, action: str) -> dict[str, Any]:
    job = {"fn": "automaticRingsFixture", "args": [name, text, action]}
    return _unwrap(bundle.run([job])[0])


def test_detect_shapes_twice_gives_the_same_rings() -> None:
    job = {"fn": "redetectShapesFixture", "args": [MOLECULE_NAME, _benzene_molecule()]}
    result = _unwrap(bundle.run([job])[0])
    assert [rule["name"] for rule in result["data"]["clusters"]] == ["C 6-ring"]
    assert result["again"] == result["data"]


def test_detect_shapes_keeps_a_molecule_cluster_and_replaces_the_rings() -> None:
    job = {"fn": "userClustersFixture", "args": [MOLECULE_NAME, _benzene_molecule()]}
    result = _unwrap(bundle.run([job])[0])
    assert result["before"] == ["C 6-ring", "molecule of mine", "ring of mine"]
    assert result["after"] == ["molecule of mine", "C 6-ring"]


def _apoferritin_ring_scene() -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """The rule names of apoferritin's default rings, and its TypeScript scene (ring polygons among its polyhedra)."""
    path = EXAMPLES / "apoferritin" / "apoferritin.extxyz"
    data = _default_config(path.name, path.read_text(encoding="utf-8"))["data"]
    job = {
        "fn": "compileFixture",
        "args": [path.name, path.read_text(encoding="utf-8"), "config.json", json.dumps(data), {}],
    }
    return data["clusters"], _unwrap(engine.run([job])[0])["scene"]


def test_apoferritin_draws_each_flat_ring_once_and_no_puckered_proline() -> None:
    # Its His and Trp five-rings (C3N2, C4N) are one "C,N 5-ring" rule, and its Phe, Tyr and Trp benzene rings one
    # "C 6-ring" rule. The flat rule leaves out the puckered prolines (C4N, 48 of its 216 five-rings); no ring is drawn
    # twice, and every polygon is flat.
    import numpy as np

    rules, scene = _apoferritin_ring_scene()
    assert [rule["name"] for rule in rules] == ["C,N 5-ring", "C 6-ring"]
    points = {point["key"]: point for point in scene["points"]}
    ring_names = {rule["name"] for rule in rules}
    polygons = [p for p in _shapes(scene) if p["name"] in ring_names]
    assert sum(p["name"] == "C,N 5-ring" for p in polygons) == 168
    assert sum(p["name"] == "C 6-ring" for p in polygons) == 360
    assert len({frozenset(p["ligands"]) for p in polygons}) == len(polygons)  # none drawn twice
    for polygon in polygons:
        corners = np.array([points[i]["position"] for i in polygon["ligands"]], dtype=float)
        area = np.zeros(3)
        for k in range(len(corners)):
            area += np.cross(corners[k], corners[(k + 1) % len(corners)])
        offsets = (corners - corners.mean(axis=0)) @ (area / np.linalg.norm(area))
        assert np.all(np.abs(offsets) <= 0.1 + 1e-9)  # flat within the shared tolerance


# A pyridine (C5N) and a benzene (C6) in one 20 A box. Both are flat six-rings of carbon and nitrogen, so one
# "C,N 6-ring" rule draws both, and the "C 6-ring" rule that benzene would get on its own is left out (no ring is drawn
# twice).


def _ring_pair_poscar() -> str:
    import math

    def hexagon(cx: float, symbols: list[str]) -> list[tuple[str, float, float]]:
        return [
            (symbol, cx + 1.39 * math.cos(math.radians(60 * k)), cx + 1.39 * math.sin(math.radians(60 * k)))
            for k, symbol in enumerate(symbols)
        ]

    atoms = hexagon(5, ["N", "C", "C", "C", "C", "C"]) + hexagon(14, ["C"] * 6)
    carbons = [a for a in atoms if a[0] == "C"]
    nitrogens = [a for a in atoms if a[0] == "N"]
    lines = [
        "pyridine and benzene",
        "1.0",
        "20.0 0.0 0.0",
        "0.0 20.0 0.0",
        "0.0 0.0 20.0",
        "C N",
        f"{len(carbons)} {len(nitrogens)}",
        "Cartesian",
    ]
    lines += [f"{x:.6f} {y:.6f} 10.0" for _, x, y in carbons + nitrogens]
    return "\n".join(lines) + "\n"


def test_a_pyridine_and_a_benzene_share_one_c_n_six_ring_rule_and_each_ring_is_drawn_once() -> None:
    text = molecule_extxyz(_ring_pair_poscar())
    assert [rule["name"] for rule in _default_rings(MOLECULE_NAME, text)] == ["C,N 6-ring"]
    data = _default_config(MOLECULE_NAME, text)["data"]
    job = {"fn": "compileFixture", "args": [MOLECULE_NAME, text, "config.json", json.dumps(data), {}]}
    scene = _unwrap(engine.run([job])[0])["scene"]
    polygons = [p for p in _shapes(scene) if p["name"] == "C,N 6-ring"]
    assert len(polygons) == 2
    assert len({frozenset(p["ligands"]) for p in polygons}) == 2


# A benzene (C6) and a flat C5Si hexagon (a silicon in a benzene's place) far apart. The C,Si window must reach Si-C
# bonds (2.15 A) but not the C-C diagonals of either ring (2.41 A): the C6 is drawn by the C,Si rule and so is the C5Si.
def _ring_si_poscar() -> str:
    import math

    def hexagon(cx: float, symbols: list[str]) -> list[tuple[str, float, float]]:
        return [
            (symbol, cx + 1.39 * math.cos(math.radians(60 * k)), 10.0 + 1.39 * math.sin(math.radians(60 * k)))
            for k, symbol in enumerate(symbols)
        ]

    atoms = hexagon(5, ["C"] * 6) + hexagon(14, ["Si", "C", "C", "C", "C", "C"])
    carbons = [a for a in atoms if a[0] == "C"]
    silicons = [a for a in atoms if a[0] == "Si"]
    lines = [
        "benzene and a silicon benzene",
        "1.0",
        "20.0 0.0 0.0",
        "0.0 20.0 0.0",
        "0.0 0.0 20.0",
        "C Si",
        f"{len(carbons)} {len(silicons)}",
        "Cartesian",
    ]
    lines += [f"{x:.6f} {y:.6f} 10.0" for _, x, y in carbons + silicons]
    return "\n".join(lines) + "\n"


def test_a_benzene_and_a_c5si_hexagon_far_apart_both_draw() -> None:
    """Both rings are drawn. The C,Si rule's window does not reach the C-C diagonals of either ring; a window over the
    whole element set (Si-Si, 2.55 A) would make the benzene's diagonals bonds and draw neither ring."""
    text = molecule_extxyz(_ring_si_poscar())
    assert [rule["name"] for rule in _default_rings(MOLECULE_NAME, text)] == ["C,Si 6-ring"]
    data = _default_config(MOLECULE_NAME, text)["data"]
    job = {"fn": "compileFixture", "args": [MOLECULE_NAME, text, "config.json", json.dumps(data), {}]}
    scene = _unwrap(engine.run([job])[0])["scene"]
    polygons = [p for p in _shapes(scene) if p["name"] == "C,Si 6-ring"]
    assert len(polygons) == 2
    assert len({frozenset(p["ligands"]) for p in polygons}) == 2


def _rocksalt_supercell_text(cells: tuple[int, int, int]) -> str:
    """Rock salt (a = 5.64 A, 8 atoms a conventional cell) repeated cells times: 4 Na and 4 Cl per cell."""
    nx, ny, nz = cells
    na_basis = [(0.0, 0.0, 0.0), (0.0, 0.5, 0.5), (0.5, 0.0, 0.5), (0.5, 0.5, 0.0)]
    cl_basis = [(0.5, 0.0, 0.0), (0.0, 0.5, 0.0), (0.0, 0.0, 0.5), (0.5, 0.5, 0.5)]

    def sites(basis: list[tuple[float, float, float]]) -> list[str]:
        return [
            f"{(i + bx) / nx!r} {(j + by) / ny!r} {(k + bz) / nz!r}"
            for i in range(nx)
            for j in range(ny)
            for k in range(nz)
            for bx, by, bz in basis
        ]

    a = 5.64
    na, cl = sites(na_basis), sites(cl_basis)
    return "\n".join(
        [
            "Rock salt supercell, large input",
            "1.0",
            f"{nx * a} 0.0 0.0",
            f"0.0 {ny * a} 0.0",
            f"0.0 0.0 {nz * a}",
            "Na Cl",
            f"{len(na)} {len(cl)}",
            "Direct",
            *na,
            *cl,
            "",
        ]
    )


def test_a_160k_atom_rock_salt_runs_the_default_detection_without_a_range_error() -> None:
    """The bonds of 80,000 Na each reach six Cl: 480,000 entries. Spread into Math.max that was a RangeError (the
    argument limit). Each stage runs over the whole structure; the times are printed with -s."""
    text = _rocksalt_supercell_text((20, 20, 50))
    (result,) = bundle.run([{"fn": "detectDefaultsTimed", "args": ["POSCAR", text]}])
    assert "ok" in result, result.get("error")
    detected = result["ok"]
    print(f"\n160k rock salt detection (ms): {detected['ms']}")
    assert detected["bonds"] == 1  # Na-Cl only: metal pairs and Cl-Cl get no default bond
    assert detected["centers"] == ["Na"]
    assert detected["rings"] == 0


def _dense_carbon_text(atoms: int, edge: float) -> str:
    """Carbon atoms at seeded random points of an edge-sized cube: far denser than any ring, so the graph is huge."""
    import random

    rng = random.Random(7)
    points = [f"{rng.uniform(0, edge):.4f} {rng.uniform(0, edge):.4f} {rng.uniform(0, edge):.4f}" for _ in range(atoms)]
    return "\n".join(
        [
            "Dense carbon, synthetic",
            "1.0",
            f"{edge} 0.0 0.0",
            f"0.0 {edge} 0.0",
            f"0.0 0.0 {edge}",
            "C",
            str(atoms),
            "Cartesian",
            *points,
            "",
        ]
    )


def test_a_dense_carbon_cluster_gives_up_on_the_ring_search_without_a_freeze() -> None:
    """A dense cluster has more bonds than the step budget covers: detection gives up (no rings) and returns, rather
    than following every cycle. The times are printed with -s."""
    text = _dense_carbon_text(1500, 2.5)
    (result,) = bundle.run([{"fn": "detectDefaultsTimed", "args": ["POSCAR", text]}])
    assert "ok" in result, result.get("error")
    print(f"\ndense carbon cluster detection (ms): {result['ok']['ms']}")
    assert result["ok"]["rings"] == 0


# ---- the kind rule (web/src/build/detect/default-kind.ts): rings for a molecule, polyhedra for a crystal
# A crystal (periodic in any direction, a POSCAR) gets polyhedra and no automatic rings; a molecule (pbc F F F)
# gets rings and no automatic polyhedra. Detection of each kind is unchanged: these tests read the default config
# and Re-detect.

NACL_PATH = EXAMPLES / "nacl" / "POSCAR"
STISHOVITE_PATH = EXAMPLES / "stishovite" / "POSCAR"
UIO_66_PATH = EXAMPLES / "uio-66" / "POSCAR"
DNA_PATH = EXAMPLES / "dna-1bna" / "1bna.extxyz"


def _data_of(path: Path) -> dict[str, Any]:
    return _default_config_of(path)["data"]


def _redetected_shapes(name: str, text: str) -> dict[str, Any]:
    (result,) = bundle.run([{"fn": "redetectShapesFixture", "args": [name, text]}])
    return _unwrap(result)


@pytest.mark.parametrize("path", [STISHOVITE_PATH, NACL_PATH, UIO_66_PATH], ids=["stishovite", "nacl", "uio-66"])
def test_a_periodic_crystal_gets_polyhedra_and_no_rings(path: Path) -> None:
    data = _data_of(path)
    assert data["polyhedra"], "a crystal gets its polyhedra"
    assert data["clusters"] == []


def test_two_center_labels_of_one_element_get_one_element_polyhedron() -> None:
    # Si and Si_b are both silicon, coordinated by O: one element rule names the center element and the ligand element.
    data = _data_of(MIXED_SILICA)
    assert [(rule["center"], rule["ligands"], rule["match"]) for rule in data["polyhedra"]] == [
        ("Si", ["O"], "elements")
    ]


def test_each_center_label_draws_its_polyhedron_and_hides_its_own_atoms(tmp_path: Path) -> None:
    # The one element rule draws a polyhedron for the centers of Si and Si_b, and the element's atoms are hidden.
    from compile_parity import compile_json

    text = MIXED_SILICA.read_text(encoding="utf-8")
    config = _unwrap(bundle.run([{"fn": "defaultConfigFixture", "args": ["POSCAR", text]}])[0])["data"]
    config_path = tmp_path / "config.json"
    config_path.write_text(json.dumps(config), encoding="utf-8")
    poscar = tmp_path / "POSCAR"
    poscar.write_text(text, encoding="utf-8")
    scene = compile_json(config_path, poscar)
    labels = {point["key"]: point["label"] for point in scene["points"]}
    centers = [labels[polyhedron["center"]] for polyhedron in _shapes(scene)]
    assert set(centers) == {"Si", "Si_b"}  # one per center point, image centers included
    shown = [atom["label"] for atom in _atoms(scene)]
    assert not {"Si", "Si_b"} & set(shown)


def test_stishovite_and_uio_66_get_their_metal_polyhedra() -> None:
    assert [rule["center"] for rule in _data_of(STISHOVITE_PATH)["polyhedra"]] == ["Si"]
    assert [rule["center"] for rule in _data_of(UIO_66_PATH)["polyhedra"]] == ["Zr"]


@pytest.mark.parametrize("name", ["benzene", "naphthalene"])
def test_a_non_periodic_aromatic_molecule_gets_rings_and_no_polyhedra(name: str) -> None:
    text = molecule_extxyz((FIXTURES / name / "POSCAR").read_text(encoding="utf-8"))
    data = _default_config(MOLECULE_NAME, text)["data"]
    assert data["polyhedra"] == []
    assert [rule["name"] for rule in data["clusters"]] == ["C 6-ring"]


def test_dna_is_a_molecule_with_rings_and_no_phosphate_polyhedra() -> None:
    # The 1bna file says pbc "F F F": its P(O4) groups get no tetrahedra, only the rings of its bases.
    data = _data_of(DNA_PATH)
    assert data["polyhedra"] == []
    assert data["clusters"], "the bases' rings are drawn"


def test_redetect_on_a_crystal_adds_polyhedra_and_no_rings() -> None:
    result = _redetected_shapes("POSCAR", STISHOVITE_PATH.read_text(encoding="utf-8"))
    assert [rule["center"] for rule in result["data"]["polyhedra"]] == ["Si"]
    assert result["data"]["clusters"] == []


def test_redetect_on_a_molecule_adds_rings_and_no_polyhedra() -> None:
    text = molecule_extxyz((FIXTURES / "benzene" / "POSCAR").read_text(encoding="utf-8"))
    result = _redetected_shapes(MOLECULE_NAME, text)
    assert [rule["name"] for rule in result["data"]["clusters"]] == ["C 6-ring"]
    assert result["data"]["polyhedra"] == []


def test_redetect_on_dna_draws_no_phosphate_polyhedra() -> None:
    result = _redetected_shapes(DNA_PATH.name, DNA_PATH.read_text(encoding="utf-8"))
    assert result["data"]["polyhedra"] == []


def test_detect_shapes_keeps_a_collinear_center_drawn() -> None:
    """Mg with four collinear O (periodic, so a crystal): detection makes its rule, but the compile draws no polyhedron,
    so Detect hides nothing: the Mg atoms and the Mg-O bonds stay drawn."""
    text = poscar(
        20.0,
        [
            ("Mg", (10.0, 10.0, 10.0)),
            ("O", (12.0, 10.0, 10.0)),
            ("O", (12.2, 10.0, 10.0)),
            ("O", (8.0, 10.0, 10.0)),
            ("O", (7.8, 10.0, 10.0)),
        ],
    )
    data = _redetected_shapes("POSCAR", text)["data"]
    scene = _scene_of("POSCAR", text, data)
    assert "Mg" in {atom["label"] for atom in _atoms(scene)}
    assert frozenset({"Mg", "O"}) in _drawn_bond_pairs(scene)


# ---- detection fills the lists a config leaves out, once (compiler/entry.ts detectInto) ------------------------------


def _filled(name: str, text: str, config_name: str, config: dict[str, Any]) -> dict[str, Any]:
    job = {"fn": "filledListsFixture", "args": [name, text, config_name, json.dumps(config)]}
    return _unwrap(bundle.run([job])[0])


def test_a_config_with_no_lists_gets_every_list_detected() -> None:
    result = _filled(
        "POSCAR", STISHOVITE_PATH.read_text(encoding="utf-8"), "config.json", {"scheme": {"atoms": "jmol"}}
    )
    assert result["absent"] == ["bonds", "polyhedra", "clusters"]
    assert [(rule["a"], rule["b"]) for rule in result["data"]["bonds"]] == [("O", "Si")]
    assert [rule["hide_covered_bonds"] for rule in result["data"]["polyhedra"]] == [True]
    assert result["data"]["clusters"] == []
    assert result["data"]["scheme"] == {"atoms": "jmol"}


def test_a_list_the_config_has_is_not_touched_and_an_empty_one_is_the_authors_choice() -> None:
    config = {"bonds": [{"a": "Si", "b": "O", "min": 1.0, "max": 1.2}], "polyhedra": []}
    result = _filled("POSCAR", STISHOVITE_PATH.read_text(encoding="utf-8"), "config.json", config)
    assert result["absent"] == ["clusters"]
    assert [(rule["min"], rule["max"]) for rule in result["data"]["bonds"]] == [(1.0, 1.2)]
    assert result["data"]["polyhedra"] == []


def test_detection_at_load_reads_the_detection_table_of_the_config() -> None:
    text = STISHOVITE_PATH.read_text(encoding="utf-8")
    plain = _filled("POSCAR", text, "config.json", {})
    wider = _filled("POSCAR", text, "config.json", {"detection": {"tolerance": 0.5}})
    assert wider["data"]["bonds"][0]["max"] > plain["data"]["bonds"][0]["max"]


def test_detection_reads_the_elements_the_label_map_gives() -> None:
    """A label given another element is detected as that element: Mg given as Na has Na's covalent radius, so its bond
    to O has another window, and the rule is still named by the labels."""
    text = (ROOT / "tests" / "fixtures" / "rocksalt" / "POSCAR").read_text(encoding="utf-8")
    [plain, mapped] = bundle.run(
        [
            {"fn": "detectedWithLabelElements", "args": ["POSCAR", text, {}]},
            {"fn": "detectedWithLabelElements", "args": ["POSCAR", text, {"Mg": "Na"}]},
        ]
    )
    assert [(rule["a"], rule["b"]) for rule in plain["ok"]] == [(rule["a"], rule["b"]) for rule in mapped["ok"]]
    assert plain["ok"] and plain["ok"][0]["max"] != mapped["ok"][0]["max"]
