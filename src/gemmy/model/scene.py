"""The scene document, schema v6 (docs/plans/phase-4-contract.md §6): the wire types and the validator.

Twin of web/src/core/model/scene.ts. The validator gives the same messages for the same document; the one table of
expected errors (tests/fixtures-scene/expected-errors.json) is what both twins' tests read. Plain frozen stdlib
dataclasses (importable in Blender); the validator runs on the parsed JSON and never imports pydantic.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from gemmy.model.wire import (
    ArrowAnchor,
    BondStyle,
    CellBox,
    DisplacementMode,
    MaterialStyle,
    Strict,
    TopologyMode,
    Vec3,
)

_VERSION_FILE = Path(__file__).parents[1] / "scene_version.json"  # the one source, shared with the viewer
SCENE_SCHEMA_VERSION: int = json.loads(_VERSION_FILE.read_text(encoding="utf-8"))["scene_schema_version"]

TopologyKind = Literal["hull", "ring"]
Face = tuple[int, int, int]


# Each list is in config order. A rule's entry is its name, or None for an unnamed polyhedron or cluster rule. A bond
# rule always has a name (an unnamed one is "a-b").
@dataclass(frozen=True, slots=True)
class Rules(Strict):
    bonds: list[str]
    polyhedra: list[str | None]
    clusters: list[str | None]


# `ref` is what the user types ("5", "5+1_0_0"); empty for a computed point.
@dataclass(frozen=True, slots=True)
class Point(Strict):
    key: str
    element: str
    position: Vec3
    fractional: Vec3
    ref: str
    label: str | None = None


@dataclass(frozen=True, slots=True)
class Topology(Strict):
    key: str
    kind: TopologyKind
    points: list[str]
    faces: list[Face]


@dataclass(frozen=True, slots=True)
class Atom(Strict):
    key: str
    point: str
    radius: float
    material: str


# One material for the whole bond (`material`), or one per endpoint (`materials`; materials[0] belongs to points[0]).
@dataclass(frozen=True, slots=True)
class Bond(Strict):
    key: str
    entity: str
    points: tuple[str, str]
    rule: int
    radius: float
    line_style: BondStyle
    material: str | None = None
    materials: tuple[str, str] | None = None


@dataclass(frozen=True, slots=True)
class Polyhedron(Strict):
    key: str
    entity: str
    name: str
    center: str
    ligands: list[str]
    rule: int
    topology: str
    mode: TopologyMode
    material: str


@dataclass(frozen=True, slots=True)
class Cluster(Strict):
    key: str
    entity: str
    members: list[str]
    centroid: str
    rule: int
    topology: str
    material: str


@dataclass(frozen=True, slots=True)
class Arrow(Strict):
    key: str
    entity: str
    point: str
    vector: Vec3
    mode: DisplacementMode
    anchor: ArrowAnchor
    radius: float
    material: str


@dataclass(frozen=True, slots=True)
class Scene(Strict):
    schema_version: int
    cell: CellBox
    origin: Vec3
    display_box: CellBox
    made_up_box: CellBox | None  # None when the file has a cell (R8)
    source_comment: str
    rules: Rules
    materials: dict[str, MaterialStyle]
    points: list[Point]
    topologies: list[Topology]
    atoms: list[Atom]
    bonds: list[Bond]
    polyhedra: list[Polyhedron]
    clusters: list[Cluster]
    arrows: list[Arrow]


# ---- Keys and entities (§6.2). Each parser says whether a text has the shape; the validator needs no values from them.
# JS's `\d` and `$` are ASCII and end-of-text; these patterns are the same under fullmatch, with [0-9] for \d.

_INT = re.compile(r"[0-9]+")
_IMAGE = re.compile(r"[0-9]+@-?[0-9]+,-?[0-9]+,-?[0-9]+")  # atom image: "<atom>@<n0>,<n1>,<n2>"
_SHIFT = re.compile(r"-?[0-9]+,-?[0-9]+,-?[0-9]+")  # bond entity's image shift: "<S0>,<S1>,<S2>"


def _is_int(text: str) -> bool:
    return _INT.fullmatch(text) is not None


def _is_image(text: str) -> bool:
    return _IMAGE.fullmatch(text) is not None


# "<rule>|<member images>": a cluster's or a ring's instance key, and the entity of both.
def _is_cluster_key(text: str) -> bool:
    rule, *members = text.split("|")
    return _is_int(rule) and len(members) > 0 and all(_is_image(m) for m in members)


# A computed point is "c:" plus its cluster's key; any other point is an atom image.
def _is_point_key(text: str) -> bool:
    return _is_cluster_key(text[2:]) if text.startswith("c:") else _is_image(text)


# "<pointA>|<pointB>|<rule>"
def _is_bond_key(text: str) -> bool:
    parts = text.split("|")
    return len(parts) == 3 and _is_image(parts[0]) and _is_image(parts[1]) and _is_int(parts[2])


# "<A>|<B>|<S0>,<S1>,<S2>|<rule>" with A and B atoms
def _is_bond_entity(text: str) -> bool:
    parts = text.split("|")
    return (
        len(parts) == 4
        and _is_int(parts[0])
        and _is_int(parts[1])
        and _SHIFT.fullmatch(parts[2]) is not None
        and _is_int(parts[3])
    )


# "<center point>|<rule>|<relative ligand images>|<oriented triangles>", with 0 | 0 for a structure.
def _is_polyhedron_key(text: str) -> bool:
    parts = text.split("|")
    if len(parts) != 4:
        return False
    center, rule, epoch, hull = parts
    return (
        _is_image(center)
        and _is_int(rule)
        and (
            (_is_int(epoch) and _is_int(hull))
            or (all(map(_is_image, epoch.split(";"))) and all(map(_is_face_key, hull.split(";"))))
        )
    )


def _is_face_key(text: str) -> bool:
    corners = text.split(",")
    return len(corners) == 3 and all(map(_is_int, corners))


# "<center atom>|<rule>"
def _is_polyhedron_entity(text: str) -> bool:
    parts = text.split("|")
    return len(parts) == 2 and _is_int(parts[0]) and _is_int(parts[1])


# "t:" plus the instance key of the polyhedron or cluster that owns the topology.
def _is_topology_key(text: str) -> bool:
    if not text.startswith("t:"):
        return False
    owner = text[2:]
    return _is_polyhedron_key(owner) or _is_cluster_key(owner)


# "<start point>|<group>"
def _is_arrow_key(text: str) -> bool:
    parts = text.split("|")
    return len(parts) == 2 and _is_image(parts[0]) and _is_int(parts[1])


# "<atom>|<group>"
def _is_arrow_entity(text: str) -> bool:
    parts = text.split("|")
    return len(parts) == 2 and _is_int(parts[0]) and _is_int(parts[1])


@dataclass(frozen=True, slots=True)
class KeySpec:
    """The keys an object has: each required key is present, each optional key may be absent, no other key is."""

    required: tuple[str, ...]
    optional: tuple[str, ...] = ()


# ---- The validator. Stage one checks each object's keys; stage two runs only on a document of the right shape.

_TOP_KEYS = KeySpec(
    (
        "schema_version",
        "cell",
        "origin",
        "display_box",
        "made_up_box",
        "source_comment",
        "rules",
        "materials",
        "points",
        "topologies",
        "atoms",
        "bonds",
        "polyhedra",
        "clusters",
        "arrows",
    )
)
_BOX_KEYS = KeySpec(("origin", "vectors"))
_RULE_KEYS = KeySpec(("bonds", "polyhedra", "clusters"))
_MATERIAL_KEYS = KeySpec(("type", "base_color", "roughness", "metallic", "alpha"))
_POINT_KEYS = KeySpec(("key", "element", "position", "fractional", "ref"), ("label",))
_TOPOLOGY_KEYS = KeySpec(("key", "kind", "points", "faces"))
_ATOM_KEYS = KeySpec(("key", "point", "radius", "material"))
_BOND_KEYS = KeySpec(("key", "entity", "points", "rule", "radius", "line_style"), ("material", "materials"))
_POLYHEDRON_KEYS = KeySpec(("key", "entity", "name", "center", "ligands", "rule", "topology", "mode", "material"))
_CLUSTER_KEYS = KeySpec(("key", "entity", "members", "centroid", "rule", "topology", "material"))
_ARROW_KEYS = KeySpec(("key", "entity", "point", "vector", "mode", "anchor", "radius", "material"))
_COLLECTIONS = ["points", "topologies", "atoms", "bonds", "polyhedra", "clusters", "arrows"]


# Unknown keys are errors, and a missing key too. Optional keys may be absent.
def _check_keys(value: dict[str, Any], path: str, spec: KeySpec) -> list[str]:
    allowed = {*spec.required, *spec.optional}
    errors = [f'{path}: unknown key "{key}"' for key in value if key not in allowed]
    errors += [f'{path}: missing key "{key}"' for key in spec.required if key not in value]
    return errors


def _check_each(name: str, items: list[dict[str, Any]], spec: KeySpec) -> list[str]:
    return [error for i, item in enumerate(items) for error in _check_keys(item, f"{name}[{i}]", spec)]


def _check_shape(doc: dict[str, Any]) -> list[str]:
    top = _check_keys(doc, "scene", _TOP_KEYS)
    if top:
        return top
    return [
        *_check_keys(doc["cell"], "cell", _BOX_KEYS),
        *_check_keys(doc["display_box"], "display_box", _BOX_KEYS),
        *([] if doc["made_up_box"] is None else _check_keys(doc["made_up_box"], "made_up_box", _BOX_KEYS)),
        *_check_keys(doc["rules"], "rules", _RULE_KEYS),
        *[e for mid, m in doc["materials"].items() for e in _check_keys(m, f"materials.{mid}", _MATERIAL_KEYS)],
        *_check_each("points", doc["points"], _POINT_KEYS),
        *_check_each("topologies", doc["topologies"], _TOPOLOGY_KEYS),
        *_check_each("atoms", doc["atoms"], _ATOM_KEYS),
        *_check_each("bonds", doc["bonds"], _BOND_KEYS),
        *_check_each("polyhedra", doc["polyhedra"], _POLYHEDRON_KEYS),
        *_check_each("clusters", doc["clusters"], _CLUSTER_KEYS),
        *_check_each("arrows", doc["arrows"], _ARROW_KEYS),
    ]


def _check_version(doc: dict[str, Any]) -> list[str]:
    if doc["schema_version"] == SCENE_SCHEMA_VERSION:
        return []
    return [f"schema_version: {doc['schema_version']} is not {SCENE_SCHEMA_VERSION}"]


# Instance keys are unique within each collection. Entity keys are not (copies and epochs share one).
def _check_duplicate_keys(doc: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    for name in _COLLECTIONS:
        seen: set[str] = set()
        for i, item in enumerate(doc[name]):
            if item["key"] in seen:
                errors.append(f'{name}[{i}]: duplicate key "{item["key"]}"')
            seen.add(item["key"])
    return errors


def _check_key_grammar(doc: dict[str, Any]) -> list[str]:
    errors: list[str] = []

    def check(path: str, text: str, parses: Callable[[str], bool], what: str) -> None:
        if not parses(text):
            errors.append(f'{path}: "{text}" is not a valid {what}')

    for i, p in enumerate(doc["points"]):
        check(f"points[{i}].key", p["key"], _is_point_key, "point key")
    for i, t in enumerate(doc["topologies"]):
        check(f"topologies[{i}].key", t["key"], _is_topology_key, "topology key")
    for i, a in enumerate(doc["atoms"]):
        check(f"atoms[{i}].key", a["key"], _is_image, "atom key")
    for i, b in enumerate(doc["bonds"]):
        check(f"bonds[{i}].key", b["key"], _is_bond_key, "bond key")
        check(f"bonds[{i}].entity", b["entity"], _is_bond_entity, "bond entity")
    for i, p in enumerate(doc["polyhedra"]):
        check(f"polyhedra[{i}].key", p["key"], _is_polyhedron_key, "polyhedron key")
        check(f"polyhedra[{i}].entity", p["entity"], _is_polyhedron_entity, "polyhedron entity")
    for i, c in enumerate(doc["clusters"]):
        check(f"clusters[{i}].key", c["key"], _is_cluster_key, "cluster key")
        check(f"clusters[{i}].entity", c["entity"], _is_cluster_key, "cluster entity")
    for i, a in enumerate(doc["arrows"]):
        check(f"arrows[{i}].key", a["key"], _is_arrow_key, "arrow key")
        check(f"arrows[{i}].entity", a["entity"], _is_arrow_entity, "arrow entity")
    return errors


# Every point, material, topology and rule reference names something in the document.
def _check_references(doc: dict[str, Any]) -> list[str]:
    points = {p["key"] for p in doc["points"]}
    topologies = {t["key"] for t in doc["topologies"]}
    materials = set(doc["materials"])
    errors: list[str] = []

    def resolve(path: str, kind: str, ref: str, known: set[str]) -> None:
        if ref not in known:
            errors.append(f'{path}: unresolved {kind} "{ref}"')

    for i, t in enumerate(doc["topologies"]):
        for j, p in enumerate(t["points"]):
            resolve(f"topologies[{i}].points[{j}]", "point", p, points)
    for i, a in enumerate(doc["atoms"]):
        resolve(f"atoms[{i}].point", "point", a["point"], points)
        resolve(f"atoms[{i}].material", "material", a["material"], materials)
    for i, b in enumerate(doc["bonds"]):
        for j, p in enumerate(b["points"]):
            resolve(f"bonds[{i}].points[{j}]", "point", p, points)
        if "material" in b:
            resolve(f"bonds[{i}].material", "material", b["material"], materials)
        if "materials" in b:
            for j, m in enumerate(b["materials"]):
                resolve(f"bonds[{i}].materials[{j}]", "material", m, materials)
    for i, p in enumerate(doc["polyhedra"]):
        resolve(f"polyhedra[{i}].center", "point", p["center"], points)
        for j, lig in enumerate(p["ligands"]):
            resolve(f"polyhedra[{i}].ligands[{j}]", "point", lig, points)
        resolve(f"polyhedra[{i}].topology", "topology", p["topology"], topologies)
        resolve(f"polyhedra[{i}].material", "material", p["material"], materials)
    for i, c in enumerate(doc["clusters"]):
        for j, m in enumerate(c["members"]):
            resolve(f"clusters[{i}].members[{j}]", "point", m, points)
        resolve(f"clusters[{i}].centroid", "point", c["centroid"], points)
        resolve(f"clusters[{i}].topology", "topology", c["topology"], topologies)
        resolve(f"clusters[{i}].material", "material", c["material"], materials)
    for i, a in enumerate(doc["arrows"]):
        resolve(f"arrows[{i}].point", "point", a["point"], points)
        resolve(f"arrows[{i}].material", "material", a["material"], materials)
    return errors


# A topology's key is "t:" plus its owner's key, and the owner (a polyhedron or a cluster) must refer back to it. A key
# that does not parse is already reported by the grammar check, so it is not checked again here.
def _check_topology_owners(doc: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    owners = [*doc["polyhedra"], *doc["clusters"]]
    for i, t in enumerate(doc["topologies"]):
        if not _is_topology_key(t["key"]):
            continue
        if not any(o["key"] == t["key"][2:] and o["topology"] == t["key"] for o in owners):
            errors.append(f'topologies[{i}].key: "{t["key"]}" has no polyhedron or cluster that owns it')
    return errors


# A primitive's rule is an index into the list of its kind.
def _check_rule_indexes(doc: dict[str, Any]) -> list[str]:
    errors: list[str] = []

    def in_range(path: str, rule: int, count: int, kind: str) -> None:
        if rule < 0 or rule >= count:
            errors.append(f"{path}.rule: {rule} is out of range ({count} {kind} rules)")

    rules = doc["rules"]
    for i, b in enumerate(doc["bonds"]):
        in_range(f"bonds[{i}]", b["rule"], len(rules["bonds"]), "bond")
    for i, p in enumerate(doc["polyhedra"]):
        in_range(f"polyhedra[{i}]", p["rule"], len(rules["polyhedra"]), "polyhedron")
    for i, c in enumerate(doc["clusters"]):
        in_range(f"clusters[{i}]", c["rule"], len(rules["clusters"]), "cluster")
    return errors


# A face's three indices point at points of its own topology.
def _check_faces(doc: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    for i, t in enumerate(doc["topologies"]):
        for j, face in enumerate(t["faces"]):
            for index in face:
                if index < 0 or index >= len(t["points"]):
                    errors.append(f"topologies[{i}].faces[{j}]: index {index} is outside its {len(t['points'])} points")
    return errors


# A bond has one material for the whole bond, or two, one per endpoint: exactly one of the two keys.
def _check_bond_materials(doc: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    for i, b in enumerate(doc["bonds"]):
        count = sum(key in b for key in ("material", "materials"))
        if count != 1:
            errors.append(f'bonds[{i}]: needs exactly one of "material" and "materials"')
    return errors


# An atom's key is its point's key.
def _check_atom_keys(doc: dict[str, Any]) -> list[str]:
    return [
        f'atoms[{i}].key: "{a["key"]}" is not its point "{a["point"]}"'
        for i, a in enumerate(doc["atoms"])
        if a["key"] != a["point"]
    ]


# The enumerated fields take one of their values.
def _check_enums(doc: dict[str, Any]) -> list[str]:
    errors: list[str] = []

    def one_of(path: str, value: str, allowed: list[str]) -> None:
        if value not in allowed:
            errors.append(f'{path}: "{value}" is not one of {", ".join(allowed)}')

    for i, t in enumerate(doc["topologies"]):
        one_of(f"topologies[{i}].kind", t["kind"], ["hull", "ring"])
    for i, b in enumerate(doc["bonds"]):
        one_of(f"bonds[{i}].line_style", b["line_style"], ["solid", "dashed", "dotted"])
    for i, p in enumerate(doc["polyhedra"]):
        one_of(f"polyhedra[{i}].mode", p["mode"], ["topology_locked", "topology_adaptive"])
    for i, a in enumerate(doc["arrows"]):
        one_of(f"arrows[{i}].mode", a["mode"], ["arrow", "line"])
        one_of(f"arrows[{i}].anchor", a["anchor"], ["tail", "tip"])
    return errors


def validate_scene(doc: dict[str, Any]) -> list[str]:
    """The document's errors, one message each: an empty list means the document is valid.

    The messages are the TS validator's (web/src/core/model/scene.ts). Values are assumed to have their documented
    JSON types, as the TS validator assumes them.
    """
    shape = _check_shape(doc)
    if shape:
        return shape
    return [
        *_check_version(doc),
        *_check_duplicate_keys(doc),
        *_check_key_grammar(doc),
        *_check_references(doc),
        *_check_topology_owners(doc),
        *_check_rule_indexes(doc),
        *_check_faces(doc),
        *_check_bond_materials(doc),
        *_check_atom_keys(doc),
        *_check_enums(doc),
    ]
