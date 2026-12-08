"""Build hook: the viewer (src/gemmy/viewer) is not committed, so a wheel or sdist made from a source checkout builds it
first (`npm --prefix web run build`; needs node and `npm ci --prefix web`). An sdist carries the built files as package
data, so a wheel made from an sdist, where web/ is absent, ships those. An editable install builds nothing:
scripts/worktree-setup.sh does."""

import subprocess
from pathlib import Path

from setuptools import setup
from setuptools.command.build_py import build_py
from setuptools.command.sdist import sdist

WEB = Path(__file__).parent / "web"


def build_viewer() -> None:
    if not (WEB / "package.json").exists():
        return  # an sdist: the built viewer came with it
    if not (WEB / "node_modules").exists():
        raise SystemExit("gemmy: the viewer is built from web/; run `npm ci --prefix web` first (needs node)")
    subprocess.run(["npm", "--prefix", str(WEB), "run", "build", "--silent"], check=True)


class BuildPy(build_py):
    def run(self) -> None:
        if not self.editable_mode:
            build_viewer()
        super().run()


class Sdist(sdist):
    def run(self) -> None:
        build_viewer()
        super().run()


setup(cmdclass={"build_py": BuildPy, "sdist": Sdist})
