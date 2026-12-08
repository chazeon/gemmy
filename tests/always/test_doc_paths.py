"""Every file or folder a doc names in backticks must exist.

Guards against docs that keep naming a path after the file or folder moved or was deleted: a stale path sends the next
reader to nothing. Stdlib only. The scanned docs are CLAUDE.md, docs/*.md, docs/design/*.md and every README.md, except
under node_modules, web/vendor, .venv, site, examples, docs/plans and docs/archive (plans and archive describe past or
future states on purpose). A path is an inline code token with no spaces that contains "/" or ends in a source or doc
suffix; a trailing ":<line>" and a "::<test>" are not part of it, and a trailing "/" marks a folder. A path resolves
from the repo root, the doc's own folder, or one of SEARCH_ROOTS; a bare file name resolves when a tracked file has that
name. A folder token with a trailing "/" and no repo-root prefix (`decode/`) also resolves when some tracked file's path
holds it as whole path segments, and a module named without its suffix (`normalize/normalize`) resolves when a
tracked .ts, .tsx or .py file ends in it. Known weakness, accepted: a common folder name can then pass by accident.
"""

from __future__ import annotations

import functools
import os
import re
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PATH_SUFFIXES = (".py", ".ts", ".tsx", ".md", ".json", ".sh", ".mjs", ".css", ".html", ".toml")
NOT_A_PATH_CHARS = ("<", ">", "{", "$", "*", "...", "…", "=", '"')
# `~` is a home folder, `/` an absolute or placeholder path: neither is a path in the repo.
NOT_A_PATH_PREFIXES = ("http", "#", "-", "@", "~", "/")
LINE_SUFFIX = re.compile(r":\d+(?:-\d+)?$")
INLINE_CODE = re.compile(r"`([^`\n]+)`")
UNSCANNED_PARTS = frozenset({"node_modules", ".venv", "site", "examples"})
UNSCANNED_DIRS = ("web/vendor/", "docs/plans/", "docs/archive/")
# Where a doc's relative path may start, besides the repo root and the doc's own folder.
SEARCH_ROOTS = ("src/gemmy", "web/src", "web", "tests", "web/test")
# Folders a doc may name though a clone does not have them: gitignored outputs and private data (.gitignore).
ABSENT_FOLDERS = (
    # The viewer build's output (`npm --prefix web run build`): viewer.js, compile.js, motion.js, chemfiles.mjs,
    # gzindex.mjs, page.html and style.css. Made by the setup, check and wheel scripts, so missing before the first
    # build.
    "src/gemmy/viewer",
    # The coverage reports (`npm --prefix web run coverage`, and pytest-cov): written only by an on-demand coverage run.
    "web/coverage",
    "coverage",
    # The owner's private research data: never committed, so a clone has none of it.
    "examples/private",
    # The local tools folder (`.claude/tools/`, such as memguard.sh): untracked, each machine keeps its own copy.
    ".claude/tools",
    # The viewer's npm dependencies (scripts/worktree-setup.sh links or installs them): gitignored.
    "web/node_modules",
    # The hosted site's build (scripts/build_site.sh): gitignored, made on demand.
    "site",
)
# Generated files a doc may name by their bare name: they are not tracked in the repo.
GENERATED_NAMES = frozenset(
    {
        # The compiled scene: gitignored, written by `gemmy compile` and `gemmy view`.
        "scene.json",
        # The hosted site's gallery and front page: written by `gemmy view --hosted` (scripts/build_site.sh).
        "examples.json",
        "index.html",
        # The coverage summary, written beside the coverage report.
        "coverage-summary.json",
    }
)
ABSENT_FOLDER_PATHS = tuple(ROOT / folder for folder in ABSENT_FOLDERS)

# The suffixes a module named without one may have.
MODULE_SUFFIXES = (".ts", ".tsx", ".py")


@functools.cache
def tracked_files() -> tuple[str, ...]:
    """The repo's files: tracked, plus untracked ones that are not ignored. A new file counts before it is committed,
    a gitignored one never does, and a copy whose git index is behind its files (the desktop check's) still agrees."""
    command = ["git", "ls-files", "--cached", "--others", "--exclude-standard"]
    listing = subprocess.run(command, cwd=ROOT, check=True, capture_output=True, text=True).stdout
    return tuple(listing.splitlines())


@functools.cache
def tracked_names() -> frozenset[str]:
    return frozenset(Path(path).name for path in tracked_files())


@functools.cache
def top_level_names() -> frozenset[str]:
    return frozenset(path.split("/", 1)[0] for path in tracked_files())


@functools.cache
def tracked_paths() -> frozenset[str]:
    """Every tracked file and every folder that holds one, relative to the root."""
    paths = set(tracked_files())
    for file in tracked_files():
        parts = file.split("/")[:-1]
        paths.update("/".join(parts[:end]) for end in range(1, len(parts) + 1))
    return frozenset(paths)


def is_tracked(target: Path) -> bool:
    """Whether the path is in the repo: tracked, not merely on this machine's disk (a gitignored `site/` that one
    checkout built must not pass here and fail in a fresh clone)."""
    return target == ROOT or (target.is_relative_to(ROOT) and target.relative_to(ROOT).as_posix() in tracked_paths())


def is_folder_shorthand(path: str) -> bool:
    """A folder named by its inner part (`decode/`): a trailing "/", no repo-root prefix, a tracked path holds it."""
    if not path.endswith("/") or path.split("/", 1)[0] in top_level_names():
        return False
    needle = f"/{path}"
    return any(needle in f"/{file}" for file in tracked_files())


def is_scanned_doc(rel: str) -> bool:
    if rel == "CLAUDE.md":
        return True
    if rel.startswith(UNSCANNED_DIRS) or UNSCANNED_PARTS.intersection(rel.split("/")[:-1]):
        return False
    if Path(rel).name == "README.md":
        return True
    return rel.endswith(".md") and rel.startswith("docs/") and rel.count("/") <= 2


def path_of(token: str) -> str | None:
    """The path a backticked token names, or None when the token is not a path."""
    if token.startswith(NOT_A_PATH_PREFIXES) or any(char in token for char in NOT_A_PATH_CHARS):
        return None
    if any(char.isspace() for char in token):
        return None
    named = LINE_SUFFIX.sub("", token.split("::", 1)[0])
    if "/" not in named and not named.endswith(PATH_SUFFIXES):
        return None
    # A bare suffix (".toml") names no file, and a last part of digits is a fraction or an opacity (`bg-muted/50`).
    if named.startswith(".") and "/" not in named:
        return None
    if named.rstrip("/").rsplit("/", 1)[-1].isdigit():
        return None
    return named


def path_tokens(text: str) -> list[tuple[int, str, str]]:
    """(line, token as written, path) for each path token outside fenced code blocks."""
    found = []
    in_fence = False
    for number, line in enumerate(text.splitlines(), start=1):
        if line.lstrip().startswith("```"):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        for token in INLINE_CODE.findall(line):
            path = path_of(token)
            if path is not None:
                found.append((number, token, path))
    return found


def resolves(path: str, doc: str) -> bool:
    if "/" not in path and path.endswith(PATH_SUFFIXES):
        return path in tracked_names() or path in GENERATED_NAMES
    doc_dir = (ROOT / doc).parent
    for base in (ROOT, doc_dir, *(ROOT / root for root in SEARCH_ROOTS)):
        target = Path(os.path.normpath(base / path))
        if is_tracked(target) or any(folder in target.parents or folder == target for folder in ABSENT_FOLDER_PATHS):
            return True
    return is_folder_shorthand(path) or is_module_name(path)


def is_module_name(path: str) -> bool:
    """A module named without its suffix, as the public-modules table does (`normalize/normalize`): a tracked source
    file ends in it."""
    if path.endswith("/") or path.endswith(PATH_SUFFIXES):
        return False
    endings = tuple(f"/{path}{suffix}" for suffix in MODULE_SUFFIXES)
    return any(f"/{file}".endswith(endings) for file in tracked_files())


def misses_in(doc: str, text: str) -> list[str]:
    """One "doc:line: `token`" line per path in the text that does not exist."""
    return [f"{doc}:{number}: `{token}`" for number, token, path in path_tokens(text) if not resolves(path, doc)]


class TestDocPaths(unittest.TestCase):
    longMessage = False  # the failure is the list of misses alone, one line each

    def test_every_path_a_doc_names_exists(self) -> None:
        misses = [
            miss
            for doc in tracked_files()
            if is_scanned_doc(doc)
            for miss in misses_in(doc, (ROOT / doc).read_text(encoding="utf-8"))
        ]
        self.assertFalse(misses, "\n" + "\n".join(misses))

    def test_the_path_check_finds_a_made_up_path(self) -> None:
        text = (
            "Read `docs/no-such-doc.md`, `src/gemmy/no_such_module.py:12` and\n"
            "`tests/always/test_doc_paths.py::TestDocPaths`.\n"
            "```\n`docs/fenced-only.md`\n```\n"
        )
        self.assertEqual(
            misses_in("docs/made-up.md", text),
            ["docs/made-up.md:1: `docs/no-such-doc.md`", "docs/made-up.md:1: `src/gemmy/no_such_module.py:12`"],
        )
