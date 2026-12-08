"""The installed wheel, end to end: build it, install it into a fresh virtual environment outside the repository,
then run the installed `gemmy compile` and `gemmy view` from a folder outside the repository. The wheel build runs
setup.py, which builds the viewer first, so this is slow (scripts/check.sh --slow)."""

from __future__ import annotations

import shutil
import subprocess
import zipfile
from pathlib import Path

import pytest

from strict import unavailable

pytestmark = pytest.mark.slow

ROOT = Path(__file__).resolve().parents[2]
CONFIG = ROOT / "examples" / "nacl" / "config.toml"
VIEWER_FILES = ("viewer.js", "compile.js", "motion.js", "page.html", "style.css")


def _run(args: list[str], cwd: Path) -> str:
    result = subprocess.run(args, cwd=cwd, check=True, capture_output=True, text=True)
    return result.stdout


def test_installed_wheel_runs_gemmy_view(tmp_path: Path) -> None:
    if shutil.which("uv") is None:
        unavailable("uv", "the wheel is built with uv build and installed with uv pip")
    if shutil.which("node") is None:
        unavailable("node", "setup.py builds the viewer into the wheel with it")

    wheel_dir = tmp_path / "dist"
    _run(["uv", "build", "--wheel", "--out-dir", str(wheel_dir)], ROOT)
    (wheel,) = wheel_dir.glob("gemmy-*.whl")

    venv = tmp_path / "venv"
    _run(["uv", "venv", str(venv)], tmp_path)
    python = venv / "bin" / "python"
    _run(["uv", "pip", "install", "--python", str(python), str(wheel)], tmp_path)

    with zipfile.ZipFile(wheel) as archive:
        names = archive.namelist()
    for name in VIEWER_FILES:
        assert f"gemmy/viewer/{name}" in names, f"{name} is missing from the wheel"
    dotfiles = [n for n in names if n.startswith("gemmy/viewer/") and Path(n).name.startswith(".")]
    assert dotfiles == [], f"dotfiles in the wheel's viewer folder: {dotfiles}"

    outside = tmp_path / "outside"
    outside.mkdir()
    gemmy = venv / "bin" / "gemmy"
    scene = tmp_path / "nacl.scene.json"
    _run([str(gemmy), "compile", str(CONFIG), "--out", str(scene)], outside)
    page = tmp_path / "nacl.html"
    _run([str(gemmy), "view", str(scene), "--out", str(page)], outside)

    assert page.stat().st_size > 0
    assert "<html" in page.read_text(encoding="utf-8").lower()

    viewer = Path(
        _run([str(python), "-c", "import gemmy.view as view; print(view.built('viewer.js').parent)"], outside).strip()
    )
    for name in VIEWER_FILES:
        assert (viewer / name).stat().st_size > 0, f"installed {name} is missing or empty"
