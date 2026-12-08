"""The key builders (compile/keys.py, phase-4 contract §6.2) on hand-worked cases: canonical bond order both ways
round, the ring's start and direction, a cluster and a ring whose smallest atom appears twice, negative shifts. The last
test builds one of each primitive and runs the validator, which checks every key and entity against the grammar.

Twin of web/test/engine/keys.test.ts: the same cases with the same expected strings.
"""

from __future__ import annotations

import pytest

from gemmy.compile.keys import (
    AtomImage,
    arrow_keys,
    bond_keys,
    cluster_keys,
    image_key,
    parse_image_key,
    polyhedron_keys,
    ring_keys,
    topology_key,
)
from gemmy.model.scene import SCENE_SCHEMA_VERSION, validate_scene


def img(atom: int, n: tuple[int, int, int]) -> AtomImage:
    return AtomImage(atom, n)


class TestImageKeys:
    def test_writes_and_parses_the_atom_and_its_shift(self) -> None:
        assert image_key(img(5, (0, -1, 2))) == "5@0,-1,2"
        assert parse_image_key("12@-1,0,2") == img(12, (-1, 0, 2))

    def test_compares_by_atom_then_the_shift_lexicographically(self) -> None:
        ordered = [
            img(3, (5, 0, 0)),
            img(4, (-1, 0, 0)),
            img(4, (0, 0, 0)),
            img(4, (0, 1, -3)),
            img(4, (0, 1, 2)),
        ]
        shuffled = [ordered[4], ordered[1], ordered[3], ordered[0], ordered[2]]
        assert sorted(shuffled) == ordered


# Each row: the two endpoints as given, the rule, and the canonical ends, key and entity (§6.2).
BOND_CASES = [
    (
        "two atoms given out of order",
        img(7, (1, 0, 0)),
        img(3, (0, 0, 0)),
        0,
        (img(3, (0, 0, 0)), img(7, (1, 0, 0))),
        "3@0,0,0|7@1,0,0|0",
        "3|7|1,0,0|0",
    ),
    (
        "self-image pair given forward",
        img(2, (0, 0, 0)),
        img(2, (0, 1, 0)),
        1,
        (img(2, (0, 0, 0)), img(2, (0, 1, 0))),
        "2@0,0,0|2@0,1,0|1",
        "2|2|0,1,0|1",
    ),
    (
        "self-image pair given backward",
        img(2, (0, 1, 0)),
        img(2, (0, 0, 0)),
        1,
        (img(2, (0, 0, 0)), img(2, (0, 1, 0))),
        "2@0,0,0|2@0,1,0|1",
        "2|2|0,1,0|1",
    ),
    (
        "self-image, negative first component",
        img(2, (0, 0, 0)),
        img(2, (-1, 5, 0)),
        0,
        (img(2, (-1, 5, 0)), img(2, (0, 0, 0))),
        "2@-1,5,0|2@0,0,0|0",
        "2|2|1,-5,0|0",
    ),
    (
        "negative shifts, two atoms",
        img(4, (-1, -1, 0)),
        img(9, (0, -1, -2)),
        3,
        (img(4, (-1, -1, 0)), img(9, (0, -1, -2))),
        "4@-1,-1,0|9@0,-1,-2|3",
        "4|9|1,0,-2|3",
    ),
]


@pytest.mark.parametrize(("_", "a", "b", "rule", "ends", "key", "entity"), BOND_CASES, ids=[c[0] for c in BOND_CASES])
def test_bond_keys(_: str, a: AtomImage, b: AtomImage, rule: int, ends, key: str, entity: str) -> None:
    built = bond_keys(a, b, rule)
    assert built.ends == ends
    assert built.key == key
    assert built.entity == entity


class TestPolyhedronArrowAndTopologyKeys:
    def test_keys_a_polyhedron_by_its_center_image_rule_epoch_and_hull(self) -> None:
        built = polyhedron_keys(img(5, (1, 0, -1)), 2, 0, 1)
        assert (built.key, built.entity) == ("5@1,0,-1|2|0|1", "5|2")

    def test_keys_an_arrow_by_its_start_image_and_shell_group(self) -> None:
        built = arrow_keys(img(3, (1, 0, 0)), 2)
        assert (built.key, built.entity) == ("3@1,0,0|2", "3|2")

    def test_prefixes_the_owners_key_for_its_topology(self) -> None:
        assert topology_key("5@1,0,-1|2|0|1") == "t:5@1,0,-1|2|0|1"


class TestClusterKeys:
    def test_sorts_the_members_by_image_and_shifts_the_entity_to_the_smallest_atom_at_n_0(self) -> None:
        built = cluster_keys(2, [img(5, (1, 0, 0)), img(3, (1, 0, 0))])
        assert built.members == [img(3, (1, 0, 0)), img(5, (1, 0, 0))]
        assert built.key == "2|3@1,0,0|5@1,0,0"
        assert built.entity == "2|3@0,0,0|5@0,0,0"

    def test_keeps_the_smallest_list_when_the_smallest_atom_occurs_twice(self) -> None:
        # Shifting by 2@0,-1,0 gives 2@0,0,0 first; shifting by 2@0,0,0 gives 2@0,-1,0 first, the smaller list.
        built = cluster_keys(0, [img(7, (0, 0, 0)), img(2, (0, -1, 0)), img(2, (0, 0, 0))])
        assert built.members == [img(2, (0, -1, 0)), img(2, (0, 0, 0)), img(7, (0, 0, 0))]
        assert built.key == "0|2@0,-1,0|2@0,0,0|7@0,0,0"
        assert built.entity == "0|2@0,-1,0|2@0,0,0|7@0,0,0"


# Each row: the cycle as given (any start and direction), the rule, the canonical members, key and entity (§6.2).
RING_CASES = [
    (
        "starts at the smallest image, toward the smaller neighbor",
        [img(5, (0, 1, 0)), img(2, (0, 0, 0)), img(1, (0, 0, 0))],
        0,
        [img(1, (0, 0, 0)), img(2, (0, 0, 0)), img(5, (0, 1, 0))],
        "0|1@0,0,0|2@0,0,0|5@0,1,0",
        "0|1@0,0,0|2@0,0,0|5@0,1,0",
    ),
    (
        "goes backward when the forward neighbor is larger",
        [img(3, (0, 0, 0)), img(9, (0, 0, 0)), img(2, (0, 0, 0)), img(1, (0, 0, 0))],
        0,
        [img(1, (0, 0, 0)), img(2, (0, 0, 0)), img(9, (0, 0, 0)), img(3, (0, 0, 0))],
        "0|1@0,0,0|2@0,0,0|9@0,0,0|3@0,0,0",
        "0|1@0,0,0|2@0,0,0|9@0,0,0|3@0,0,0",
    ),
    (
        "smallest atom twice: the entity takes the occurrence giving the smaller list",
        [img(4, (1, 0, 0)), img(6, (1, 0, 0)), img(4, (0, 0, 0)), img(7, (0, 0, 0))],
        0,
        [img(4, (0, 0, 0)), img(6, (1, 0, 0)), img(4, (1, 0, 0)), img(7, (0, 0, 0))],
        "0|4@0,0,0|6@1,0,0|4@1,0,0|7@0,0,0",
        "0|4@-1,0,0|6@0,0,0|4@0,0,0|7@-1,0,0",
    ),
]


@pytest.mark.parametrize(("_", "cycle", "rule", "members", "key", "entity"), RING_CASES, ids=[c[0] for c in RING_CASES])
def test_ring_keys(_: str, cycle: list[AtomImage], rule: int, members: list[AtomImage], key: str, entity: str) -> None:
    built = ring_keys(rule, cycle)
    assert built.members == members
    assert built.key == key
    assert built.entity == entity


def one_of_each() -> dict:
    """One of each primitive in one document. Every point, material, topology and rule it names exists, so the validator
    checks the keys, entities and references together."""
    points: dict[str, dict] = {}
    atoms: list[dict] = []

    def point(key: str, ref: str = "") -> str:
        points.setdefault(key, {"key": key, "element": "C", "position": [0, 0, 0], "fractional": [0, 0, 0], "ref": ref})
        return key

    def atom(image: AtomImage) -> str:
        key = image_key(image)
        if not any(a["key"] == key for a in atoms):
            atoms.append({"key": key, "point": point(key), "radius": 1, "material": "m0"})
        return key

    topologies: list[dict] = []
    bonds: list[dict] = []

    bond = bond_keys(img(7, (1, 0, 0)), img(3, (0, 0, 0)), 0)
    bonds.append(
        {
            "key": bond.key,
            "entity": bond.entity,
            "points": [atom(bond.ends[0]), atom(bond.ends[1])],
            "rule": 0,
            "radius": 0.1,
            "line_style": "solid",
            "material": "m0",
        }
    )

    ligands = [atom(img(i, (1, 0, -1))) for i in (1, 2, 3)]
    polyhedron = polyhedron_keys(img(5, (1, 0, -1)), 0, 0, 0)
    center = atom(img(5, (1, 0, -1)))
    topologies.append({"key": topology_key(polyhedron.key), "kind": "hull", "points": ligands, "faces": [[0, 1, 2]]})

    molecule = cluster_keys(0, [img(7, (0, 0, 0)), img(2, (0, -1, 0)), img(2, (0, 0, 0))])
    molecule_members = [atom(m) for m in molecule.members]
    molecule_centroid = point(f"c:{molecule.key}")
    topologies.append(
        {"key": topology_key(molecule.key), "kind": "hull", "points": molecule_members, "faces": [[0, 1, 2]]}
    )

    ring = ring_keys(1, [img(5, (0, 1, 0)), img(2, (0, 0, 0)), img(1, (0, 0, 0))])
    ring_members = [atom(m) for m in ring.members]
    ring_centroid = point(f"c:{ring.key}")
    topologies.append(
        {"key": topology_key(ring.key), "kind": "ring", "points": [*ring_members, ring_centroid], "faces": []}
    )

    arrow_start = img(3, (1, 0, 0))
    arrow = arrow_keys(arrow_start, 0)
    arrow_point = atom(arrow_start)

    box = {"origin": [0, 0, 0], "vectors": [[1, 0, 0], [0, 1, 0], [0, 0, 1]]}
    return {
        "schema_version": SCENE_SCHEMA_VERSION,
        "cell": box,
        "origin": [0, 0, 0],
        "display_box": box,
        "made_up_box": box,
        "source_comment": "",
        "rules": {"bonds": ["C-C"], "polyhedra": ["octa"], "clusters": ["molecule", "ring"]},
        "materials": {
            "m0": {"type": "principled", "base_color": [1, 1, 1, 1], "roughness": 0.5, "metallic": 0, "alpha": 1}
        },
        "points": list(points.values()),
        "topologies": topologies,
        "atoms": atoms,
        "bonds": bonds,
        "polyhedra": [
            {
                "key": polyhedron.key,
                "entity": polyhedron.entity,
                "name": "FeO3",
                "center": center,
                "ligands": ligands,
                "rule": 0,
                "topology": topology_key(polyhedron.key),
                "mode": "topology_locked",
                "material": "m0",
            }
        ],
        "clusters": [
            {
                "key": molecule.key,
                "entity": molecule.entity,
                "members": molecule_members,
                "centroid": molecule_centroid,
                "rule": 0,
                "topology": topology_key(molecule.key),
                "material": "m0",
            },
            {
                "key": ring.key,
                "entity": ring.entity,
                "members": ring_members,
                "centroid": ring_centroid,
                "rule": 1,
                "topology": topology_key(ring.key),
                "material": "m0",
            },
        ],
        "arrows": [
            {
                "key": arrow.key,
                "entity": arrow.entity,
                "point": arrow_point,
                "vector": [1, 0, 0],
                "mode": "arrow",
                "anchor": "tip",
                "radius": 0.1,
                "material": "m0",
            }
        ],
    }


def test_built_keys_pass_the_validator_with_one_of_each_primitive() -> None:
    assert validate_scene(one_of_each()) == []
