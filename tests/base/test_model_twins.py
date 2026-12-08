"""Twins of the shared data model: web/src/core/model/{ids,atoms,frames,trajectory}.ts against
src/gemmy/model/.

Every exported interface and object-union alias of those files is classified: it has a Python dataclass twin (under its
own name, or the name in RENAMED), or it is listed in NOT_TWINNED with the reason. A twinned interface's properties,
camelCase mapped to snake_case, must equal the dataclass's field names; FIELDS and PY_ONLY hold the exceptions. A new
interface fails here until it is classified. The TypeScript shapes come from web/test/support/model-shapes.mjs (the
typescript compiler API, run with node); the test is skipped without node.
"""

from __future__ import annotations

import dataclasses
import importlib
import json
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any

import pytest

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "web"
SHAPES_SCRIPT = WEB / "test" / "support" / "model-shapes.mjs"

# The model files (web/src/core/model/<file>.ts) and the Python module that twins each (src/gemmy/model/<module>.py).
MODULES = {
    "ids": "ids",
    "atoms": "atoms",
    "frames": "frames",
    "trajectory": "trajectory",
    "scene": "scene",
    "scene-shapes": "wire",
}

# An interface whose dataclass has another name: (file, interface) -> dataclass name.
RENAMED: dict[tuple[str, str], str] = {
    ("scene-shapes", "Material"): "MaterialStyle",
}

# A property the twin spells differently or lacks: (file, interface, property) -> (python field or None, reason).
FIELDS: dict[tuple[str, str, str], tuple[str | None, str]] = {}

# A dataclass field no TypeScript property feeds: (file, interface, field) -> reason.
PY_ONLY: dict[tuple[str, str, str], str] = {}

# Interfaces with no Python twin, with the reason.
NOT_TWINNED: dict[tuple[str, str], str] = {
    ("trajectory", "TypeSignature"): "a file's type signature, a page-side preset key (interfaces §3: not twinned)",
    ("trajectory", "TypeCensus"): "a page-side census of a file's types (interfaces §3: not twinned)",
    ("trajectory", "TypePreset"): "a type map the page keeps as a preset (interfaces §3: not twinned)",
    ("frames", "TrajectoryFrame"): "a frame as the page's batches carry it; the CLI reads one frame",
    ("frames", "NativeBatch"): "native frames, parse pool to motion worker; the page's read only",
}

# Object-union aliases: the twinned ones name their Python alias; the rest give the reason.
TWINNED_UNIONS: dict[tuple[str, str], str] = {("trajectory", "ReadNote"): "ReadNote"}
NOT_TWINNED_UNIONS: dict[tuple[str, str], str] = {}


def _snake(name: str) -> str:
    return re.sub(r"([A-Z])", lambda match: "_" + match.group(1).lower(), name)


def _node_available() -> bool:
    return shutil.which("node") is not None and (WEB / "node_modules" / "typescript").exists()


pytestmark = pytest.mark.skipif(not _node_available(), reason="node or web/node_modules is missing (cd web && npm ci)")


@pytest.fixture(scope="module")
def shapes() -> dict[str, Any]:
    files = [str(WEB / "src" / "core" / "model" / f"{name}.ts") for name in MODULES]
    result = subprocess.run(
        ["node", str(SHAPES_SCRIPT), *files], cwd=WEB, capture_output=True, text=True, check=False, timeout=120
    )
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)


def _module(file: str) -> Any:
    return importlib.import_module(f"gemmy.model.{MODULES[file]}")


def _dataclass_named(file: str, name: str) -> type | None:
    obj = getattr(_module(file), name, None)
    return obj if dataclasses.is_dataclass(obj) else None


def _interface_keys(shapes: dict[str, Any]) -> list[tuple[str, str]]:
    return [(file, name) for file in MODULES for name in shapes[file]["interfaces"]]


def test_every_exported_interface_is_twinned_or_classified(shapes: dict[str, Any]) -> None:
    unclassified = []
    for file, name in _interface_keys(shapes):
        if (file, name) in NOT_TWINNED:
            assert _dataclass_named(file, name) is None, f"{file}.ts {name} has a twin now: drop it from NOT_TWINNED"
        elif _dataclass_named(file, RENAMED.get((file, name), name)) is None:
            unclassified.append(f"{file}.ts {name}")
    assert unclassified == [], "no Python twin and not in NOT_TWINNED: add the dataclass or classify it"


def test_every_union_alias_is_twinned_or_classified(shapes: dict[str, Any]) -> None:
    for file in MODULES:
        for name in shapes[file]["unions"]:
            key = (file, name)
            assert key in TWINNED_UNIONS or key in NOT_TWINNED_UNIONS, f"{file}.ts {name} is not classified"
            if key in TWINNED_UNIONS:
                assert hasattr(_module(file), TWINNED_UNIONS[key]), f"{file}.ts {name}: no Python alias"


def test_classification_tables_name_real_shapes(shapes: dict[str, Any]) -> None:
    interfaces = set(_interface_keys(shapes))
    for key in [*NOT_TWINNED, *RENAMED, *FIELDS]:
        assert key in interfaces, f"{key} names no exported interface"
    unions = {(file, name) for file in MODULES for name in shapes[file]["unions"]}
    assert set(TWINNED_UNIONS) | set(NOT_TWINNED_UNIONS) == unions


@pytest.mark.parametrize("file", list(MODULES))
def test_twins_have_the_same_fields_as_their_interfaces(file: str, shapes: dict[str, Any]) -> None:
    mismatches = []
    for name, props in shapes[file]["interfaces"].items():
        if (file, name) in NOT_TWINNED:
            continue
        twin = _dataclass_named(file, RENAMED.get((file, name), name))
        if twin is None:
            continue  # test_every_exported_interface_is_twinned_or_classified reports it
        expected = set()
        for prop in props:
            field, _reason = FIELDS.get((file, name, prop), (_snake(prop), ""))
            if field is not None:
                expected.add(field)
        actual = {field.name for field in dataclasses.fields(twin)}
        actual -= {field for (f, n, field) in PY_ONLY if (f, n) == (file, name)}
        if expected != actual:
            mismatches.append(
                f"{name}: only in TypeScript {sorted(expected - actual)}, only in Python {sorted(actual - expected)}"
            )
    assert mismatches == []
