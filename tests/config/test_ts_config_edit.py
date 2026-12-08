"""The style panel's config edits (web/src/build/config/config-edit-*.ts) against the Python config (gemmy.config).

Each edit runs in the node bridge (tests/ts_bundle.py, editConfig) on a config dict. The tests check what each edit
changes (the paths that differ, and nothing else), the errors with their key paths, that the input config is not
changed, that the edited config's file form validates in Python, and that Python compiles an edited config to the scene
TypeScript compiles. The compile parity uses the rocksalt fixture, with the Mg-O window widened, O recolored and a
window of two cells along a and b.
"""

from __future__ import annotations

import copy
import importlib.util
import json
import tempfile
import warnings
from operator import itemgetter
from pathlib import Path
from typing import Any

import pytest

from cluster_structures import MOLECULE_NAME, benzene, molecule_extxyz
from golden import normalize
from ts_bundle import available, ts_entry

bundle = ts_entry("config")
engine = ts_entry("engine")

ROOT = Path(__file__).resolve().parents[2]
ROCKSALT = ROOT / "tests" / "fixtures" / "rocksalt"

DEPS_AVAILABLE = all(importlib.util.find_spec(m) is not None for m in ("ase", "numpy", "scipy", "pydantic"))
pytestmark = [
    pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)"),
    pytest.mark.skipif(not DEPS_AVAILABLE, reason="ASE, NumPy, SciPy and pydantic are required for the parity tests"),
]

# The default bond rule, element style and polyhedron rule the schema fills in (config.ts), so the tests can name them.
DEFAULT_BOND = {"radius": 0.08, "color": None, "material": "bond", "visible": True}  # no color: it follows the scheme
DEFAULT_BOND_FIELDS = {"style": "solid", "complete": "ends", "match": "labels"}
UNSET_ELEMENT = {"visible": None, "representation": None, "radius": None, "color": None, "material": None}


def rocksalt_raw() -> dict[str, Any]:
    return json.loads((ROCKSALT / "config.json").read_text(encoding="utf-8"))


def rocksalt_with_clusters() -> dict[str, Any]:
    raw = rocksalt_raw()
    raw["clusters"] = [{"kind": "ring", "atoms": ["Mg"], "min": 1.3, "max": 1.5}]
    return raw


# ---- running the edits ----------------------------------------------------------------------------------------------


def edit_steps(*steps: tuple[str, ...]) -> list[list[Any]]:
    """Each step is (name, *arguments): the bridge takes [name, arguments] pairs."""
    return [[name, list(args)] for name, *args in steps]


def edited(raw: dict[str, Any], *steps: tuple[str, ...]) -> dict[str, Any]:
    """The bridge's result for the steps on the config: the config, its file form, and the input check. Asserts that the
    edit succeeded and left its input unchanged."""
    (result,) = bundle.run([{"fn": "editConfig", "args": [raw, edit_steps(*steps)]}])
    assert "ok" in result, result.get("error")
    assert result["ok"]["inputUnchanged"] is True, "an edit changed its input config"
    return {"config": json.loads(result["ok"]["config"]), "data": json.loads(result["ok"]["data"])}


def refused(raw: dict[str, Any], *steps: tuple[str, ...]) -> str:
    """The message of the ConfigError the steps throw; asserts that they were refused."""
    (result,) = bundle.run([{"fn": "editConfig", "args": [raw, edit_steps(*steps)]}])
    assert "error" in result, f"the edit was accepted: {result.get('ok')}"
    assert result["type"] == "ConfigError", result
    return result["error"]


def parsed(raw: dict[str, Any]) -> dict[str, Any]:
    """The config as the schema reads it (defaults filled, Python's field names)."""
    (result,) = bundle.run([{"fn": "parseSceneConfigJson", "args": [raw]}])
    assert "ok" in result, result.get("error")
    return json.loads(result["ok"])


def changed_paths(before: Any, after: Any, prefix: str = "") -> list[str]:
    """The key paths at which two parsed configs differ. A key present on one side only is a change at that key. A list
    of rules is compared rule by rule (its index is in the path); any other list, such as a color, is one value."""
    if isinstance(before, dict) and isinstance(after, dict):
        return [path for key in sorted(set(before) | set(after)) for path in _key_changes(before, after, prefix, key)]
    if isinstance(before, list) and isinstance(after, list) and len(before) == len(after) and _rules(before, after):
        return [
            path
            for position, (old, new) in enumerate(zip(before, after, strict=True))
            for path in changed_paths(old, new, _join(prefix, str(position)))
        ]
    return [] if before == after else [prefix]


def _rules(before: list[Any], after: list[Any]) -> bool:
    return all(isinstance(item, dict) for item in [*before, *after])


def _key_changes(before: dict[str, Any], after: dict[str, Any], prefix: str, key: str) -> list[str]:
    if key not in before or key not in after:
        return [_join(prefix, key)]
    return changed_paths(before[key], after[key], _join(prefix, key))


def _join(prefix: str, key: str) -> str:
    return f"{prefix}.{key}" if prefix else key


def python_config(data: dict[str, Any]) -> Any:
    """The file form read by Python's SceneConfig, as plain data (frozensets as sorted lists)."""
    from gemmy.config import scene_config_from_dict

    return normalize(_plain(scene_config_from_dict(data).model_dump()))


def _plain(value: Any) -> Any:
    if isinstance(value, (frozenset, set)):
        return sorted(_plain(item) for item in value)
    if isinstance(value, (list, tuple)):
        return [_plain(item) for item in value]
    if isinstance(value, dict):
        return {key: _plain(item) for key, item in value.items()}
    return value


# ---- elements -------------------------------------------------------------------------------------------------------


def test_element_visibility_changes_only_that_flag() -> None:
    before = parsed(rocksalt_raw())
    result = edited(rocksalt_raw(), ("setElementVisible", "O", False))
    assert changed_paths(before, result["config"]) == ["elements.O.visible"]


def test_element_color_on_a_new_key_sets_only_the_color() -> None:
    """A new entry holds only the field set: the rest stays with the element's style and the "default" entry."""
    raw = rocksalt_raw()
    before = parsed(raw)
    result = edited(raw, ("setElementColor", "Na", [0.1, 0.2, 0.3, 1.0]))
    assert changed_paths(before, result["config"]) == ["elements.Na"]
    assert result["config"]["elements"]["Na"] == {**UNSET_ELEMENT, "color": [0.1, 0.2, 0.3, 1.0]}


def test_element_radius_changes_only_that_radius() -> None:
    before = parsed(rocksalt_raw())
    result = edited(rocksalt_raw(), ("setElementRadius", "Mg", 0.5))
    assert changed_paths(before, result["config"]) == ["elements.Mg.radius"]


def test_negative_element_radius_is_refused_at_its_key() -> None:
    assert refused(rocksalt_raw(), ("setElementRadius", "Mg", -0.1)).startswith("elements.Mg.radius:")


# ---- labels ---------------------------------------------------------------------------------------------------------


def test_label_element_writes_only_labels_elements_when_the_style_stays() -> None:
    before = parsed(rocksalt_raw())
    result = edited(rocksalt_raw(), ("setLabelElement", "O", "s"))
    assert changed_paths(before, result["config"]) == ["labels.elements.O"]
    assert result["config"]["labels"]["elements"] == {"O": "S"}
    assert result["data"]["labels"]["elements"] == {"O": "S"}
    assert python_config(result["data"])["labels"]["elements"] == {"O": "S"}


def test_label_element_writes_only_the_labels_element_and_the_style_follows_the_scheme() -> None:
    before = parsed(rocksalt_raw())
    result = edited(rocksalt_raw(), ("setLabelElement", "O", "S"))
    assert changed_paths(before, result["config"]) == ["labels.elements.O"]


def test_element_style_edits_set_only_their_field_in_element_styles() -> None:
    before = parsed(rocksalt_raw())
    result = edited(
        rocksalt_raw(), ("setElementStyleRadius", "H", 0.25), ("setElementStyleColor", "H", [1.0, 0.0, 0.0, 1.0])
    )
    assert changed_paths(before, result["config"]) == ["element_styles.H"]
    assert result["data"]["element_styles"] == {"H": {"radius": 0.25, "color": [1.0, 0.0, 0.0, 1.0]}}
    assert python_config(result["data"])["element_styles"]["H"]["radius"] == 0.25
    assert refused(rocksalt_raw(), ("setElementStyleRadius", "H", -1)).startswith("element_styles.H.radius:")


def test_labels_visible_writes_every_label_and_clear_label_field_gives_a_field_back() -> None:
    hidden = edited(rocksalt_raw(), ("setLabelsVisible", ["HW1", "HW2"], False))
    assert hidden["data"]["elements"]["HW1"] == {"visible": False}
    assert hidden["data"]["elements"]["HW2"] == {"visible": False}
    cleared = edited(
        rocksalt_raw(),
        ("setElementColor", "HW1", [1.0, 0.0, 0.0, 1.0]),
        ("setElementRadius", "HW1", 0.5),
        ("clearLabelField", "HW1", "color"),
    )
    assert cleared["data"]["elements"]["HW1"] == {"radius": 0.5}
    gone = edited(rocksalt_raw(), ("setElementRadius", "HW1", 0.5), ("clearLabelField", "HW1", "radius"))
    assert "HW1" not in gone["data"]["elements"]


def test_label_element_that_is_no_symbol_is_refused_at_its_key() -> None:
    assert refused(rocksalt_raw(), ("setLabelElement", "O", "Qq")).startswith("labels.elements.O:")


# ---- bonds ----------------------------------------------------------------------------------------------------------


def test_bond_window_changes_both_distances() -> None:
    before = parsed(rocksalt_raw())
    result = edited(rocksalt_raw(), ("setBondWindow", 0, {"min": 1.5, "max": 2.8}))
    assert changed_paths(before, result["config"]) == ["bonds.0.max_distance", "bonds.0.min_distance"]
    assert result["data"]["bonds"][0]["min"] == 1.5
    assert result["data"]["bonds"][0]["max"] == 2.8


@pytest.mark.parametrize(
    ("step", "path", "value"),
    [
        (("setBondVisible", 0, False), "bonds.0.visible", False),
        (("setBondColor", 0, [1.0, 0.0, 0.0, 1.0]), "bonds.0.color", [1.0, 0.0, 0.0, 1.0]),
        (("setBondRadius", 0, 0.2), "bonds.0.radius", 0.2),
        (("setBondStyle", 0, "dashed"), "bonds.0.style", "dashed"),
    ],
)
def test_bond_field_edits_change_only_that_field(step: tuple[str, ...], path: str, value: Any) -> None:
    before = parsed(rocksalt_raw())
    result = edited(rocksalt_raw(), step)
    assert changed_paths(before, result["config"]) == [path]
    assert _get(result["config"], path) == value


def _get(data: Any, path: str) -> Any:
    for segment in path.split("."):
        data = data[int(segment)] if isinstance(data, list) else data[segment]
    return data


def test_bond_style_outside_the_allowed_names_is_refused_at_its_key() -> None:
    assert refused(rocksalt_raw(), ("setBondStyle", 0, "wavy")).startswith("bonds.0.style:")


def test_bond_window_with_min_above_max_is_refused_at_max() -> None:
    message = refused(rocksalt_raw(), ("setBondWindow", 0, {"min": 3.0, "max": 2.0}))
    assert message == "bonds.0.max: min must be <= max."


def test_negative_bond_radius_is_refused_at_its_key() -> None:
    assert refused(rocksalt_raw(), ("setBondRadius", 0, -0.01)).startswith("bonds.0.radius:")


def test_added_bond_rule_takes_the_schema_defaults() -> None:
    before = parsed(rocksalt_raw())
    result = edited(rocksalt_raw(), ("addBondRule", {"a": "Mg", "b": "Mg", "window": {"min": 2.5, "max": 3.0}}))
    assert result["config"]["bonds"][:1] == before["bonds"]
    assert result["config"]["bonds"][1] == {
        "a": "Mg",
        "b": "Mg",
        "min_distance": 2.5,
        "max_distance": 3.0,
        **DEFAULT_BOND,
        **DEFAULT_BOND_FIELDS,
    }


def test_added_bond_rule_with_min_above_max_is_refused_at_its_index() -> None:
    assert (
        refused(rocksalt_raw(), ("addBondRule", {"a": "O", "b": "Mg", "window": {"min": 3.0, "max": 2.0}}))
        == "bonds.1.max: min must be <= max."
    )


def test_removed_bond_rule_is_gone() -> None:
    result = edited(rocksalt_raw(), ("removeBondRule", 0))
    assert result["config"]["bonds"] == []


@pytest.mark.parametrize(
    "step",
    [("setBondWindow", 3, {"min": 1.0, "max": 2.0}), ("setBondVisible", 1, True), ("removeBondRule", 5)],
)
def test_a_rule_index_out_of_range_is_refused_with_the_index(step: tuple[str, ...]) -> None:
    message = refused(rocksalt_raw(), step)
    assert message.startswith(f"bonds.{step[1]}: there is no rule at this index (the config has 1 in bonds)")


# ---- polyhedra ------------------------------------------------------------------------------------------------------


def test_polyhedron_ligands_are_sorted_and_unique() -> None:
    result = edited(rocksalt_raw(), ("setPolyhedronLigands", 0, ["O", "Mg", "O"]))
    assert result["config"]["polyhedra"][0]["ligands"] == ["Mg", "O"]


def test_empty_polyhedron_ligands_are_refused_at_ligands() -> None:
    assert refused(rocksalt_raw(), ("setPolyhedronLigands", 0, [])).startswith("polyhedra.0.ligands:")


def test_polyhedron_window_visibility_and_color_change_only_their_fields() -> None:
    before = parsed(rocksalt_raw())
    cases = [
        (
            ("setPolyhedronWindow", 0, {"min": 1.5, "max": 2.6}),
            ["polyhedra.0.max_distance", "polyhedra.0.min_distance"],
        ),
        (("setPolyhedronVisible", 0, False), ["polyhedra.0.visible"]),
        (("setPolyhedronColor", 0, [0.0, 1.0, 0.0, 0.5]), ["polyhedra.0.color"]),
    ]
    for step, paths in cases:
        assert changed_paths(before, edited(rocksalt_raw(), step)["config"]) == paths


def test_added_polyhedron_rule_takes_the_schema_defaults_and_image_centers() -> None:
    result = edited(
        rocksalt_raw(), ("addPolyhedronRule", {"center": "O", "ligands": ["Mg"], "window": {"min": 1.8, "max": 2.4}})
    )
    assert result["config"]["polyhedra"][1] == {
        "center": "O",
        "ligands": ["Mg"],
        "min_distance": 1.8,
        "max_distance": 2.4,
        "min_coordination": 4,
        "max_coordination": None,
        "visible": True,
        "color": None,  # it follows its center label
        "material": "polyhedron",
        "name": None,
        "topology_mode": "topology_locked",
        "image_centers": True,
        "hide_covered_bonds": False,
        "match": "labels",
    }


def test_polyhedron_center_changes_only_the_center() -> None:
    before = parsed(rocksalt_raw())
    result = edited(rocksalt_raw(), ("setPolyhedronCenter", 0, "O"))
    assert changed_paths(before, result["config"]) == ["polyhedra.0.center"]


def test_removed_polyhedron_rule_is_gone() -> None:
    assert edited(rocksalt_raw(), ("removePolyhedronRule", 0))["config"]["polyhedra"] == []


def test_polyhedron_window_with_min_above_max_is_refused() -> None:
    assert (
        refused(rocksalt_raw(), ("setPolyhedronWindow", 0, {"min": 2.6, "max": 1.5}))
        == "polyhedra.0.max: min must be <= max."
    )


# ---- clusters -------------------------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("kind", "min_size", "max_size"),
    [("ring", 5, 7), ("molecule", 4, None)],
)
def test_added_cluster_rule_takes_the_sizes_of_its_kind(kind: str, min_size: int, max_size: int | None) -> None:
    result = edited(
        rocksalt_with_clusters(), ("addClusterRule", {"kind": kind, "atoms": ["O"], "window": {"min": 1.0, "max": 2.0}})
    )
    rule = result["config"]["clusters"][1]
    assert (rule["kind"], rule["min_size"], rule["max_size"]) == (kind, min_size, max_size)


def test_cluster_edits_change_only_their_fields() -> None:
    before = parsed(rocksalt_with_clusters())
    cases = [
        (("setClusterVisible", 0, False), ["clusters.0.visible"]),
        (("setClusterColor", 0, [0.0, 0.0, 1.0, 0.5]), ["clusters.0.color"]),
        (("setClusterWindow", 0, {"min": 1.0, "max": 2.0}), ["clusters.0.max_distance", "clusters.0.min_distance"]),
    ]
    for step, paths in cases:
        assert changed_paths(before, edited(rocksalt_with_clusters(), step)["config"]) == paths


def test_cluster_atoms_replace_the_set() -> None:
    before = parsed(rocksalt_with_clusters())
    result = edited(rocksalt_with_clusters(), ("setClusterAtoms", 0, ["O", "Mg", "O"]))
    assert changed_paths(before, result["config"]) == ["clusters.0.atoms"]
    assert result["config"]["clusters"][0]["atoms"] == ["Mg", "O"]


def test_empty_cluster_atoms_are_refused_at_atoms() -> None:
    assert refused(rocksalt_with_clusters(), ("setClusterAtoms", 0, [])).startswith("clusters.0.atoms:")


def test_cluster_kind_change_re_resolves_the_member_counts() -> None:
    """A molecule's max_size is no limit; as a ring it takes the ring's 5 to 7. Back to a molecule, the counts are its
    own again. The same kind keeps the counts the rule has."""
    result = edited(
        rocksalt_with_clusters(),
        ("addClusterRule", {"kind": "molecule", "atoms": ["Mg"], "window": {"min": 1.0, "max": 2.0}}),
        ("setClusterKind", 1, "ring"),
    )
    ring = result["config"]["clusters"][1]
    assert (ring["kind"], ring["min_size"], ring["max_size"]) == ("ring", 5, 7)
    molecule = edited(
        rocksalt_with_clusters(),
        ("addClusterRule", {"kind": "molecule", "atoms": ["Mg"], "window": {"min": 1.0, "max": 2.0}}),
        ("setClusterKind", 1, "ring"),
        ("setClusterKind", 1, "molecule"),
    )["config"]["clusters"][1]
    assert (molecule["kind"], molecule["min_size"], molecule["max_size"]) == ("molecule", 4, None)


def test_cluster_kind_to_its_own_kind_keeps_the_counts() -> None:
    before = parsed(rocksalt_with_clusters())
    result = edited(rocksalt_with_clusters(), ("setClusterKind", 0, "ring"))
    assert changed_paths(before, result["config"]) == []


def test_a_benzene_ring_changed_to_a_molecule_validates() -> None:
    """Detection makes benzene's ring flat. A molecule cannot be flat, so the change drops flat with the member counts,
    and the edited config validates in Python."""
    (result,) = bundle.run([{"fn": "defaultConfigFixture", "args": [MOLECULE_NAME, molecule_extxyz(benzene())]}])
    raw = _unwrap(result)["data"]
    [index] = [position for position, rule in enumerate(raw["clusters"]) if rule["kind"] == "ring"]
    assert raw["clusters"][index]["flat"] is True
    changed = edited(raw, ("setClusterKind", index, "molecule"))
    assert changed["data"]["clusters"][index]["kind"] == "molecule"
    assert python_config(changed["data"])["clusters"][index]["kind"] == "molecule"


def test_box_axis_is_set_and_then_given_back_to_the_whole_cell() -> None:
    before = parsed(rocksalt_raw())
    boxed = edited(rocksalt_raw(), ("setBox", "c", [0.2, 0.8]))
    assert changed_paths(before, boxed["config"]) == ["cell.box.c"]
    assert boxed["config"]["cell"]["box"]["c"] == [0.2, 0.8]
    restored = edited(rocksalt_raw(), ("setBox", "c", [0.2, 0.8]), ("setBox", "c", None))
    assert changed_paths(before, restored["config"]) == []


def test_box_with_low_above_high_is_refused_at_the_box() -> None:
    assert "box ranges must be [low, high] with low <= high." in refused(rocksalt_raw(), ("setBox", "a", [0.8, 0.2]))


def test_box_ends_set_the_three_axes_in_one_edit() -> None:
    result = edited(rocksalt_raw(), ("setBoxEnds", {"from": [0.1, 0.2, 0.3], "to": [0.9, 0.8, 0.7]}))
    assert result["config"]["cell"]["box"] == {"a": [0.1, 0.9], "b": [0.2, 0.8], "c": [0.3, 0.7]}


def test_box_ends_leave_out_an_axis_that_spans_the_whole_cell() -> None:
    result = edited(rocksalt_raw(), ("setBoxEnds", {"from": [0.0, 0.2, 0.0], "to": [1.0, 0.8, 1.0]}))
    assert result["config"]["cell"]["box"] == {"b": [0.2, 0.8]}
    assert changed_paths(parsed(rocksalt_raw()), result["config"]) == ["cell.box.b"]


def test_box_ends_replace_a_box_set_before() -> None:
    result = edited(
        rocksalt_raw(),
        ("setBox", "c", [0.2, 0.8]),
        ("setBoxEnds", {"from": [0.0, 0.0, 0.0], "to": [1.0, 1.0, 1.0]}),
    )
    assert result["config"]["cell"]["box"] == {}


def test_box_ends_with_low_above_high_on_one_axis_are_refused_at_the_box() -> None:
    message = refused(rocksalt_raw(), ("setBoxEnds", {"from": [0.9, 0.0, 0.0], "to": [0.1, 1.0, 1.0]}))
    assert "box ranges must be [low, high] with low <= high." in message


def test_periodic_flag_changes_only_its_axis() -> None:
    before = parsed(rocksalt_raw())
    result = edited(rocksalt_raw(), ("setPeriodic", "c", False, [True, True, True]))
    assert changed_paths(before, result["config"]) == ["cell.periodic"]


# ---- motion ---------------------------------------------------------------------------------------------------------


def test_hysteresis_changes_only_that_field() -> None:
    before = parsed(rocksalt_raw())
    result = edited(rocksalt_raw(), ("setHysteresis", 0.2))
    assert changed_paths(before, result["config"]) == ["motion.hysteresis"]
    assert result["config"]["motion"] == {"hysteresis": 0.2, "debounce": 3, "window": 64, "keep_centered": None}


def test_debounce_changes_only_that_field() -> None:
    before = parsed(rocksalt_raw())
    result = edited(rocksalt_raw(), ("setDebounce", 0))
    assert changed_paths(before, result["config"]) == ["motion.debounce"]
    assert result["config"]["motion"] == {"hysteresis": 0.05, "debounce": 0, "window": 64, "keep_centered": None}


def test_hysteresis_above_one_is_refused_at_its_key() -> None:
    assert refused(rocksalt_raw(), ("setHysteresis", 1.5)).startswith("motion.hysteresis:")


def test_negative_debounce_is_refused_at_its_key() -> None:
    assert refused(rocksalt_raw(), ("setDebounce", -1)).startswith("motion.debounce:")


def test_fractional_debounce_is_refused_at_its_key() -> None:
    assert refused(rocksalt_raw(), ("setDebounce", 2.5)).startswith("motion.debounce:")


# ---- the input, and the file form ----------------------------------------------------------------------------------


def test_a_chain_of_edits_leaves_the_input_config_unchanged() -> None:
    raw = rocksalt_with_clusters()
    steps = (
        ("setElementVisible", "O", False),
        ("setBondWindow", 0, {"min": 1.5, "max": 2.8}),
        ("addPolyhedronRule", {"center": "O", "ligands": ["Mg"], "window": {"min": 1.8, "max": 2.4}}),
        ("setBox", "a", [0.1, 0.9]),
        ("removeClusterRule", 0),
    )
    before = copy.deepcopy(raw)
    edited(raw, *steps)
    assert raw == before


CHAINS = {
    "element": (("setElementVisible", "O", False), ("setElementColor", "Na", [0.1, 0.2, 0.3, 1.0])),
    "bonds": (
        ("setBondWindow", 0, {"min": 1.5, "max": 2.8}),
        ("addBondRule", {"a": "O", "b": "O", "window": {"min": 2.5, "max": 3.0}}),
        ("removeBondRule", 0),
    ),
    "polyhedra": (
        ("setPolyhedronLigands", 0, ["Mg", "O"]),
        ("addPolyhedronRule", {"center": "O", "ligands": ["Mg"], "window": {"min": 1.8, "max": 2.4}}),
    ),
    "clusters": (
        ("addClusterRule", {"kind": "ring", "atoms": ["Mg"], "window": {"min": 1.3, "max": 1.5}}),
        ("setClusterColor", 1, [0.0, 0.0, 1.0, 0.5]),
    ),
    "cell": (("setBox", "a", [0.0, 2.0]), ("setBox", "b", [0.0, 0.5]), ("setPeriodic", "c", False, [True, True, True])),
}


@pytest.mark.parametrize("name", sorted(CHAINS))
def test_an_edited_config_validates_in_python_and_reads_back_the_same(name: str) -> None:
    result = edited(rocksalt_with_clusters(), *CHAINS[name])
    assert python_config(result["data"]) == normalize(_plain(result["config"]))


def test_the_rocksalt_config_itself_reads_the_same_in_both() -> None:
    assert python_config(rocksalt_with_clusters()) == normalize(_plain(parsed(rocksalt_with_clusters())))


# ---- compile parity ------------------------------------------------------------------------------------------------

PARITY_STEPS = (
    ("setBondWindow", 0, {"min": 1.5, "max": 2.8}),
    ("setElementColor", "O", [0.1, 0.2, 0.9, 1.0]),
    ("setBoxEnds", {"from": [0.0, 0.0, 0.0], "to": [2.0, 2.0, 1.0]}),
)


def test_python_compiles_an_edited_config_to_the_scene_typescript_compiles() -> None:
    result = edited(rocksalt_raw(), *PARITY_STEPS)
    data_text = json.dumps(result["data"])
    poscar = (ROCKSALT / "POSCAR").read_text(encoding="utf-8")
    disp = (ROCKSALT / "disp.json").read_text(encoding="utf-8")

    (ts,) = engine.run(
        [
            {
                "fn": "compileFixture",
                "args": ["POSCAR", poscar, "config.json", data_text, {"disp.json": disp}],
            }
        ]
    )
    assert "ok" in ts, ts.get("error")
    python_scene, python_warnings = _python_compile(poscar, disp, data_text)
    assert _comparable(normalize(ts["ok"]["scene"])) == _comparable(python_scene)
    assert sorted(ts["ok"]["warnings"]) == sorted(python_warnings)


def _comparable(scene: dict[str, Any]) -> dict[str, Any]:
    """Compare records by key (R52.1), leaving hull triangulation to the facet check."""
    records = ("points", "topologies", "atoms", "bonds", "polyhedra", "clusters", "arrows")
    by_key = {name: sorted(scene[name], key=itemgetter("key")) for name in records}
    by_key["topologies"] = [{k: v for k, v in topo.items() if k != "faces"} for topo in by_key["topologies"]]
    return {**scene, **by_key}


def _python_compile(poscar: str, disp: str, data_text: str) -> tuple[dict[str, Any], list[str]]:
    from compile_parity import compile_json

    with tempfile.TemporaryDirectory() as folder:
        Path(folder, "POSCAR").write_text(poscar, encoding="utf-8")
        Path(folder, "disp.json").write_text(disp, encoding="utf-8")
        Path(folder, "config.json").write_text(data_text, encoding="utf-8")
        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always")
            scene = compile_json(Path(folder, "config.json"), structure=Path(folder, "POSCAR"))
    messages = [str(w.message) for w in caught if issubclass(w.category, UserWarning)]
    return normalize(scene), messages


# ---- polyhedra that replace their bonds, and image centers (stishovite opened alone) ---------------------------

STISHOVITE = ROOT / "examples" / "stishovite" / "POSCAR"
SI_O_WINDOW = (1.6, 2.0)  # the window of examples/stishovite/config.toml


def stishovite_alone() -> dict[str, Any]:
    """The config a structure opened alone gets (defaultConfig), in its file form."""
    (result,) = bundle.run([{"fn": "defaultConfigFixture", "args": ["POSCAR", STISHOVITE.read_text(encoding="utf-8")]}])
    return _unwrap(result)["data"]


def _unwrap(result: dict[str, Any]) -> dict[str, Any]:
    assert "ok" in result, result.get("error")
    return result["ok"]


def test_a_polyhedron_on_stishovite_alone_has_image_centers_and_hides_nothing_by_itself() -> None:
    raw = stishovite_alone()
    before = parsed(raw)
    result = edited(
        raw,
        (
            "addPolyhedronRule",
            {
                "center": "Si",
                "ligands": ["O"],
                "window": {"min": SI_O_WINDOW[0], "max": SI_O_WINDOW[1]},
                "match": "labels",
            },
        ),
    )
    after = result["config"]
    assert after["polyhedra"][-1]["image_centers"] is True
    # Hiding is the rule's own key, off for a rule the Add row makes; no bond rule is written to.
    assert after["polyhedra"][-1]["hide_covered_bonds"] is False
    assert sorted(changed_paths(before, after)) == ["polyhedra"]
    assert after["bonds"] == before["bonds"]


def test_the_hide_covered_bonds_switch_changes_only_its_field() -> None:
    raw = stishovite_alone()
    before = parsed(raw)
    assert before["polyhedra"][0]["hide_covered_bonds"] is True  # a detected polyhedron hides what it covers
    off = edited(raw, ("setPolyhedronHideCoveredBonds", 0, False))
    assert changed_paths(before, off["config"]) == ["polyhedra.0.hide_covered_bonds"]
    on = edited(off["data"], ("setPolyhedronHideCoveredBonds", 0, True))
    assert changed_paths(before, on["config"]) == []


def test_hiding_a_polyhedron_with_its_eye_writes_only_its_visible() -> None:
    raw = stishovite_alone()
    result = edited(raw, ("setPolyhedronVisible", 0, False))
    assert changed_paths(parsed(raw), result["config"]) == ["polyhedra.0.visible"]


def test_the_image_centers_switch_changes_only_its_field() -> None:
    before = parsed(rocksalt_raw())
    result = edited(rocksalt_raw(), ("setPolyhedronImageCenters", 0, True))
    assert changed_paths(before, result["config"]) == ["polyhedra.0.image_centers"]


def test_a_polyhedron_on_stishovite_alone_compiles_the_same_in_python_and_typescript(tmp_path: Path) -> None:
    from compile_parity import compile_json

    raw = stishovite_alone()
    data = edited(
        raw,
        (
            "addPolyhedronRule",
            {
                "center": "Si",
                "ligands": ["O"],
                "window": {"min": SI_O_WINDOW[0], "max": SI_O_WINDOW[1]},
                "match": "labels",
            },
        ),
    )["data"]
    config_path = tmp_path / "config.json"
    config_path.write_text(json.dumps(data), encoding="utf-8")
    compiled = engine.run(
        [
            {
                "fn": "compileFixture",
                "args": ["POSCAR", STISHOVITE.read_text(encoding="utf-8"), "config.json", json.dumps(data), {}],
            }
        ]
    )
    scene = normalize(_unwrap(compiled[0])["scene"])
    python_scene = normalize(compile_json(config_path, STISHOVITE))
    # Hull faces are triangulated differently by Qhull and quickhull, so each face is compared as its point set.
    assert _comparable(scene) == _comparable(python_scene)
    assert _facet_sets(scene) == _facet_sets(python_scene)


def _facet_sets(scene: dict[str, Any]) -> list[set[frozenset[str]]]:
    return [
        {frozenset(topo["points"][i] for i in face) for face in topo["faces"]}
        for topo in sorted(scene["topologies"], key=itemgetter("key"))
    ]


def test_the_polyhedron_adds_only_its_ligands_beyond_the_box(tmp_path: Path) -> None:
    """No bond-completion atoms: a point outside the cell box is an O within the Si-O window of a Si, and the bonds add
    none. The box is the whole cell, so every point is inside [0, 1] except the pulled-in ligands."""
    raw = stishovite_alone()
    data = edited(
        raw,
        (
            "addPolyhedronRule",
            {
                "center": "Si",
                "ligands": ["O"],
                "window": {"min": SI_O_WINDOW[0], "max": SI_O_WINDOW[1]},
                "match": "labels",
            },
        ),
    )["data"]
    (result,) = engine.run(
        [
            {
                "fn": "compileFixture",
                "args": ["POSCAR", STISHOVITE.read_text(encoding="utf-8"), "config.json", json.dumps(data), {}],
            }
        ]
    )
    points = _unwrap(result)["scene"]["points"]
    silicon = [point["position"] for point in points if point["element"] == "Si"]
    outside = [point for point in points if any(not 0 <= f <= 1 for f in point["fractional"])]
    assert outside, "the polyhedron should pull in ligands outside the box"
    for point in outside:
        assert point["element"] == "O"
        assert any(SI_O_WINDOW[0] <= _distance(point["position"], si) <= SI_O_WINDOW[1] for si in silicon)


def _distance(a: list[float], b: list[float]) -> float:
    return sum((x - y) ** 2 for x, y in zip(a, b, strict=True)) ** 0.5


# ---- Detect: the bonds and shapes lists replaced, the detection settings in [detection] ---------------------------

# The config of nothing: every key takes its default (src/gemmy/defaults.json).
DEFAULTS_TEXT = "{}"


def _detected(path: Path, tolerance: float, metal_pairs: bool = False) -> list[dict[str, Any]]:
    job = {
        "fn": "detectedRulesFixture",
        "args": [
            path.name,
            path.read_text(encoding="utf-8"),
            DEFAULTS_TEXT,
            tolerance,
            metal_pairs,
        ],
    }
    return _unwrap(bundle.run([job])[0])


def _default_data(path: Path) -> dict[str, Any]:
    """The config a structure opened alone gets, in its file form."""
    (result,) = bundle.run([{"fn": "defaultConfigFixture", "args": [path.name, path.read_text(encoding="utf-8")]}])
    return _unwrap(result)["data"]


def _pairs(config: dict[str, Any]) -> list[tuple[str, str]]:
    return [(rule["a"], rule["b"]) for rule in parsed(config)["bonds"]]


def test_detect_twice_gives_equal_configs() -> None:
    raw = _default_data(STISHOVITE)
    first = edited(raw, ("replaceBondRules", _detected(STISHOVITE, 0.15)))["data"]
    second = edited(first, ("replaceBondRules", _detected(STISHOVITE, 0.15)))["data"]
    assert second == first


def test_detect_after_a_tolerance_change_replaces_the_rule_with_the_wider_window() -> None:
    """Rock salt: only Mg-O has a window. A wider tolerance widens that one rule and adds none."""
    raw = _default_data(ROCKSALT / "POSCAR")
    before = parsed(raw)["bonds"]
    after = edited(raw, ("replaceBondRules", _detected(ROCKSALT / "POSCAR", 0.3)))["config"]["bonds"]
    assert len(after) == len(before) == 1
    assert after[0]["max_distance"] > before[0]["max_distance"]
    assert (after[0]["a"], after[0]["b"]) == (before[0]["a"], before[0]["b"])


def test_detect_replaces_the_geometry_rules_an_edited_rule_included_and_keeps_style_rules() -> None:
    raw = _default_data(STISHOVITE)
    result = edited(
        raw,
        ("setBondColor", 0, [1.0, 0.0, 0.0, 1.0]),
        ("addBondStyleRule", "O", "Si", "labels"),
        ("replaceBondRules", _detected(STISHOVITE, 0.15)),
    )
    assert _pairs(result["data"]) == _pairs(raw)
    assert result["config"]["bonds"][0]["color"] is None
    assert [(rule["a"], rule["b"]) for rule in result["config"]["bond_styles"]] == [("O", "Si")]


def test_detect_at_a_higher_tolerance_adds_the_wider_rule() -> None:
    raw = _default_data(STISHOVITE)
    wider = _detected(STISHOVITE, 0.5)
    result = edited(raw, ("replaceBondRules", wider))
    # At 0.5 the Si-O window widens, and Si-Si (about 3.0 A apart) comes into its window too: a new pair, a new rule.
    assert sorted(_pairs(result["data"])) == [("O", "Si"), ("Si", "Si")]
    si_o = next(rule for rule in result["config"]["bonds"] if (rule["a"], rule["b"]) == ("O", "Si"))
    assert si_o["max_distance"] == pytest.approx(wider[0]["max_distance"])


def _detected_polyhedra(path: Path) -> list[dict[str, Any]]:
    (result,) = bundle.run([{"fn": "defaultPolyhedraFixture", "args": [path.name, path.read_text(encoding="utf-8")]}])
    return _unwrap(result)


def test_detect_shapes_twice_gives_equal_configs() -> None:
    raw = _default_data(STISHOVITE)
    polyhedra = _detected_polyhedra(STISHOVITE)
    first = edited(raw, ("replaceShapeRules", polyhedra, []))["data"]
    second = edited(first, ("replaceShapeRules", polyhedra, []))["data"]
    assert second == first


def test_detect_shapes_replaces_the_polyhedra_user_rules_included() -> None:
    raw = _default_data(STISHOVITE)
    polyhedra = _detected_polyhedra(STISHOVITE)
    with_user = edited(
        raw,
        (
            "addPolyhedronRule",
            {"center": "O", "ligands": ["Si"], "window": {"min": 1.5, "max": 2.2}, "match": "labels"},
        ),
    )["data"]
    assert [rule["center"] for rule in parsed(with_user)["polyhedra"]] == ["Si", "O"]
    result = edited(with_user, ("replaceShapeRules", polyhedra, []))
    assert [rule["center"] for rule in result["config"]["polyhedra"]] == ["Si"]
    assert result["config"]["polyhedra"][0]["hide_covered_bonds"] is True


def test_the_detection_settings_are_the_configs_detection_table() -> None:
    raw = stishovite_alone()
    before = parsed(raw)
    tolerance = edited(raw, ("setDetectionTolerance", 0.3))
    assert changed_paths(before, tolerance["config"]) == ["detection.tolerance"]
    assert tolerance["data"]["detection"] == {"tolerance": 0.3}
    metals = edited(tolerance["data"], ("setDetectionMetalPairs", True))
    assert metals["data"]["detection"] == {"tolerance": 0.3, "metal_pairs": True}


# ---- except, and style rules ---------------------------------------------------------------------------------------


def test_except_names_the_atoms_a_rule_leaves_out_and_an_empty_list_clears_it() -> None:
    before = parsed(rocksalt_raw())
    left_out = edited(rocksalt_raw(), ("setRuleExcept", {"list": "bonds", "index": 0}, ["Mg"]))
    assert changed_paths(before, left_out["config"]) == ["bonds.0.except"]
    assert left_out["config"]["bonds"][0]["except"] == ["Mg"]
    cleared = edited(left_out["data"], ("setRuleExcept", {"list": "bonds", "index": 0}, []))
    assert cleared["config"]["bonds"][0].get("except") is None
    assert "except" not in cleared["data"]["bonds"][0]


def test_a_bond_style_rule_is_a_rule_without_a_window_and_follows_the_geometry_rules() -> None:
    raw = rocksalt_raw()
    added = edited(raw, ("addBondStyleRule", "Mg", "O", "labels"))
    count = len(added["config"]["bonds"])
    assert [(rule["a"], rule["b"]) for rule in added["config"]["bond_styles"]] == [("Mg", "O")]
    assert added["config"]["bond_styles"][0]["min_distance"] is None
    # A style rule's index follows the geometry rules'.
    styled = edited(added["data"], ("setBondColor", count, [1.0, 0.0, 0.0, 1.0]), ("setBondRadius", count, 0.2))
    assert styled["config"]["bond_styles"][0]["color"] == [1.0, 0.0, 0.0, 1.0]
    assert styled["config"]["bond_styles"][0]["radius"] == 0.2
    assert styled["config"]["bonds"] == added["config"]["bonds"]
    removed = edited(styled["data"], ("removeBondRule", count))
    assert removed["config"]["bond_styles"] == []


def test_a_polyhedron_style_rule_may_leave_its_ligands_out() -> None:
    raw = rocksalt_raw()
    added = edited(raw, ("addPolyhedronStyleRule", "Mg", [], "labels"))
    count = len(added["config"]["polyhedra"])
    assert [rule["center"] for rule in added["config"]["polyhedron_styles"]] == ["Mg"]
    styled = edited(
        added["data"], ("setPolyhedronColor", count, [0.0, 1.0, 0.0, 1.0]), ("setPolyhedronMaterial", count, "glass")
    )
    style = styled["config"]["polyhedron_styles"][0]
    assert (style["color"], style["material"]) == ([0.0, 1.0, 0.0, 1.0], "glass")
