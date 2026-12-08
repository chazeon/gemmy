"""A one-atom scene document for the tests that need a scene file and nothing else (view, serve, site)."""

from __future__ import annotations

import copy
from typing import Any

_TINY: dict[str, Any] = {
    "schema_version": 6,
    "cell": {"origin": [0, 0, 0], "vectors": [[1, 0, 0], [0, 1, 0], [0, 0, 1]]},
    "origin": [0, 0, 0],
    "display_box": {"origin": [0, 0, 0], "vectors": [[1, 0, 0], [0, 1, 0], [0, 0, 1]]},
    "made_up_box": None,
    "source_comment": "tiny",
    "rules": {"bonds": [], "polyhedra": [], "clusters": []},
    "materials": {"m": {"type": "principled", "base_color": [1, 0, 0, 1], "roughness": 0.4, "metallic": 0, "alpha": 1}},
    "points": [{"key": "0@0,0,0", "element": "O", "position": [0, 0, 0], "fractional": [0, 0, 0], "ref": "0"}],
    "topologies": [],
    "atoms": [{"key": "0@0,0,0", "point": "0@0,0,0", "radius": 1.0, "material": "m"}],
    "bonds": [],
    "polyhedra": [],
    "clusters": [],
    "arrows": [],
}


def tiny_scene(**fields: Any) -> dict[str, Any]:
    """A fresh copy of the tiny scene, with `fields` replacing top-level keys."""
    return {**copy.deepcopy(_TINY), **fields}
