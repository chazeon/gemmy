"""Each web/test/entries/<name>.ts belongs to exactly one bundler (ts_bundle for compile-side TypeScript, viewer_bundle
for the pure viewer modules), so a test's entry name says which bundler runs it and the docs can say so. This checks
the names the tests pass to each bundler against the entry files; it needs no node."""

from __future__ import annotations

import re
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TESTS = ROOT / "tests"
ENTRIES = ROOT / "web" / "test" / "entries"
CALL = re.compile(r'\b(ts_entry|viewer_entry)\(\s*"([^"]+)"\s*\)')
BUNDLER_OF = {"ts_entry": "ts_bundle", "viewer_entry": "viewer_bundle"}


def _uses() -> dict[str, dict[str, set[str]]]:
    """Entry name -> bundler -> the test files that name the entry with that bundler."""
    uses: dict[str, dict[str, set[str]]] = defaultdict(lambda: defaultdict(set))
    for path in sorted(TESTS.rglob("*.py")):
        for call, name in CALL.findall(path.read_text(encoding="utf-8")):
            uses[name][BUNDLER_OF[call]].add(path.name)
    return uses


def test_no_entry_is_used_by_both_bundlers():
    overlap = {name: by_bundler for name, by_bundler in _uses().items() if len(by_bundler) > 1}
    details = "; ".join(
        f"{name}: " + ", ".join(f"{bundler} in {sorted(files)}" for bundler, files in by_bundler.items())
        for name, by_bundler in sorted(overlap.items())
    )
    assert not overlap, f"entries named by both bundlers: {details}"


def test_every_named_entry_has_an_entry_file():
    missing = sorted(name for name in _uses() if not (ENTRIES / f"{name}.ts").is_file())
    assert not missing, f"no web/test/entries/<name>.ts for: {missing}"


def test_every_entry_file_is_named_by_a_test():
    entries = {path.stem for path in ENTRIES.glob("*.ts")}
    unused = sorted(entries - set(_uses()))
    assert not unused, f"web/test/entries files that no test names: {unused}"
