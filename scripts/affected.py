#!/usr/bin/env python3
"""Which tests a change needs: the selector behind `scripts/check.sh --affected` (docs/testing.md, "Affected tests").

    uv run python scripts/affected.py [REF]      # REF defaults to release-2

The changes are the files `git diff REF...HEAD` names, plus the uncommitted and untracked ones (or the paths listed in
GEMMY_AFFECTED_CHANGED, for a copy with no history). Their areas come from
tests/areas.toml: an area is affected when it is changed or depends on a changed area (walking up the layers). Stdout is
either the word FULL (a shared file changed, or a file no area owns: the full check runs) or shell assignments for
check.sh, one per runner: AFFECTED_PYTEST, AFFECTED_VITEST, AFFECTED_E2E (space-separated repo-relative paths; an empty
value skips that runner). A human summary goes to stderr.

The core, `select`, is a pure function of the changed paths, the repo's file list and the map, so
tests/always/test_affected.py
checks it without git.
"""

from __future__ import annotations

import os
import re
import shlex
import subprocess
import sys
import tomllib
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MAP = ROOT / "tests" / "areas.toml"
RUNNERS = ("pytest", "vitest", "e2e")


def glob_regex(glob: str) -> re.Pattern[str]:
    """A repo-relative glob as a regular expression: `*` within a segment, `**` across segments, `?` one character."""
    out = ""
    i = 0
    while i < len(glob):
        if glob.startswith("**/", i):
            out += "(?:.*/)?"
            i += 3
        elif glob.startswith("**", i):
            out += ".*"
            i += 2
        elif glob[i] == "*":
            out += "[^/]*"
            i += 1
        elif glob[i] == "?":
            out += "[^/]"
            i += 1
        else:
            out += re.escape(glob[i])
            i += 1
    return re.compile("^" + out + "$")


def matches(path: str, globs: list[str]) -> bool:
    return any(glob_regex(g).match(path) for g in globs)


def closure(area: str, areas: dict[str, dict]) -> set[str]:
    """The area and every area it depends on, directly or through others."""
    seen = {area}
    todo = [area]
    while todo:
        for dep in areas[todo.pop()].get("depends_on", []):
            if dep not in seen:
                seen.add(dep)
                todo.append(dep)
    return seen


@dataclass
class Selection:
    full: bool = False
    reason: str = ""
    affected: list[str] = field(default_factory=list)
    changed_areas: list[str] = field(default_factory=list)
    runs: dict[str, list[str]] = field(default_factory=lambda: {runner: [] for runner in RUNNERS})
    why: list[str] = field(default_factory=list)


def expand(patterns: list[str], files: list[str]) -> set[str]:
    """The repo files a list of globs names (a concrete path names itself when it is a file)."""
    regexes = [glob_regex(p) for p in patterns]
    return {f for f in files if any(r.match(f) for r in regexes)}


def select(changed: list[str], files: list[str], amap: dict) -> Selection:
    """The tests a set of changed paths needs. `files` is every repo file, so a glob can expand."""
    areas: dict[str, dict] = amap["area"]
    shared: list[str] = amap["shared"]["globs"]
    always: dict[str, list[str]] = amap.get("always", {})
    test_globs = {runner: [g for area in areas.values() for g in area.get(runner, [])] for runner in RUNNERS}
    sel = Selection()
    changed_areas: set[str] = set()
    picked: dict[str, set[str]] = {runner: set() for runner in RUNNERS}
    for path in sorted(set(changed)):
        if matches(path, shared):
            return Selection(full=True, reason=f"{path} is shared")
        owners = [name for name, area in areas.items() if matches(path, area.get("sources", []))]
        in_test = [runner for runner in RUNNERS if matches(path, test_globs[runner] + always.get(runner, []))]
        if not owners and not in_test:
            return Selection(full=True, reason=f"{path} belongs to no area (add it to tests/areas.toml)")
        if owners:
            changed_areas.update(owners)
            sel.why.append(f"{path} -> {', '.join(owners)}")
        # A changed test file runs in its own runner, whatever its area: it is always in the list.
        for runner in in_test:
            if path in files:
                picked[runner].add(path)
    sel.affected = sorted(name for name in areas if closure(name, areas) & changed_areas)
    sel.changed_areas = sorted(changed_areas)
    for name in sel.affected:
        for runner in RUNNERS:
            picked[runner] |= expand(areas[name].get(runner, []), files)
    for runner in RUNNERS:
        picked[runner] |= expand(always.get(runner, []), files)
    sel.runs = {runner: sorted(picked[runner]) for runner in RUNNERS}
    return sel


def git_lines(*args: str) -> list[str]:
    out = subprocess.run(["git", "-C", str(ROOT), *args], capture_output=True, text=True, check=True).stdout
    return [line for line in out.splitlines() if line]


def changed_paths(ref: str) -> set[str]:
    """The changed paths: from GEMMY_AFFECTED_CHANGED (a file of paths, one per line) when it is set, for a copy of the
    tree that has no history (the desktop's), else from git."""
    listed = os.environ.get("GEMMY_AFFECTED_CHANGED")
    if listed:
        return {line.strip() for line in Path(listed).read_text(encoding="utf-8").splitlines() if line.strip()}
    try:
        changed = set(git_lines("diff", "--name-only", f"{ref}...HEAD"))
    except subprocess.CalledProcessError:
        sys.exit(
            f"affected: cannot diff against {ref}: this checkout has no history for it (set "
            "GEMMY_AFFECTED_CHANGED to a file of changed paths, or pass the ref that exists here)"
        )
    changed |= set(git_lines("diff", "--name-only", "HEAD"))
    changed |= set(git_lines("ls-files", "--others", "--exclude-standard"))
    return changed


def main(argv: list[str]) -> int:
    ref = argv[1] if len(argv) > 1 else "release-2"
    amap = tomllib.loads(MAP.read_text(encoding="utf-8"))
    changed = changed_paths(ref)
    files = git_lines("ls-files", "--cached", "--others", "--exclude-standard")
    sel = select(sorted(changed), files, amap)
    if sel.full:
        print(f"affected: FULL ({sel.reason})", file=sys.stderr)
        print("FULL")
        return 0
    print(f"affected: changed areas {', '.join(sel.changed_areas) or 'none'}", file=sys.stderr)
    print(f"affected: areas run {', '.join(sel.affected) or 'none'}", file=sys.stderr)
    for line in sel.why:
        print(f"affected:   {line}", file=sys.stderr)
    counts = ", ".join(f"{runner} {len(sel.runs[runner])}" for runner in RUNNERS)
    print(f"affected: tests selected: {counts}", file=sys.stderr)
    print(f"AFFECTED_PYTEST={shlex.quote(' '.join(sel.runs['pytest']))}")
    print(f"AFFECTED_VITEST={shlex.quote(' '.join(sel.runs['vitest']))}")
    print(f"AFFECTED_E2E={shlex.quote(' '.join(sel.runs['e2e']))}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
