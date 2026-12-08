"""The config contract on shared fixtures (tests/fixtures/config/<case>/): the config as written (`config.json`), what
it resolves to once the defaults are filled in (`resolved.json`), the key paths it sets (`present.json`: absent is not
listed, null is), or the key path of its error (`error.json`). Python (gemmy.config) and the page's compile config
(web/src/build/config/config.ts, through the node bridge) are held to the same files."""

from __future__ import annotations

import importlib.util
import json
import math
from pathlib import Path
from typing import Any

import pytest

from ts_bundle import available, ts_entry

ROOT = Path(__file__).resolve().parents[2]
CASES = sorted(path.parent for path in (ROOT / "tests" / "fixtures" / "config").glob("*/config.json"))
IDS = [case.name for case in CASES]
# The records whose keys are data: the walk of the set paths does not go into them (presentPaths in
# web/test/entries/config.ts).
RECORDS = {"cell.box", "cell.cartesian_limits", "types", "labels.elements"}

pytestmark = [
    pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)"),
    pytest.mark.skipif(importlib.util.find_spec("pydantic") is None, reason="pydantic is required"),
]


def _read(case: Path, name: str) -> Any:
    return json.loads((case / name).read_text(encoding="utf-8"))


# The Python field names that differ from the file's keys: `except` is a keyword, so the field is `excluded`.
FILE_KEY = {"excluded": "except"}
# The style lists of a config and the rule lists they are split from (SceneConfig): a window-less rule of `bonds` is
# in `bond_styles`, and the style list's paths go back to the rule's index in the file.
STYLE_LISTS = {"bond_styles": "bonds", "polyhedron_styles": "polyhedra"}


def _plain(value: Any) -> Any:
    """What both sides can express: tuples and sets as lists, keys as strings, NaN as text."""
    if isinstance(value, (frozenset, set)):
        return sorted(_plain(item) for item in value)
    if isinstance(value, (list, tuple)):
        return [_plain(item) for item in value]
    if isinstance(value, dict):
        return {FILE_KEY.get(str(key), str(key)): _plain(item) for key, item in value.items()}
    if isinstance(value, float) and math.isnan(value):
        return "NaN"
    return value


def _set_paths(value: Any, path: str) -> list[str]:
    """The key paths a validated model sets: what pydantic keeps in `model_fields_set`, down the models."""
    from pydantic import BaseModel

    if isinstance(value, BaseModel):
        out: list[str] = []
        for name in value.model_fields_set:
            at = f"{path}.{name}" if path else name
            out += [at, *_set_paths(getattr(value, name), at)]
        return out
    if path in RECORDS:
        return []
    if isinstance(value, list):
        return [p for index, item in enumerate(value) for p in _set_paths(item, f"{path}.{index}")]
    if isinstance(value, dict):
        # A table of models (elements, element_styles) lists its keys; a material's fields are not tracked.
        return [p for key, item in value.items() for p in [f"{path}.{key}", *_set_paths(item, f"{path}.{key}")]]
    return []


def _has_window(row: Any) -> bool:
    return isinstance(row, dict) and any(key in row for key in ("min", "min_distance", "max", "max_distance"))


def _present_in_file_form(raw: Any) -> list[str]:
    """The key paths the Python model sets, named as the file writes them. The file keeps one list per family, so a rule
    of a style list is named by its index in the file (the style list itself is not a path of the file)."""
    from gemmy.config import SceneConfig

    model = SceneConfig.model_validate(raw)
    # Each list's rules as the file index them: the geometry list (`bonds`) and the style list hold the file's rows in
    # file order, the windowed ones and the window-less ones.
    index: dict[str, list[int]] = {}
    for styles, family in STYLE_LISTS.items():
        rows = raw.get(family) if isinstance(raw, dict) and isinstance(raw.get(family), list) else []
        index[family] = [i for i, row in enumerate(rows) if _has_window(row)]
        index[styles] = [i for i, row in enumerate(rows) if not _has_window(row)]
    out: list[str] = []
    for path in _set_paths(model, ""):
        head, _, rest = path.partition(".")
        if head in STYLE_LISTS:
            if not rest:
                continue  # the style list: its rules are the paths below
            family, positions = STYLE_LISTS[head], index[head]
        elif head in STYLE_LISTS.values() and rest[:1].isdigit():
            family, positions = head, index[head]
        elif head in STYLE_LISTS.values() and not rest:
            if head in raw:  # the family is set when the file writes it
                out.append(head)
            continue
        else:
            out.append(".".join(FILE_KEY.get(part, part) for part in path.split(".")))
            continue
        position, _, tail = rest.partition(".")
        file_path = f"{family}.{positions[int(position)]}" + (f".{tail}" if tail else "")
        out.append(".".join(FILE_KEY.get(part, part) for part in file_path.split(".")))
    return sorted(out)


def _python_error_path(error: ValueError) -> str:
    return ".".join(str(part) for part in error.errors()[0]["loc"])  # type: ignore[attr-defined]


@pytest.mark.parametrize("case", CASES, ids=IDS)
def test_python_resolves_the_fixture(case: Path) -> None:
    from gemmy.config import scene_config_from_dict

    raw = _read(case, "config.json")
    if (case / "error.json").exists():
        with pytest.raises(ValueError) as error:
            scene_config_from_dict(raw)
        assert _python_error_path(error.value) == _read(case, "error.json")["path"]
        return
    assert _plain(scene_config_from_dict(raw).model_dump()) == _read(case, "resolved.json")
    assert _present_in_file_form(raw) == _read(case, "present.json")


@pytest.mark.parametrize("case", CASES, ids=IDS)
def test_the_page_resolves_the_fixture(case: Path) -> None:
    raw = _read(case, "config.json")
    bundle = ts_entry("config")
    if (case / "error.json").exists():
        (result,) = bundle.run([{"fn": "parseSceneConfigJson", "args": [raw]}])
        assert result["type"] == "ConfigError"
        assert result["error"].startswith(_read(case, "error.json")["path"] + ": ")
        return
    resolved, present = bundle.run(
        [{"fn": "parseSceneConfigJson", "args": [raw]}, {"fn": "presentPaths", "args": [raw]}]
    )
    assert _plain(json.loads(resolved["ok"])) == _read(case, "resolved.json")
    assert present["ok"] == _read(case, "present.json")


def test_an_export_writes_a_new_key_only_when_it_differs_from_the_default() -> None:
    raw = {
        "polyhedra": [
            {"center": "Si", "ligands": ["O"], "min": 1, "max": 2},
            {"center": "Al", "ligands": ["O"], "min": 1, "max": 2, "hide_covered_bonds": True},
        ],
    }
    bundle = ts_entry("config")
    present, resolved = bundle.run(
        [{"fn": "exportPresent", "args": [raw]}, {"fn": "exportConfigFromDict", "args": [raw]}]
    )
    for data in (json.loads(resolved["ok"]["json"]), json.loads(json.dumps(present["ok"]))):
        first, second = data["polyhedra"]
        assert "hide_covered_bonds" not in first
        assert second["hide_covered_bonds"] is True
        assert "detection" not in data


def test_the_panel_golden_config_exports_to_the_same_text() -> None:
    """The config the panel golden (tests/fixtures/browser/site-panel/steps.json) shows, read back and exported, gives
    the same TOML and JSON text: no default limits, and the rule keys in today's order."""
    steps = json.loads((ROOT / "tests/fixtures/browser/site-panel/steps.json").read_text(encoding="utf-8"))["steps"]
    toml_text, json_text = steps[11]["text"], steps[12]["text"]
    bundle = ts_entry("config")
    (exported,) = bundle.run([{"fn": "exportConfigFromText", "args": ["config.toml", toml_text]}])
    assert exported["ok"]["toml"] == toml_text
    assert exported["ok"]["json"] == json_text
