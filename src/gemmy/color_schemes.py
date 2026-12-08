"""The element color schemes, read from the files the viewer reads too: one JSON file per scheme
(`schemes/<id>.json`, element symbol to "#rrggbb") and the sphere radii every scheme shares (`element_radii.json`).
The page lists the schemes in the order of web/src/build/schemes/registry.ts; here the order does not matter.

`scheme.atoms` of the config is `auto` or a scheme id. Auto gives a crystal (any periodic axis in the structure file)
the VESTA scheme, and a molecule Jmol (web/src/build/schemes/structure-kind.ts is the same rule).
"""

from __future__ import annotations

import functools
import json
from pathlib import Path
from typing import NamedTuple

from .model.wire import Color

AUTO = "auto"
CRYSTAL_SCHEME = "vesta"
MOLECULE_SCHEME = "jmol"
_FOLDER = Path(__file__).resolve().parent / "schemes"
_RADII_FILE = Path(__file__).resolve().parent / "element_radii.json"


class ElementEntry(NamedTuple):
    """What a scheme gives an element: its color and its sphere radius."""

    color: Color
    radius: float


@functools.cache
def scheme_ids() -> tuple[str, ...]:
    return tuple(sorted(path.stem for path in _FOLDER.glob("*.json")))


@functools.cache
def _radii() -> dict[str, float]:
    return json.loads(_RADII_FILE.read_text(encoding="utf-8"))["radii"]


def _color(hex_color: str) -> Color:
    """ "#rrggbb" as four channels in 0-1, opaque (color-schemes.ts colorOf does the same arithmetic)."""
    red, green, blue = (int(hex_color[i : i + 2], 16) / 255 for i in (1, 3, 5))
    return (red, green, blue, 1.0)


@functools.cache
def element_table(scheme_id: str) -> dict[str, ElementEntry]:
    """The color and radius a scheme gives each element it colors, by symbol."""
    colors = json.loads((_FOLDER / f"{scheme_id}.json").read_text(encoding="utf-8"))["colors"]
    radii = _radii()
    return {symbol: ElementEntry(_color(hex_color), radii[symbol]) for symbol, hex_color in colors.items()}


def resolve_scheme(choice: str, pbc: tuple[bool, bool, bool]) -> str:
    """The scheme a structure's atoms take under a choice: Auto by the structure's kind, else the scheme itself."""
    if choice != AUTO:
        return choice
    return CRYSTAL_SCHEME if any(pbc) else MOLECULE_SCHEME
