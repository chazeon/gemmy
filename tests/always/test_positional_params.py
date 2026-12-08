"""No new function takes more than three positional parameters (docs/plans/phase-4-contract.md §8.6, step 4h).

Two tests, one per language. Each finds every function over three positional parameters and compares it with its
allowlist. A function that is not listed fails (take a context object or a named options object). A listed function
fails when its count grew (take a named object instead), when its count shrank but it still takes more than three
(update its count), and when it no longer offends (remove it). The allowlists only shrink. They are
tests/always/positional_params_ts.txt and positional_params_py.txt, one `<path>::<qualified name> <count>` per line,
where the count is the function's positional parameters when the line was written; paths are relative to web/src
(TypeScript) and src/gemmy (Python).

The TypeScript side is web/test/support/positional-params.mjs, run under node with the TypeScript compiler API, so the
test skips without node (and fails under GEMMY_STRICT=1, as the other node-backed tests do). The Python side is an ast
walk and needs nothing else.
"""

from __future__ import annotations

import ast
import json
import shutil
import subprocess
import unittest
from pathlib import Path

from strict import unavailable

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "web"
WEB_SRC = WEB / "src"
PY_SRC = ROOT / "src" / "gemmy"
HERE = Path(__file__).resolve().parent
TS_SCRIPT = WEB / "test" / "support" / "positional-params.mjs"
TS_ALLOWLIST = HERE / "positional_params_ts.txt"
PY_ALLOWLIST = HERE / "positional_params_py.txt"
MAX_POSITIONAL = 3

NEW_OFFENDER = (
    "{key} takes more than three positional parameters. Take a context object or a named options object instead: "
    "TypeScript `fn({{ frame, ligand, rules }})`, Python keyword-only arguments after `*`."
)
GREW = "{key} grew from {before} to {after} positional parameters; take a named object instead"
SHRANK = "{key} takes {count} positional parameters now; update its count to {count} in the allowlist"
STALE_ENTRY = (
    "{key} no longer takes more than three positional parameters; remove it from the allowlist (the list only shrinks)."
)


def read_allowlist(path: Path) -> dict[str, int]:
    """Each listed function's recorded count, by its `<path>::<qualified name>`."""
    entries = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.strip() and not line.startswith("#"):
            key, count = line.split()
            entries[key] = int(count)
    return entries


def problems(found: dict[str, int], allowlist: dict[str, int]) -> list[str]:
    new = [NEW_OFFENDER.format(key=key) for key in sorted(found.keys() - allowlist.keys())]
    listed = sorted(found.keys() & allowlist.keys())
    grew = [
        GREW.format(key=key, before=allowlist[key], after=found[key]) for key in listed if found[key] > allowlist[key]
    ]
    shrank = [SHRANK.format(key=key, count=found[key]) for key in listed if found[key] < allowlist[key]]
    stale = [STALE_ENTRY.format(key=key) for key in sorted(allowlist.keys() - found.keys())]
    return new + grew + shrank + stale


def typescript_offenders() -> dict[str, int]:
    """Runs the node script from the repository root. Its JSON array of [name, count] pairs is the found set. A
    duplicate name would show here."""
    if shutil.which("node") is None or not (WEB / "node_modules" / "typescript" / "package.json").exists():
        unavailable("node", "web/node_modules/typescript is missing (npm ci --prefix web)")
    result = subprocess.run(["node", str(TS_SCRIPT)], cwd=ROOT, capture_output=True, text=True, check=True, timeout=120)
    pairs = json.loads(result.stdout)
    keys = [key for key, _ in pairs]
    assert len(keys) == len(set(keys)), "two functions share one name; qualify one of them"
    return dict(pairs)


def python_offenders() -> dict[str, int]:
    found = {}
    for path in sorted(PY_SRC.rglob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        for qualified, function, in_class in functions_in(tree):
            count = positional_count(function, in_class)
            if count > MAX_POSITIONAL:
                found[f"{path.relative_to(PY_SRC).as_posix()}::{qualified}"] = count
    return found


def functions_in(node: ast.AST, prefix: tuple[str, ...] = (), in_class: bool = False):
    """(qualified name, function, is directly in a class body) for every def under `node`. Lambdas are not defs."""
    for child in ast.iter_child_nodes(node):
        if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef)):
            names = prefix + (child.name,)
            yield ".".join(names), child, in_class
            yield from functions_in(child, names, False)
        elif isinstance(child, ast.ClassDef):
            yield from functions_in(child, prefix + (child.name,), True)
        else:
            yield from functions_in(child, prefix, in_class)


def positional_count(function: ast.FunctionDef | ast.AsyncFunctionDef, in_class: bool) -> int:
    """Positional-only and regular parameters; a method's `self` or `cls` does not count. *args, keyword-only
    parameters after `*` and **kwargs do not count either."""
    names = [arg.arg for arg in function.args.posonlyargs + function.args.args]
    if in_class and names and names[0] in ("self", "cls"):
        names = names[1:]
    return len(names)


class TestPositionalParams(unittest.TestCase):
    def test_typescript_functions_take_at_most_three_positional_parameters(self) -> None:
        found = typescript_offenders()
        self.assertEqual([], problems(found, read_allowlist(TS_ALLOWLIST)))

    def test_python_functions_take_at_most_three_positional_parameters(self) -> None:
        found = python_offenders()
        self.assertEqual([], problems(found, read_allowlist(PY_ALLOWLIST)))
