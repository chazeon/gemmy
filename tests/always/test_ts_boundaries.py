"""Import and reference boundaries of the TypeScript compile side, checked from the source text: web/src/read/structure
(the reader), web/src/build/compile, web/src/build/rules, web/src/build/schemes (the stages) and the vendored fastatoms
under web/vendor.
Python's twin is tests/always/test_import_boundaries.py. Over all of web/src it also enforces the layer table of
docs/architecture.md (no import, type-only included, of a higher layer) and that no modules form a cycle. Its "Public
modules" section declares what another area may import; the exceptions there are the work list and only shrink.

Edit RULES when modules move. Paths in a rule are relative to web/ (so "src/app/react" names the directory and
"src/read/structure/fastatoms.ts" a file). Every import is first canonicalized (its path resolved against the importing
file, the extension and a trailing index dropped), so "../../read/structure/fastatoms" and
"../../read/structure/fastatoms.ts" are the
same target, and an alias "@/x" is "src/x". A bare name is a package.
"""

from __future__ import annotations

import fnmatch
import functools
import os
import re
import unittest
from dataclasses import dataclass
from pathlib import Path

WEB = Path(__file__).resolve().parents[2] / "web"
ARCHITECTURE = Path(__file__).resolve().parents[2] / "docs" / "architecture.md"

# Statements that import or re-export, found over the whole file so a statement may span lines and need no semicolon:
# `import ... from "x"`, `export ... from "x"` (the clause holds no quote, parenthesis or equals sign, so it cannot run
# into another statement), `import "x"`, `import("x")` and `require("x")`. The dynamic forms also take a backtick
# literal; a template with `${` computes its path, so it is not a literal and is left out.
IMPORT_RE = re.compile(
    r"\b(?:import|export)\b(?:\s+type)?\s*(?:[\w$*{},\s]*?\bfrom\s*)?[\"']([^\"'\n]+)[\"']"
    r"|\bimport\s*\(\s*(?:[\"']([^\"'\n]+)[\"']|`((?:(?!\$\{)[^`\n])+)`)\s*\)"
    r"|\brequire\s*\(\s*(?:[\"']([^\"'\n]+)[\"']|`((?:(?!\$\{)[^`\n])+)`)\s*\)"
)
# Comments are not code: a note that mentions an import or a DOM global does not count.
BLOCK_COMMENT_RE = re.compile(r"/\*[\s\S]*?\*/")
LINE_COMMENT_RE = re.compile(r"//[^\n]*")
DOM_NAMES = r"(?:document|window|navigator|localStorage|sessionStorage|location)"
# A DOM global used as a name: `document.`, `window?.`, `localStorage[`. A property of an object (`frame.location`) is
# not a global, so the name must not follow a dot or a word character. The same names reached through `globalThis`
# (or `self`) count too: `globalThis.document`, `globalThis?.window`, `globalThis["window"]`.
DOM_REF_RE = re.compile(
    rf"(?<![\w.$])({DOM_NAMES})\s*[.?\[]"
    rf"|\b(?:globalThis|self)\s*(?:\?\.\s*|\.\s*|\[\s*[\"']\s*)({DOM_NAMES})\b"
)

DOM_REFS = frozenset({DOM_REF_RE.pattern})
# The worker globals: a file that runs in a worker as well as in node names none of them, so the pure code stays
# host-free.
WORKER_REFS = frozenset({r"\b(?:postMessage|onmessage|importScripts)\b", r"\bself\s*\."})
PURE = (
    "src/read/structure/**/*.ts",
    "src/build/compile/**/*.ts",
    "src/build/rules/**/*.ts",
    "src/build/schemes/**/*.ts",
)
# Every TypeScript file of the page and its tests, including the ones a rule does not name.
ALL_SOURCE = "src/**/*.ts", "src/**/*.tsx", "test/**/*.ts"
# .d.ts comes first so that a declaration file loses both suffixes (globals.d.ts is the module "globals").
EXTENSIONS = (".d.ts", ".ts", ".tsx", ".mts", ".cts", ".js", ".mjs", ".cjs", ".json")
# The entry level: main.ts and the ambient declarations (globals.d.ts, keyed "globals"). They sit at the root, above
# every band, and their area names are the layer table's row for the entry level.
ROOT_AREAS = frozenset({"main.ts", "globals.ts"})


@dataclass(frozen=True)
class Rule:
    patterns: tuple[str, ...]  # globs relative to web/
    forbidden_packages: frozenset[str] = frozenset()  # bare imports: "react" also covers "react/jsx-runtime"
    forbidden_paths: frozenset[str] = frozenset()  # canonical imports: a directory covers everything under it
    forbidden_refs: frozenset[str] = frozenset()  # regular expressions over the code (comments removed)
    exempt: frozenset[str] = frozenset()  # globs (web-relative) of the files the rule does not apply to
    allowed_paths: frozenset[str] = frozenset()  # when set, every import (a package too) must fall under one of these


RULES = (
    # No DOM, no three, no React, no worker globals: the reader and the stages run in node and under the page's tests.
    Rule(
        PURE,
        forbidden_packages=frozenset({"three", "react", "react-dom"}),
        forbidden_paths=frozenset({"src/app/react", "src/app/stage", "src/app/tab", "src/app/shell"}),
        forbidden_refs=DOM_REFS | WORKER_REFS,
    ),
    # Only the reader imports the vendored fastatoms, everywhere in the page and its tests: structure/fastatoms.ts (the
    # wasm setup and the content guess), the fastatoms decoder of a trajectory's batches (decode/fastatoms.ts, and the
    # files it is split into that touch fastatoms' types or its read: dump.ts, fill.ts, read-frames.ts) and neighbors.ts
    # (the unit cell and its neighbor pairs). web/src/build/compiler/ (the compiler entry) reaches fastatoms through
    # those
    # files.
    Rule(
        ALL_SOURCE,
        forbidden_paths=frozenset({"vendor/fastatoms"}),
        exempt=frozenset(
            {
                "src/read/structure/fastatoms.ts",
                "src/read/structure/neighbors.ts",
                "src/read/structure/decode/fastatoms.ts",
                "src/read/structure/decode/dump.ts",
                "src/read/structure/decode/fill.ts",
                "src/read/structure/decode/read-frames.ts",
            }
        ),
    ),
    # Only the Tweakpane files draw with Tweakpane: the adapter, and the plugins it registers (tweakpane-*.ts in the
    # style panel). The section descriptions (react/style-panel/pane-model.ts) are plain data, so the panel's library
    # can change in those files alone.
    Rule(
        ALL_SOURCE,
        forbidden_packages=frozenset({"tweakpane", "@tweakpane/plugin-essentials", "@tweakpane/core"}),
        exempt=frozenset({"src/app/react/style-panel/tweakpane-*.ts"}),
    ),
    # The data model (model/) is the bottom layer: its files import the model alone, no package, no other folder.
    Rule(
        ("src/core/model/**/*.ts",),
        allowed_paths=frozenset({"src/core/model"}),
        exempt=frozenset({"src/core/model/scene-version.ts"}),
    ),
    # The schema version is the one file the Python side and the page both read (src/gemmy/scene_version.json), so
    # scene-version.ts is the one model file that imports outside model/.
    Rule(
        ("src/core/model/scene-version.ts",),
        allowed_paths=frozenset({"src/core/model", "../src/gemmy/scene_version"}),
    ),
    # The stages take a NeighborSource (structure.ts), never the wasm reader itself.
    Rule(
        ("src/build/compile/**/*.ts", "src/build/rules/**/*.ts"),
        forbidden_paths=frozenset({"src/read/structure/fastatoms"}),
    ),
    # The static config (config/) imports nothing from the compile or the rule book: the config is the input they read.
    Rule(
        ("src/build/config/**/*.ts",),
        forbidden_paths=frozenset({"src/build/compile", "src/build/rules"}),
    ),
    # The motion worker's files (motion/) run in a dedicated worker: it has self and postMessage, not document or
    # window, so they name no DOM global, and no page code (React, three, the UI, the page's scene code) loads in it.
    # DOM_REFS also bans navigator and location, which keeps these files usable under node. The page's side
    # (scene/motion-client.ts) is not named here, since it runs on the page.
    Rule(
        ("src/build/motion/**/*.ts",),
        forbidden_packages=frozenset({"three", "react", "react-dom"}),
        forbidden_paths=frozenset({"src/app/react", "src/app/stage", "src/app/tab", "src/app/shell", "src/view/scene"}),
        forbidden_refs=DOM_REFS,
    ),
)


def code_of(text: str) -> str:
    return LINE_COMMENT_RE.sub("", BLOCK_COMMENT_RE.sub("", text))


def imports_of(text: str) -> list[str]:
    return [next(group for group in match.groups() if group) for match in IMPORT_RE.finditer(code_of(text))]


def canonical(spec: str, importer: Path) -> str:
    """The import as a path relative to web/, without its extension or a trailing index (or the bare package name)."""
    if spec.startswith("."):
        path = os.path.relpath(os.path.normpath(importer.parent / spec), WEB).replace(os.sep, "/")
    elif spec.startswith("@/"):
        path = f"src/{spec[2:]}"
    else:
        return spec
    for extension in EXTENSIONS:
        if path.endswith(extension):
            path = path[: -len(extension)]
            break
    if path.endswith("/index"):
        path = path[: -len("/index")]
    return path


def glob_matches(relative: str, pattern: str) -> bool:
    """Whether a web-relative path matches a glob: `*` within one directory, `**/` any number of them."""
    regex = re.escape(pattern).replace(r"\*\*/", "(?:.*/)?").replace(r"\*", "[^/]*")
    return re.fullmatch(regex, relative) is not None


def _under(path: str, prefix: str) -> bool:
    return path == prefix or path.startswith(prefix + "/")


def violations_in(importer: Path, text: str, rules: tuple[Rule, ...]) -> list[str]:
    """The rule breaches of one file: its imports and references, checked against each rule that covers it."""
    relative = os.path.relpath(importer, WEB).replace(os.sep, "/")
    found: list[str] = []
    specs = imports_of(text)
    refs = code_of(text)
    for rule in rules:
        if any(glob_matches(relative, p) for p in rule.exempt):
            continue
        if not any(glob_matches(relative, p) for p in rule.patterns):
            continue
        for spec in specs:
            target = canonical(spec, importer)
            if rule.allowed_paths:
                local = spec.startswith(".") or spec.startswith("@/")
                hit = not (local and any(_under(target, prefix) for prefix in rule.allowed_paths))
            elif spec.startswith(".") or spec.startswith("@/"):
                hit = any(_under(target, prefix) for prefix in rule.forbidden_paths)
            else:
                hit = any(_under(spec, package) for package in rule.forbidden_packages)
                hit = hit or any(_under(target, prefix) for prefix in rule.forbidden_paths)
            if hit:
                found.append(f"{relative}: imports {spec}")
        for pattern in rule.forbidden_refs:
            for match in re.finditer(pattern, refs):
                found.append(f"{relative}: references {match.group(0)}")
    return found


def cross_area_relative_imports(importer: Path, text: str) -> list[str]:
    """The relative imports of one web/src file that reach another area (a folder under src, or a root file such as
    src/view/state.ts). Such an import is written with the "@/" alias; a relative import stays inside its own area."""
    relative = os.path.relpath(importer, WEB).replace(os.sep, "/")
    found: list[str] = []
    for spec in imports_of(text):
        if not spec.startswith("."):
            continue
        target = canonical(spec, importer)
        if not target.startswith("src/"):
            continue  # outside web/src (the vendored fastatoms): not an area
        if area_of_key(target) != area_of(relative):
            found.append(f"{relative}: imports {spec}")
    return found


def bare_src_imports(importer: Path, text: str) -> list[str]:
    """The imports written as a bare path under src/, which web/tsconfig.json's baseUrl resolves. The graph reads the
    "@/" alias and relative paths only, so such an import would pass unseen: the code spells it "@/" instead."""
    relative = os.path.relpath(importer, WEB).replace(os.sep, "/")
    return [f"{relative}: imports {spec}" for spec in imports_of(text) if spec.startswith("src/")]


# "Public modules" of docs/architecture.md: the table declares what another area may import, the exceptions list names
# the cross-area edges that still reach a module no row lists. main.ts is the composition root and may import anything.
COMPOSITION_ROOTS = ROOT_AREAS
PUBLIC_ROW_RE = re.compile(r"^\| `([^`]+)` \| ([^|]+)\|", re.MULTILINE)
EXCEPTION_RE = re.compile(r"^- `([^`]+)` -> `([^`]+)`$", re.MULTILINE)


def module_key(relative: str) -> str:
    """A web-relative path without its extension or a trailing index: the name an import resolves to."""
    for extension in EXTENSIONS:
        if relative.endswith(extension):
            relative = relative[: -len(extension)]
            break
    return relative[: -len("/index")] if relative.endswith("/index") else relative


def area_of_key(key: str) -> str:
    """The area of a module key: its folder in its band, or a file's name with .ts when the file sits directly in
    its band (config.ts is not config/), or a root file's name with .ts (main.ts). The names are the band table's."""
    parts = key.split("/")
    if len(parts) == 2:
        return parts[1] + ".ts"
    seg = parts[2]
    if len(parts) > 3 or seg in names_in_band(parts[1]):
        return seg
    return seg + ".ts"


def name_in_area(key: str) -> str:
    """The module's name in its area: the path below the area's folder, "" for a file that is the area itself."""
    parts = key.split("/")
    return "/".join(parts[3:]) if len(parts) > 3 else ""


def public_section() -> str:
    text = ARCHITECTURE.read_text(encoding="utf-8")
    start = text.index("## Public modules")
    end = text.find("\n## ", start + 1)
    return text[start : len(text) if end == -1 else end]


def declared_public() -> dict[str, tuple[str, ...]]:
    """area -> the glob names of its public modules, read from the table: `all` is "*", `none` no name."""
    declared: dict[str, tuple[str, ...]] = {}
    for row in PUBLIC_ROW_RE.finditer(public_section()):
        cell = row.group(2).strip()
        declared[row.group(1)] = ("*",) if cell == "all" else tuple(re.findall(r"`([^`]+)`", cell))
    return declared


def exception_edges() -> list[tuple[str, str]]:
    """(importer, imported) module keys of the exceptions list, one per line of the section's last part."""
    section = public_section()
    tail = section[section.index("### Exceptions") :]
    return [(module_key("src/" + a), module_key("src/" + b)) for a, b in EXCEPTION_RE.findall(tail)]


def is_public(key: str, declared: dict[str, tuple[str, ...]]) -> bool:
    return any(fnmatch.fnmatchcase(name_in_area(key), p) for p in declared.get(area_of_key(key), ()))


def cross_area_edges(texts: dict[str, str]) -> set[tuple[str, str]]:
    """(importer, imported) module keys of each web/src import that crosses an area, but not from a composition root."""
    edges: set[tuple[str, str]] = set()
    for relative, text in texts.items():
        importer = module_key(relative)
        if area_of_key(importer) in COMPOSITION_ROOTS:
            continue
        for spec in imports_of(text):
            if not (spec.startswith(".") or spec.startswith("@/")):
                continue
            target = canonical(spec, WEB / relative)
            if target.startswith("src/") and area_of_key(target) != area_of_key(importer):
                edges.add((importer, target))
    return edges


def public_breaches(
    edges: set[tuple[str, str]], declared: dict[str, tuple[str, ...]], exceptions: set[tuple[str, str]]
) -> tuple[list[str], list[str]]:
    """The edges that reach a module neither public nor excepted, and the exceptions that no edge needs any more."""
    needed = {(importer, imported) for importer, imported in edges if not is_public(imported, declared)}
    breaches = sorted(f"{importer} imports {imported}" for importer, imported in needed - exceptions)
    stale = sorted(f"{importer} -> {imported}" for importer, imported in exceptions - needed)
    return breaches, stale


def declaration_problems(declared: dict[str, tuple[str, ...]], texts: dict[str, str]) -> list[str]:
    """Areas with no row, rows for no area, and names that match no module of their area."""
    keys = [module_key(relative) for relative in texts]
    areas = {area_of_key(key) for key in keys}
    problems = [f"no row for area {area}" for area in sorted(areas - declared.keys())]
    problems += [f"row for no area: {area}" for area in sorted(declared.keys() - areas)]
    for area, names in declared.items():
        in_area = [name_in_area(key) for key in keys if area_of_key(key) == area]
        for name in names:
            if not any(fnmatch.fnmatchcase(module, name) for module in in_area):
                problems.append(f"{area}: `{name}` matches no module")
    return problems


def layers() -> dict[str, int]:
    """The layer table of docs/architecture.md: area -> layer. A name ending in `.ts` is a file directly in
    web/src, any other name is a folder there."""
    found: dict[str, int] = {}
    for row in re.finditer(r"^\| (\d+) \| ([^|]+) \|", ARCHITECTURE.read_text(encoding="utf-8"), re.MULTILINE):
        for name in re.findall(r"`([^`]+)`", row.group(2)):
            assert name not in found, f"{name} is in the layer table twice"
            found[name] = int(row.group(1))
    return found


@functools.cache
def bands() -> dict[str, str]:
    """area -> band, read from the "Bands" table of docs/architecture.md. The table's areas are the names of the
    layer table; a file directly in a band keeps its extension in the name (config.ts), a folder has none (config)."""
    text = ARCHITECTURE.read_text(encoding="utf-8")
    start = text.index("### Bands")
    end = text.find("\n## ", start)
    end = len(text) if end == -1 else end
    found: dict[str, str] = {}
    for row in BAND_ROW_RE.finditer(text[start:end]):
        for name in re.findall(r"`([^`]+)`", row.group(2)):
            assert name not in found, f"{name} is in the band table twice"
            found[name] = row.group(1)
    return found


BAND_ROW_RE = re.compile(r"^\| `(core|read|build|view|app)` \| ([^|]+)\|", re.MULTILINE)
# The bands from the bottom up: an area may import its own band and the ones before it. main.ts (the composition
# root) sits above them all and is the only file in the root band.
BAND_RANK = {"core": 0, "read": 1, "build": 2, "view": 3, "app": 4, "root": 5}


def band_of(area: str) -> str:
    return "root" if area in ROOT_AREAS else bands()[area]


def names_in_band(band: str) -> set[str]:
    return {name for name, owner in bands().items() if owner == band}


def area_of(relative: str) -> str:
    """The area of a web-relative source path (see area_of_key)."""
    return area_of_key(module_key(relative))


def module_graph(texts: dict[str, str]) -> dict[str, set[str]]:
    """module -> the modules it imports, for web-relative paths (with extension) mapped to their source text. Imports of
    packages and of files outside the given modules (the vendored fastatoms) are left out; type-only imports count."""
    by_canonical: dict[str, str] = {}
    for relative in texts:
        stem = relative
        for extension in EXTENSIONS:
            if stem.endswith(extension):
                stem = stem[: -len(extension)]
                break
        by_canonical[stem] = relative
        if stem.endswith("/index"):
            by_canonical[stem[: -len("/index")]] = relative
    graph: dict[str, set[str]] = {}
    for relative, text in texts.items():
        importer = WEB / relative
        graph[relative] = {
            by_canonical[target]
            for spec in imports_of(text)
            if (spec.startswith(".") or spec.startswith("@/"))
            for target in [canonical(spec, importer)]
            if target in by_canonical and by_canonical[target] != relative
        }
    return graph


def layer_name(area: str) -> str:
    """The layer table's name for an area: the entry level's files share main.ts's row."""
    return "main.ts" if area in ROOT_AREAS else area


def upward_imports(graph: dict[str, set[str]], layer_of: dict[str, int]) -> list[str]:
    found = []
    for importer, targets in sorted(graph.items()):
        for target in sorted(targets):
            low, high = layer_of[layer_name(area_of(importer))], layer_of[layer_name(area_of(target))]
            if high > low:
                found.append(f"{importer} (layer {low}) imports {target} (layer {high})")
    return found


def upward_bands(graph: dict[str, set[str]]) -> list[str]:
    """The imports that reach a later band: a module may import its own band and the bands before it."""
    found = []
    for importer, targets in sorted(graph.items()):
        for target in sorted(targets):
            low, high = BAND_RANK[band_of(area_of(importer))], BAND_RANK[band_of(area_of(target))]
            if high > low:
                found.append(f"{importer} ({band_of(area_of(importer))}) imports {target} ({band_of(area_of(target))})")
    return found


def cycles_in(graph: dict[str, set[str]]) -> list[list[str]]:
    """The strongly connected components of more than one module (Tarjan, iterative)."""
    index: dict[str, int] = {}
    low: dict[str, int] = {}
    on_stack: set[str] = set()
    stack: list[str] = []
    found: list[list[str]] = []
    for root in sorted(graph):
        if root in index:
            continue
        work = [(root, iter(sorted(graph[root])))]
        index[root] = low[root] = len(index)
        stack.append(root)
        on_stack.add(root)
        while work:
            node, targets = work[-1]
            for target in targets:
                if target not in index:
                    index[target] = low[target] = len(index)
                    stack.append(target)
                    on_stack.add(target)
                    work.append((target, iter(sorted(graph[target]))))
                    break
                if target in on_stack:
                    low[node] = min(low[node], index[target])
            else:
                work.pop()
                if work:
                    parent = work[-1][0]
                    low[parent] = min(low[parent], low[node])
                if low[node] == index[node]:
                    component = []
                    while True:
                        member = stack.pop()
                        on_stack.discard(member)
                        component.append(member)
                        if member == node:
                            break
                    if len(component) > 1:
                        found.append(sorted(component))
    return found


def source_modules() -> dict[str, str]:
    """Every .ts and .tsx file under web/src, by web-relative path: the modules the page's areas are made of."""
    return {
        os.path.relpath(path, WEB).replace(os.sep, "/"): path.read_text(encoding="utf-8")
        for pattern in ("src/**/*.ts", "src/**/*.tsx")
        for path in WEB.glob(pattern)
        if not path.name.endswith(".d.ts")
    }


def graph_modules() -> dict[str, str]:
    """The nodes of the import graph: source_modules() plus the declaration files and the JSON modules under web/src.
    A declaration file (globals.d.ts) and a JSON module can be imported, so an upward import of either is a breach."""
    found = dict(source_modules())
    for pattern in ("src/**/*.d.ts", "src/**/*.json"):
        for path in WEB.glob(pattern):
            found[os.path.relpath(path, WEB).replace(os.sep, "/")] = path.read_text(encoding="utf-8")
    return found


def source_files() -> list[Path]:
    files: set[Path] = set()
    for pattern in ALL_SOURCE:
        files.update(WEB.glob(pattern))
    return sorted(files)


# An exported function: `export function name(` or `export const name = (...) =>` (arrow, optionally async).
EXPORTED_FUNCTION_RE = re.compile(
    r"^export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)"
    r"|^export\s+const\s+([A-Za-z_$][\w$]*)\s*(?::[^=]*)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]*)?=>",
    re.MULTILINE,
)
IDENTIFIER_RE = re.compile(r"[A-Za-z_$][\w$]*")


def exported_names(text: str) -> list[str]:
    return [next(group for group in match.groups() if group) for match in EXPORTED_FUNCTION_RE.finditer(text)]


def unreferenced_exports() -> list[str]:
    """Every exported function of web/src that no other file names: a file under web/src, web/test or web/e2e, or a
    Python test under tests/ (the parity bundles call the entries by name). Test seams stay; exports nothing uses go."""
    corpus = dict(source_modules())
    for pattern in ("test/**/*.ts", "e2e/**/*.ts"):
        for path in WEB.glob(pattern):
            corpus[os.path.relpath(path, WEB).replace(os.sep, "/")] = path.read_text(encoding="utf-8")
    for path in (WEB.parent / "tests").rglob("*.py"):
        corpus[os.path.relpath(path, WEB.parent).replace(os.sep, "/")] = path.read_text(encoding="utf-8")
    users: dict[str, set[str]] = {}
    for path, text in corpus.items():
        for word in set(IDENTIFIER_RE.findall(text)):
            users.setdefault(word, set()).add(path)
    missing: list[str] = []
    for relative, text in source_modules().items():
        for name in exported_names(text):
            if not users.get(name, set()) - {relative}:
                missing.append(f"{relative}: {name}")
    return missing


class TestTsBoundaries(unittest.TestCase):
    def test_no_import_is_a_bare_src_path(self) -> None:
        found: list[str] = []
        for path in source_files():
            found += bare_src_imports(path, path.read_text(encoding="utf-8"))
        self.assertEqual(found, [], "imports spelled as a bare src/ path: use the @/ alias")

    def test_every_export_is_used(self) -> None:
        self.assertEqual(unreferenced_exports(), [], "exported functions that no other file names")

    def test_rules_cover_existing_files(self) -> None:
        for rule in RULES:
            for pattern in rule.patterns:
                self.assertTrue(list(WEB.glob(pattern)), f"rule pattern matches nothing: {pattern}")

    def test_boundaries(self) -> None:
        violations: list[str] = []
        for path in source_files():
            violations += violations_in(path, path.read_text(encoding="utf-8"), RULES)
        self.assertEqual(violations, [])

    def test_every_area_has_a_layer(self) -> None:
        layer_of = layers()
        areas = {area_of(relative) for relative in source_modules()}
        self.assertEqual(sorted(areas - set(layer_of)), [], "areas missing from the layer table")
        self.assertEqual(sorted(set(layer_of) - areas), [], "layer table names that are no area")

    def test_no_module_imports_a_higher_layer(self) -> None:
        # Type-only imports count: a type from a higher layer is still a dependency on it.
        self.assertEqual(upward_imports(module_graph(graph_modules()), layers()), [])

    def test_no_module_cycle(self) -> None:
        self.assertEqual(cycles_in(module_graph(graph_modules())), [])

    def test_every_module_sits_in_its_band_folder(self) -> None:
        # The band table is the one place a band is named: a module under src/<band>/ belongs to that band's areas.
        band_names = set(bands())
        areas = {area_of(relative) for relative in source_modules()}
        self.assertEqual(sorted(areas - band_names - {"main.ts"}), [], "areas missing from the band table")
        self.assertEqual(sorted(band_names - areas), [], "band table names that are no area")
        for relative in source_modules():
            if relative.split("/")[1] != "main.ts":
                band = band_of(area_of(relative))
                self.assertEqual(relative.split("/")[1], band, f"{relative} is not in its band's folder")

    def test_no_module_imports_a_later_band(self) -> None:
        self.assertEqual(upward_bands(module_graph(graph_modules())), [])

    def test_the_band_check_finds_an_import_of_a_later_band(self) -> None:
        texts = {
            "src/core/geom/a.ts": 'import { p } from "@/app/react/panel";\n',
            "src/app/react/panel.ts": 'import { a } from "@/core/geom/a";\n',
            "src/read/structure/d.ts": 'import { a } from "@/core/geom/a";\n',
        }
        self.assertEqual(
            upward_bands(module_graph(texts)),
            ["src/core/geom/a.ts (core) imports src/app/react/panel.ts (app)"],
        )
        self.assertEqual(band_of("config.ts"), "core")
        self.assertEqual(band_of("globals.ts"), "root")  # the area of globals.d.ts
        self.assertEqual(band_of("config"), "build")
        self.assertEqual(band_of("main.ts"), "root")

    def test_the_band_check_sees_json_modules_and_declaration_files(self) -> None:
        texts = {
            "src/core/geom/a.ts": 'import data from "@/read/structure/covalent-radii.json";\n',
            "src/core/geom/b.ts": 'import type { C } from "@/globals";\n',
            "src/globals.d.ts": 'declare const k: import("@/build/compiler/entry").CompilerApi;\n',
            "src/read/structure/covalent-radii.json": "{}",
        }
        self.assertEqual(
            upward_bands(module_graph(texts)),
            [
                "src/core/geom/a.ts (core) imports src/read/structure/covalent-radii.json (read)",
                "src/core/geom/b.ts (core) imports src/globals.d.ts (root)",
            ],
        )

    def test_the_bare_src_check_finds_a_baseurl_import(self) -> None:
        importer = WEB / "src" / "app" / "shell" / "x.ts"
        self.assertEqual(
            bare_src_imports(importer, 'import { l } from "src/view/page/layout-modes";\n'),
            ["src/app/shell/x.ts: imports src/view/page/layout-modes"],
        )
        self.assertEqual(bare_src_imports(importer, 'import { l } from "@/view/page/layout-modes";\n'), [])

    def test_the_layer_check_finds_an_upward_import_a_type_import_and_a_cycle(self) -> None:
        texts = {
            "src/core/geom/a.ts": 'import type { T } from "@/app/react/b";\n',
            "src/app/react/b.ts": 'import { c } from "./c";\n',
            "src/app/react/c.ts": 'export { b } from "./b";\n',
            "src/read/structure/d.ts": 'import { a } from "@/core/geom/a";\nimport { x } from "three";\n',
        }
        graph = module_graph(texts)
        layer_of = {"geom": 0, "react": 8, "structure": 2}
        self.assertEqual(
            upward_imports(graph, layer_of), ["src/core/geom/a.ts (layer 0) imports src/app/react/b.ts (layer 8)"]
        )
        self.assertEqual(cycles_in(graph), [["src/app/react/b.ts", "src/app/react/c.ts"]])
        self.assertEqual(cycles_in({"a": {"b"}, "b": set()}), [])

    def test_checker_detects_violations(self) -> None:
        importer = WEB / "src" / "read" / "structure" / "sample.ts"
        text = (
            'import { x } from "three";\n'
            "import {\n  y,\n} from '@/app/react/overlay';\n"
            'export * from "../../../vendor/fastatoms/index.js";\n'
            '// import z from "react";\n'
            "const cell = document.body;\n"
            'const later = window.location; // from "three"\n'
            "const nav = navigator.userAgent;\n"
            'const store = localStorage["key"];\n'
            "const here = frame.location.href; // document.body\n"
            "const note = 1; // window.open\n"
        )
        found = violations_in(importer, text, RULES)
        self.assertIn("src/read/structure/sample.ts: imports three", found)
        self.assertIn("src/read/structure/sample.ts: imports @/app/react/overlay", found)
        self.assertIn("src/read/structure/sample.ts: imports ../../../vendor/fastatoms/index.js", found)
        self.assertNotIn("src/read/structure/sample.ts: imports react", found)
        self.assertIn("src/read/structure/sample.ts: references document.", found)
        self.assertIn("src/read/structure/sample.ts: references window.", found)
        self.assertIn("src/read/structure/sample.ts: references navigator.", found)
        self.assertIn("src/read/structure/sample.ts: references localStorage[", found)
        self.assertEqual(len(found), 7)  # the property `frame.location` and the trailing comments are not references

    def test_only_the_style_panels_tweakpane_files_import_tweakpane(self) -> None:
        panel_plugin = WEB / "src" / "app" / "react" / "style-panel" / "tweakpane-range-histogram.ts"
        self.assertEqual(violations_in(panel_plugin, 'import { Pane } from "tweakpane";\n', RULES), [])
        inspector = WEB / "src" / "app" / "react" / "inspector" / "tweakpane-widget.ts"
        self.assertEqual(len(violations_in(inspector, 'import { Pane } from "tweakpane";\n', RULES)), 1)
        model = WEB / "src" / "app" / "react" / "style-panel" / "pane-model.ts"
        self.assertEqual(len(violations_in(model, 'import { Pane } from "tweakpane";\n', RULES)), 1)

    def test_the_reader_alone_may_import_the_vendor_package(self) -> None:
        reader = WEB / "src" / "read" / "structure" / "fastatoms.ts"
        vendored = 'import { read } from "../../../vendor/fastatoms/index.js";\n'
        self.assertEqual(violations_in(reader, vendored, RULES), [])
        other = WEB / "src" / "read" / "structure" / "readers.ts"
        self.assertEqual(len(violations_in(other, vendored, RULES)), 1)
        # The decoder adapter and the cell source (neighbors.ts) are the reader's other two files.
        for name in ("decode/fastatoms.ts", "neighbors.ts"):
            self.assertEqual(violations_in(WEB / "src" / "read" / "structure" / name, vendored, RULES), [], name)
        read_prep = WEB / "src" / "read" / "structure" / "read-prep.ts"
        self.assertEqual(len(violations_in(read_prep, vendored, RULES)), 1)
        compile_side = WEB / "src" / "build" / "rules" / "bonds.ts"
        leaked = 'import { Atoms } from "../../../vendor/fastatoms/index.js";\n'
        self.assertEqual(len(violations_in(compile_side, leaked, RULES)), 1)

    def test_a_relative_path_to_the_reader_is_canonicalized(self) -> None:
        # ../../read/structure/fastatoms from build/rules/ is the forbidden file, however the import is spelled.
        compile_side = WEB / "src" / "build" / "rules" / "bonds.ts"
        for spelling in (
            '"../../read/structure/fastatoms"',
            '"../../read/structure/fastatoms.ts"',
            '"../../read/structure/fastatoms.js"',
        ):
            text = f"import {{ readStructure }} from {spelling};\n"
            self.assertEqual(len(violations_in(compile_side, text, RULES)), 1, spelling)

    def test_the_compiler_entry_may_import_the_reader_but_not_the_vendor(self) -> None:
        entry = WEB / "src" / "build" / "compiler" / "entry.ts"
        self.assertEqual(
            violations_in(entry, 'import { readStructure } from "../../read/structure/fastatoms";\n', RULES), []
        )
        direct = 'import { read } from "../../../vendor/fastatoms/index.js";\n'
        self.assertEqual(len(violations_in(entry, direct, RULES)), 1)

    def test_the_test_entry_may_import_the_reader_but_not_the_vendor(self) -> None:
        entry = WEB / "test" / "entries" / "structure.ts"
        self.assertEqual(violations_in(entry, 'export * from "../../src/read/structure/fastatoms";\n', RULES), [])
        self.assertEqual(
            len(violations_in(entry, 'import { init } from "../../vendor/fastatoms/index.js";\n', RULES)), 1
        )

    def test_the_vendor_rule_covers_tsx_and_tests(self) -> None:
        tsx = WEB / "src" / "app" / "react" / "overlay.tsx"
        self.assertEqual(
            len(violations_in(tsx, 'import { read } from "../../../vendor/fastatoms/index.js";\n', RULES)), 1
        )

    def test_multi_line_semicolonless_and_side_effect_imports_are_caught(self) -> None:
        importer = WEB / "src" / "build" / "rules" / "bonds.ts"
        cases = {
            "multi-line import": 'import {\n  three,\n  other\n} from "three"\n',
            "semicolonless import": 'import { x } from "three"\nconst y = 1\n',
            "multi-line re-export": 'export {\n  a,\n  b\n}\nfrom "three"\n',
            "side-effect import": 'import "three"\n',
            "dynamic import": 'const mod = await import("three")\n',
            "dynamic import with a backtick literal": "const mod = await import(`three`)\n",
            "require with a backtick literal": "const mod = require(`three`)\n",
            "require": 'const mod = require("three")\n',
            "import equals require": 'import mod = require("three")\n',
            "type-only import": 'import type { T } from "three"\n',
        }
        for label, text in cases.items():
            self.assertEqual(len(violations_in(importer, text, RULES)), 1, label)

    def test_a_template_with_a_substitution_is_not_a_literal_import(self) -> None:
        importer = WEB / "src" / "build" / "rules" / "bonds.ts"
        self.assertEqual(violations_in(importer, "const m = await import(`three/${name}`)\n", RULES), [])

    def test_a_statement_is_not_joined_to_the_next_one(self) -> None:
        # The clause of an import cannot run into a later statement: the second line's `from` belongs to nothing here.
        importer = WEB / "src" / "build" / "rules" / "bonds.ts"
        text = 'export const label = "x"\nconst from = 1\nexport { a } from "./bonds"\n'
        self.assertEqual(violations_in(importer, text, RULES), [])

    def test_globalthis_and_self_references_are_caught(self) -> None:
        importer = WEB / "src" / "read" / "structure" / "sample.ts"
        cases = {
            "globalThis.document": "const body = globalThis.document.body;\n",
            "globalThis?.window": "const w = globalThis?.window;\n",
            "globalThis bracket": 'const w = globalThis["window"];\n',
        }
        for label, text in cases.items():
            self.assertEqual(len(violations_in(importer, text, RULES)), 1, label)
        # self.document is both a DOM global and a worker global (self.), so the pure rule reports it twice.
        self.assertEqual(len(violations_in(importer, "const d = self.document;\n", RULES)), 2)
        self.assertEqual(len(violations_in(importer, "postMessage(1);\n", RULES)), 1)

    def test_comments_and_properties_are_not_flagged(self) -> None:
        importer = WEB / "src" / "read" / "structure" / "sample.ts"
        text = (
            '/* import x from "three"; document.body */\n'
            "// globalThis.window.open\n"
            "const url = frame.location.href;\n"
            "const sized = frame.document.title;\n"
        )
        self.assertEqual(violations_in(importer, text, RULES), [])

    def test_no_src_file_imports_another_area_by_a_relative_path(self) -> None:
        # The "@/" alias names a module of another area, so the import reads as a dependency of that area.
        found: list[str] = []
        for relative, text in source_modules().items():
            found += cross_area_relative_imports(WEB / relative, text)
        self.assertEqual(found, [])

    def test_the_cross_area_check_finds_a_relative_import_of_another_area(self) -> None:
        importer = WEB / "src" / "view" / "camera" / "view.ts"
        text = (
            'import { c } from "../../core/config";\nimport { x } from "./rig";\nimport { y } from "../camera/fly";\n'
        )
        self.assertEqual(
            cross_area_relative_imports(importer, text), ["src/view/camera/view.ts: imports ../../core/config"]
        )
        root = WEB / "src" / "view" / "state.ts"
        self.assertEqual(
            cross_area_relative_imports(root, 'import { c } from "../core/config";\n'),
            ["src/view/state.ts: imports ../core/config"],
        )
        self.assertEqual(cross_area_relative_imports(root, 'import { c } from "./state";\n'), [])
        vendor = 'import { read } from "../../../vendor/fastatoms/index.js";\n'
        self.assertEqual(cross_area_relative_imports(WEB / "src" / "read" / "structure" / "x.ts", vendor), [])

    def test_every_area_declares_its_public_modules(self) -> None:
        self.assertEqual(declaration_problems(declared_public(), source_modules()), [])

    def test_other_areas_import_only_public_modules_or_excepted_edges(self) -> None:
        exceptions = exception_edges()
        self.assertEqual(len(set(exceptions)), len(exceptions), "an exception is listed twice")
        breaches, stale = public_breaches(cross_area_edges(source_modules()), declared_public(), set(exceptions))
        self.assertEqual(breaches, [], "imports of a module that is neither public nor excepted")
        self.assertEqual(stale, [], "exceptions that no edge needs any more: remove their lines")

    def test_the_public_modules_checker(self) -> None:
        self.assertEqual(area_of_key("src/view/state"), "state.ts")
        self.assertEqual(area_of_key("src/build/config"), "config")
        self.assertEqual(area_of_key("src/core/config"), "config.ts")
        declared = {
            "react": ("overlay",),
            "structure": ("*",),
            "config": ("config-edit-*",),
            "config.ts": (),
            "state.ts": ("*",),
        }
        texts = {
            "src/view/camera/rig.ts": (
                'import { p } from "@/app/react/overlay";\nimport { q } from "@/app/react/panels";\n'
            ),
            "src/view/camera/view.ts": (
                'import { k } from "@/app/hooks/keyboard";\nimport { h } from "@/read/structure/head";\n'
            ),
            "src/view/camera/fly.ts": (
                'import { e } from "@/build/config/config-edit-bonds";\nimport { c } from "@/core/config";\n'
            ),
            "src/view/camera/framing.ts": 'import { s } from "@/view/state";\nimport { x } from "./rig";\n',
            "src/main.ts": 'import { a } from "@/app/react/panels";\n',
        }
        edges = cross_area_edges(texts)
        self.assertEqual(
            edges,
            {
                ("src/view/camera/rig", "src/app/react/overlay"),
                ("src/view/camera/rig", "src/app/react/panels"),
                ("src/view/camera/view", "src/app/hooks/keyboard"),
                ("src/view/camera/view", "src/read/structure/head"),
                ("src/view/camera/fly", "src/build/config/config-edit-bonds"),
                ("src/view/camera/fly", "src/core/config"),
                ("src/view/camera/framing", "src/view/state"),
            },
        )
        exceptions = {
            ("src/view/camera/view", "src/app/hooks/keyboard"),
            ("src/view/camera/fly", "src/core/config"),
            ("src/view/camera/rig", "src/app/react/overlay"),
            ("src/app/shell/gone", "src/app/react/panels"),
        }
        breaches, stale = public_breaches(edges, declared, exceptions)
        self.assertEqual(breaches, ["src/view/camera/rig imports src/app/react/panels"])
        self.assertEqual(
            stale, ["src/app/shell/gone -> src/app/react/panels", "src/view/camera/rig -> src/app/react/overlay"]
        )
        self.assertEqual(
            declaration_problems({"react": ("nope",)}, {"src/app/react/x.ts": "", "src/core/config.ts": ""}),
            ["no row for area config.ts", "react: `nope` matches no module"],
        )


if __name__ == "__main__":
    unittest.main()
