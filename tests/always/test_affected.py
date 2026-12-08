"""The affected-tests selector (scripts/affected.py) and the map it reads (tests/areas.toml).

The selection rules are checked on synthetic changes, with the real map and file list. The coverage tests keep the
map honest: every source and every test file belongs to an area or to the shared list, and every concrete path it names
exists. Adding a file without a row fails here, which is the point.
"""

from __future__ import annotations

import importlib.util
import os
import sys
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("affected", ROOT / "scripts" / "affected.py")
affected = importlib.util.module_from_spec(SPEC)
sys.modules["affected"] = affected  # dataclasses looks the module up by name while it is being built
SPEC.loader.exec_module(affected)

MAP = tomllib.loads((ROOT / "tests" / "areas.toml").read_text(encoding="utf-8"))
AREAS = MAP["area"]
SKIP_DIRS = {
    ".git",
    ".venv",
    ".venv-blender",
    "node_modules",
    "__pycache__",
    ".ruff_cache",
    ".pytest_cache",
    ".hypothesis",
    ".claude",
    "test-results",
    "playwright-report",
    "dist",
    "build",
}
# Layers of the viewer's areas (docs/architecture.md). A TS area may depend only on its own layer or a lower one.
LAYER = {
    "docs": None,
    "base": 0,
    "scan": 1,
    "structure": 2,
    "binary": 2,
    "schemes": 2,
    "compile": 3,
    "rules": 3,
    "trajectory": 4,
    "motion": 4,
    "graph": 0,
    "derived": 5,
    "compiler": 5,
    "camera": 5,
    "playback": 5,
    "page": 5,
    "draw-data": 5,
    "state": 5,
    "scene": 6,
    "render": 6,
    "trace": 7,
    "export": 7,
    "stage": 8,
    "tab": 9,
    "shell": 10,
    "hooks": 11,
    "react": 12,
    "main": 13,
}


def repo_files() -> list[str]:
    """Every file of the repo (not ignored build output or caches), repo-relative and posix."""
    files = []
    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        rel_dir = Path(dirpath).relative_to(ROOT).as_posix()
        if rel_dir == "src/gemmy":
            dirnames[:] = [d for d in dirnames if d != "viewer"]
        for name in filenames:
            files.append(name if rel_dir == "." else f"{rel_dir}/{name}")
    return sorted(files)


FILES = repo_files()


def run(changed: list[str], files: list[str] | None = None) -> affected.Selection:
    return affected.select(changed, FILES if files is None else files, MAP)


def test_a_ui_change_runs_no_scanner_reader_compile_or_parity_test():
    sel = run(["web/src/app/react/overlay.tsx"])
    assert not sel.full
    assert sel.affected == ["main", "react"]
    always = {Path(p).name for p in affected.expand(MAP["always"]["pytest"], FILES)}  # static checks every run includes
    pytest_names = {Path(p).name for p in sel.runs["pytest"]} - always
    assert "test_ui_breakpoints.py" in pytest_names
    for name in pytest_names:
        assert not name.startswith(
            ("test_scan_", "test_reader_", "test_ts_", "test_extxyz", "test_xdatcar", "test_dump")
        ), name
        assert name not in {
            "test_clusters.py",
            "test_compile_stages.py",
            "test_golden.py",
            "test_scene.py",
            "test_far_atoms.py",
        }
    assert sel.runs["e2e"] and all("web/e2e/" in p for p in sel.runs["e2e"])


def test_a_compile_change_runs_compile_and_ui_tests():
    sel = run(["web/src/build/rules/bonds.ts"])
    assert {"compile", "tab", "react", "main"} <= set(sel.affected)
    assert "web/test/tab/viewer-load.test.ts" in sel.runs["vitest"]  # tab
    assert "tests/compile/test_ts_compile.py" in sel.runs["pytest"]  # the TS compile's parity test
    assert "tests/binary/test_ts_chemfiles.py" not in sel.runs["pytest"]  # binary is below compile


def test_a_reader_change_runs_the_python_and_viewer_reader_tests():
    sel = run(["src/gemmy/readers/extxyz.py"])
    assert {"py-readers", "py-compile", "structure", "compile", "tab"} <= set(sel.affected)
    assert "tests/readers/test_extxyz_reader.py" in sel.runs["pytest"]
    assert "tests/readers/test_reader_contract.py" in sel.runs["pytest"]
    assert "tests/structure/test_ts_stages.py" in sel.runs["pytest"]  # the TS structure's parity test
    assert "web/e2e/pdb.spec.ts" in sel.runs["e2e"]  # a loading spec: the shell area reads structures


def test_a_shared_file_runs_the_full_check():
    for path in (
        "scripts/check.sh",
        "src/gemmy/model/wire.py",
        "web/vendor/fastatoms/x.js",
        "tests/conftest.py",
        "web/test/entries/motion.ts",
        "tests/areas.toml",
    ):
        assert run([path]).full, path


def test_an_unknown_file_runs_the_full_check():
    sel = run(["web/src/brand-new.ts"], files=FILES + ["web/src/brand-new.ts"])
    assert sel.full and "brand-new" in sel.reason


def test_a_changed_test_file_selects_itself_and_nothing_else_of_its_runner():
    sel = run(["tests/camera/test_geom.py"])
    assert "tests/camera/test_geom.py" in sel.runs["pytest"]
    assert sel.affected == []  # a test file is not a source: its area is not changed
    sel = run(["web/test/scan/scan.test.ts"])
    assert sel.runs["vitest"] == ["web/test/always/cpu-sets.test.ts", "web/test/scan/scan.test.ts"]


def test_a_docs_change_runs_only_the_always_list():
    sel = run(["docs/testing.md"])
    assert not sel.full
    assert sel.runs["pytest"] == sorted(affected.expand(MAP["always"]["pytest"], FILES))
    assert sel.runs["vitest"] == sorted(affected.expand(MAP["always"]["vitest"], FILES))
    assert sel.runs["e2e"] == []


def test_a_deleted_test_file_is_not_passed_to_the_runner():
    sel = run(["tests/test_gone.py"], files=FILES)
    assert "tests/test_gone.py" not in sel.runs["pytest"]


def test_every_source_file_belongs_to_an_area_or_the_shared_list():
    shared = MAP["shared"]["globs"]
    orphans = []
    for path in FILES:
        if not (
            path.startswith(("web/src/", "src/gemmy/"))
            and path.endswith((".py", ".ts", ".tsx", ".json", ".md", ".css"))
        ):
            continue
        if affected.matches(path, shared):
            continue
        if not any(affected.matches(path, area.get("sources", [])) for area in AREAS.values()):
            orphans.append(path)
    assert not orphans, f"add these to a source list in tests/areas.toml: {orphans}"


def test_every_test_file_is_listed_in_an_area_or_always():
    listed = [g for area in AREAS.values() for runner in ("pytest", "vitest", "e2e") for g in area.get(runner, [])]
    listed += [g for runner in ("pytest", "vitest", "e2e") for g in MAP.get("always", {}).get(runner, [])]
    test_files = [
        p
        for p in FILES
        if (p.startswith("tests/") and p.endswith(".py") and Path(p).name.startswith("test_"))
        or (p.startswith("web/test/") and p.endswith(".test.ts"))
        or (p.startswith("web/e2e/") and p.endswith(".spec.ts"))
    ]
    assert test_files, "no test files found"
    orphans = [p for p in test_files if not any(affected.glob_regex(g).match(p) for g in listed)]
    assert not orphans, f"add these test files to tests/areas.toml: {orphans}"


def test_every_concrete_path_in_the_map_exists():
    missing = []
    for name, area in AREAS.items():
        for runner in ("pytest", "vitest", "e2e"):
            for path in area.get(runner, []):
                if not any(c in path for c in "*?") and path not in FILES:
                    missing.append(f"{name}: {path}")
    for runner in ("pytest", "vitest", "e2e"):
        for path in MAP.get("always", {}).get(runner, []):
            if not any(c in path for c in "*?") and path not in FILES:
                missing.append(f"always: {path}")
    assert not missing, missing


def test_every_dependency_names_an_area_and_the_viewer_depends_only_downward():
    problems = []
    for name, area in AREAS.items():
        for dep in area.get("depends_on", []):
            if dep not in AREAS:
                problems.append(f"{name} -> {dep}: no such area")
            elif name in LAYER and dep in LAYER and LAYER[name] is not None and LAYER[dep] is not None:
                if LAYER[dep] > LAYER[name]:
                    problems.append(f"{name} (layer {LAYER[name]}) depends on {dep} (layer {LAYER[dep]})")
    assert not problems, problems
