"""The keyed assembler (compile/assemble.py, phase-4 contract §4 and §6) on hand-built sites: every document it writes
passes validate_scene, and the dedup and coverage rules are the static assembler's (one bond per rule per pair, a
covered bond dropped, a hidden atom keeping its point). Material ids are definition text with JS String(n) numbers
(R13.1).

Twin of web/test/engine/assemble.test.ts: the same cases with the same expected values.
"""

from __future__ import annotations

import json
from typing import Any

from gemmy.compile.assemble import Coloring, KeyedAssembler, order_records
from gemmy.compile.bonds import BondSpec
from gemmy.compile.clusters import ClusterSpec
from gemmy.compile.displacements import ArrowSpec
from gemmy.compile.material_ids import js_number
from gemmy.compile.polyhedra import Covered, PolyhedronSpec
from gemmy.compile.sites import Site, point_key
from gemmy.config import SceneConfig, scene_config_from_dict
from gemmy.model.scene import validate_scene

CELL = [[10, 0, 0], [0, 10, 0], [0, 0, 10]]
HEADER: dict[str, Any] = {
    "cell": {"origin": [0, 0, 0], "vectors": CELL},
    "origin": [0, 0, 0],
    "display_box": {"origin": [0, 0, 0], "vectors": CELL},
    "made_up_box": {"origin": [0, 0, 0], "vectors": CELL},
    "source_comment": "",
}
C_C = {"a": "C", "b": "C", "match": "elements", "min": 0, "max": 1.6}
NO_COVER = Covered(set(), set())


def site(
    index: int,
    element: str,
    fractional: tuple[float, float, float],
    shift: tuple[int, int, int] = (0, 0, 0),
    label: str | None = None,
) -> Site:
    """A site of a 10 A cubic cell: its position is its fraction times the cell."""
    return Site(
        index=index,
        element=element,
        label=element if label is None else label,
        fractional=fractional,
        position=(fractional[0] * 10, fractional[1] * 10, fractional[2] * 10),
        shift=shift,
        copy=False,
    )


def config_of(fields: dict[str, Any]) -> SceneConfig:
    """A config from its JSON; the schema fills the defaults."""
    return scene_config_from_dict(json.loads(json.dumps(fields)))


def assembler_for(
    config: SceneConfig, covered: Covered = NO_COVER, wrap: dict[int, tuple[int, int, int]] | None = None
) -> KeyedAssembler:
    coloring = Coloring(config, {}, {})
    return KeyedAssembler(coloring, wrap or {}, covered)


def test_orders_its_records_as_a_sample_does_whatever_order_they_were_added_in() -> None:
    config = config_of({"bonds": [C_C]})
    asm = assembler_for(config)
    a = site(0, "C", (0.1, 0.1, 0.1))
    b = site(1, "C", (0.25, 0.1, 0.1))
    asm.add_site(b)
    asm.add_site(a)
    asm.add_bond(BondSpec(a=a, b=b, rule=config.bonds[0]))

    doc = asm.to_document(HEADER)
    assert [p["key"] for p in doc["points"]] == ["0@0,0,0", "1@0,0,0"]
    assert [a_["key"] for a_ in doc["atoms"]] == ["0@0,0,0", "1@0,0,0"]
    assert order_records(doc) == doc


def test_writes_a_bonded_pair_as_two_points_two_atoms_and_one_bond_and_the_document_validates() -> None:
    config = config_of({"bonds": [C_C]})
    asm = assembler_for(config)
    a = site(0, "C", (0.1, 0.1, 0.1))
    b = site(1, "C", (0.25, 0.1, 0.1))
    asm.add_site(a)
    asm.add_site(b)
    asm.add_bond(BondSpec(a=a, b=b, rule=config.bonds[0]))

    doc = asm.to_document(HEADER)
    assert validate_scene(doc) == []
    assert doc["schema_version"] == 6
    assert [p["key"] for p in doc["points"]] == ["0@0,0,0", "1@0,0,0"]
    assert [a_["key"] for a_ in doc["atoms"]] == ["0@0,0,0", "1@0,0,0"]
    assert len(doc["bonds"]) == 1
    bond = doc["bonds"][0]
    assert bond["key"] == "0@0,0,0|1@0,0,0|0"
    assert bond["entity"] == "0|1|0,0,0|0"
    assert bond["points"] == ["0@0,0,0", "1@0,0,0"]
    assert bond["rule"] == 0
    assert doc["rules"] == {"bonds": ["C-C"], "polyhedra": [], "clusters": []}


def test_names_a_material_by_its_base_and_its_definition_and_lists_only_the_materials_its_records_use() -> None:
    config = config_of({"bonds": [C_C]})
    asm = assembler_for(config)
    a = site(0, "C", (0.1, 0.1, 0.1))
    b = site(1, "C", (0.25, 0.1, 0.1))
    asm.add_site(a)
    asm.add_site(b)
    asm.add_bond(BondSpec(a=a, b=b, rule=config.bonds[0]))

    doc = asm.to_document(HEADER)
    used = {atom["material"] for atom in doc["atoms"]}
    for bond in doc["bonds"]:
        used.update(bond["materials"] if "materials" in bond else [bond["material"]])
    assert sorted(doc["materials"]) == sorted(used)
    for ident, material in doc["materials"].items():
        values = [
            material["type"],
            *material["base_color"],
            material["roughness"],
            material["metallic"],
            material["alpha"],
        ]
        assert ident == f"{ident.split('|')[0]}|" + ",".join(v if isinstance(v, str) else js_number(v) for v in values)
    assert doc["arrows"] == []
    assert asm.materials.resolve("bond", (0.5, 0, 0, 1)) == asm.materials.resolve("bond", (0.5, 0, 0, 1))
    assert asm.materials.resolve("bond", (0.5, 0, 0, 1)) != asm.materials.resolve("bond", (0.6, 0, 0, 1))


def test_draws_one_bond_per_rule_per_pair_and_a_second_rule_on_the_same_pair_draws_its_own() -> None:
    config = config_of({"bonds": [C_C, {**C_C, "radius": 0.3}]})
    asm = assembler_for(config)
    a = site(0, "C", (0.1, 0.1, 0.1))
    b = site(1, "C", (0.25, 0.1, 0.1))
    asm.add_site(a)
    asm.add_site(b)
    asm.add_bond(BondSpec(a=a, b=b, rule=config.bonds[0]))
    asm.add_bond(BondSpec(a=b, b=a, rule=config.bonds[0]))
    asm.add_bond(BondSpec(a=a, b=b, rule=config.bonds[1]))

    doc = asm.to_document(HEADER)
    assert validate_scene(doc) == []
    assert [bond["key"] for bond in doc["bonds"]] == ["0@0,0,0|1@0,0,0|0", "0@0,0,0|1@0,0,0|1"]
    assert [bond["rule"] for bond in doc["bonds"]] == [0, 1]


def test_drops_a_bond_a_polyhedron_covers_and_registers_no_point_for_it() -> None:
    config = config_of({"bonds": [C_C]})
    a = site(0, "C", (0.1, 0.1, 0.1))
    b = site(1, "C", (0.25, 0.1, 0.1))
    covered = Covered(set(), {frozenset((point_key(a), point_key(b)))})
    asm = assembler_for(config, covered)
    asm.add_bond(BondSpec(a=a, b=b, rule=config.bonds[0]))

    doc = asm.to_document(HEADER)
    assert validate_scene(doc) == []
    assert doc["bonds"] == []
    assert doc["points"] == []


def test_keeps_a_hidden_atoms_point_and_gives_it_no_atom_and_names_a_shifted_image_by_its_ref() -> None:
    config = config_of({"bonds": [], "elements": {"H": {"visible": False}}})
    # Atom 0 (hidden H) was wrapped by (-1, 0, 0), so its shown image is its ref "0". Atom 1 (C) was not wrapped and is
    # shown one cell over, ref "1+1_0_0".
    asm = assembler_for(config, NO_COVER, {0: (-1, 0, 0)})
    asm.add_site(site(0, "H", (0.1, 0.1, 0.1), (-1, 0, 0), "H"))
    asm.add_site(site(1, "C", (0.5, 0.1, 0.1), (1, 0, 0)))

    doc = asm.to_document(HEADER)
    assert validate_scene(doc) == []
    assert [[p["key"], p["ref"]] for p in doc["points"]] == [["0@-1,0,0", "0"], ["1@1,0,0", "1+1_0_0"]]
    assert [atom["key"] for atom in doc["atoms"]] == ["1@1,0,0"]


def test_writes_a_polyhedron_keyed_by_its_center_image_with_its_hull_over_the_ligands_in_order() -> None:
    config = config_of({"polyhedra": [{"center": "C", "ligands": ["C"], "match": "elements", "min": 0, "max": 1.6}]})
    asm = assembler_for(config)
    center = site(0, "C", (0.5, 0.5, 0.5))
    ligands = [site(1, "C", (0.6, 0.5, 0.5)), site(2, "C", (0.5, 0.6, 0.5)), site(3, "C", (0.5, 0.5, 0.6))]
    asm.add_site(center)
    for ligand in ligands:
        asm.add_site(ligand)
    spec = PolyhedronSpec(center=center, ligands=ligands, faces=[(0, 1, 2)], rule=config.polyhedra[0], name="CC3")
    asm.add_polyhedron(spec, rule_index=0, ghost=True, epoch=0, hull=0)

    doc = asm.to_document(HEADER)
    assert validate_scene(doc) == []
    assert len(doc["polyhedra"]) == 1
    assert {k: doc["polyhedra"][0][k] for k in ("key", "entity", "name", "center", "ligands", "topology")} == {
        "key": "0@0,0,0|0|0|0",
        "entity": "0|0",
        "name": "CC3",
        "center": "0@0,0,0",
        "ligands": ["1@0,0,0", "2@0,0,0", "3@0,0,0"],
        "topology": "t:0@0,0,0|0|0|0",
    }
    assert doc["topologies"] == [
        {
            "key": "t:0@0,0,0|0|0|0",
            "kind": "hull",
            "points": ["1@0,0,0", "2@0,0,0", "3@0,0,0"],
            "faces": [[0, 1, 2]],
        }
    ]


def test_writes_a_molecule_cluster_with_its_centroid_and_renumbers_faces_to_the_canonical_member_order() -> None:
    config = config_of(
        {
            "clusters": [
                {"kind": "molecule", "atoms": ["C"], "match": "elements", "min_distance": 0, "max_distance": 1.6}
            ]
        }
    )
    asm = assembler_for(config)
    # Discovery order 3, 1, 2; the canonical order is by image, so the face [0, 1, 2] becomes [2, 0, 1].
    members = [site(3, "C", (0.2, 0.2, 0.2)), site(1, "C", (0.3, 0.2, 0.2)), site(2, "C", (0.2, 0.3, 0.2))]
    spec = ClusterSpec(
        members=members,
        centroid=(2, 2, 2),
        centroid_fractional=(0.2, 0.2, 0.2),
        faces=[(0, 1, 2)],
        rule=config.clusters[0],
        name="C3",
    )
    asm.add_cluster(spec, rule_index=0, ghost=False)

    doc = asm.to_document(HEADER)
    assert validate_scene(doc) == []
    assert doc["clusters"][0] == {
        **doc["clusters"][0],
        "key": "0|1@0,0,0|2@0,0,0|3@0,0,0",
        "members": ["1@0,0,0", "2@0,0,0", "3@0,0,0"],
        "centroid": "c:0|1@0,0,0|2@0,0,0|3@0,0,0",
        "rule": 0,
    }
    assert doc["topologies"][0]["kind"] == "hull"
    assert doc["topologies"][0]["faces"] == [[2, 0, 1]]
    computed = next(p for p in doc["points"] if p["key"].startswith("c:"))
    assert (computed["element"], computed["ref"]) == ("", "")


def test_writes_a_ring_whose_topology_ends_in_its_centroid() -> None:
    config = config_of(
        {"clusters": [{"kind": "ring", "atoms": ["C"], "match": "elements", "min_distance": 0, "max_distance": 1.6}]}
    )
    asm = assembler_for(config)
    members = [site(i, "C", (0.1 * i, 0.2, 0.2)) for i in range(4)]
    spec = ClusterSpec(
        members=members,
        centroid=(1, 1, 1),
        centroid_fractional=(0.2, 0.2, 0.2),
        faces=[(0, 1, 4), (1, 2, 4), (2, 3, 4), (3, 0, 4)],
        rule=config.clusters[0],
        name="C4",
    )
    asm.add_cluster(spec, rule_index=0, ghost=False)

    doc = asm.to_document(HEADER)
    assert validate_scene(doc) == []
    assert doc["topologies"][0]["kind"] == "ring"
    assert len(doc["topologies"][0]["points"]) == 5
    assert doc["topologies"][0]["points"][4] == doc["clusters"][0]["centroid"]


def test_writes_an_arrow_keyed_by_its_start_image_and_group_sharing_the_bond_material() -> None:
    config = config_of({"bonds": []})
    asm = assembler_for(config)
    start = site(0, "C", (0.1, 0.1, 0.1))
    asm.add_site(start)
    asm.add_arrows([(ArrowSpec(site=start, vector=(0, 0, 1), mode="arrow", anchor="tip"), 0)])

    doc = asm.to_document(HEADER)
    assert validate_scene(doc) == []
    assert len(doc["arrows"]) == 1
    arrow = doc["arrows"][0]
    assert (arrow["key"], arrow["entity"], arrow["point"], arrow["vector"]) == (
        "0@0,0,0|0",
        "0|0",
        "0@0,0,0",
        [0, 0, 1],
    )
    assert arrow["material"] in doc["materials"]
