"""The JSON wire vocabulary both scene versions share: the vector and color types, the strict base of every validated
record, the shared style and box records, and `from_dict`, which builds a record from its JSON.

`scene.py` (the scene document, schema v6) imports from here; it does not define these. Plain stdlib,
importable inside Blender.
"""

from __future__ import annotations

import dataclasses
import types
import typing
from dataclasses import dataclass
from typing import Any, Literal

Vec3 = tuple[float, float, float]
Color = tuple[float, float, float, float]
TopologyMode = Literal["topology_locked", "topology_adaptive"]
DisplacementMode = Literal["arrow", "line"]
ArrowAnchor = Literal["tail", "tip"]
BondStyle = Literal["solid", "dashed", "dotted"]


class Strict:
    """Base of every validated dataclass: pydantic rejects unknown keys (the dict is only data here)."""

    __slots__ = ()
    __pydantic_config__ = {"extra": "forbid"}


@dataclass(frozen=True, slots=True)
class MaterialStyle(Strict):
    type: str = "principled"
    base_color: Color = (0.8, 0.8, 0.8, 1.0)
    roughness: float = 0.4
    metallic: float = 0.0
    alpha: float = 1.0


@dataclass(frozen=True, slots=True)
class CellBox(Strict):
    """A parallelepiped: Cartesian origin plus the three edge vectors. The scene's unit cell, or its display box."""

    origin: Vec3
    vectors: tuple[Vec3, Vec3, Vec3]


def from_dict(tp: Any, data: Any) -> Any:
    """Build dataclass `tp` (or a list/tuple/dict/Optional of them) from JSON data. No validation:
    the JSON was validated by the outer process. Unknown keys are a TypeError."""
    origin = typing.get_origin(tp)
    if data is None:
        return None
    if dataclasses.is_dataclass(tp):
        hints = typing.get_type_hints(tp)
        return tp(**{key: from_dict(hints[key], value) for key, value in data.items()})
    if origin in (typing.Union, types.UnionType):
        (inner,) = (a for a in typing.get_args(tp) if a is not type(None))
        return from_dict(inner, data)
    args = typing.get_args(tp)
    if origin is list:
        return [from_dict(args[0], v) for v in data]
    if origin is tuple:
        if len(args) == 2 and args[1] is Ellipsis:
            return tuple(from_dict(args[0], v) for v in data)
        return tuple(from_dict(a, v) for a, v in zip(args, data, strict=True))
    if origin is dict:
        return {k: from_dict(args[1], v) for k, v in data.items()}
    return data
