from __future__ import annotations

import unittest

import numpy as np

from gemmy.color_schemes import ElementEntry
from gemmy.compile.bonds import build_neighbor_graph, cell_array, complete_ligand, completion_rules, find_bonds
from gemmy.compile.displacements import make_displacements
from gemmy.compile.far_atoms import far_mask
from gemmy.compile.materials import MaterialTable, ResolvedStyle, style_for
from gemmy.compile.polyhedra import find_polyhedra
from gemmy.compile.rule_styles import styled_bond
from gemmy.compile.sites import Site, build_sites, select_sites, unit_cell_atoms
from gemmy.config import BondRule, ElementStyle, PolyhedronRule, SceneConfig, scene_config_from_dict
from gemmy.model.wire import MaterialStyle
from gemmy.readers.record import AtomRecord, Structure


def _site(index: int, element: str, pos: tuple[float, float, float], key: str | None = None) -> Site:
    return Site(index=index, element=element, label=key or element, fractional=pos, position=pos)


def _water() -> Structure:
    # O at origin, two H at ~0.96 A, in a 10 A box.
    return Structure(
        comment="w",
        lattice=((10.0, 0, 0), (0, 10.0, 0), (0, 0, 10.0)),
        pbc=(False, False, False),
        atoms=[
            AtomRecord("O", (0.0, 0.0, 0.0)),
            AtomRecord("H", (0.096, 0.0, 0.0), style_key="H1"),
            AtomRecord("H", (0.0, 0.096, 0.0)),
        ],
    )


def _tetrahedron() -> Structure:
    """A Si center (label SiA) with three O ligands labeled Oa and one labeled Ob, in a 10 A box."""
    corners = [(1, 1, 1), (1, -1, -1), (-1, 1, -1), (-1, -1, 1)]
    keys = ["Oa", "Oa", "Oa", "Ob"]
    atoms = [AtomRecord("Si", (0.5, 0.5, 0.5), style_key="SiA")]
    for (x, y, z), key in zip(corners, keys, strict=True):
        atoms.append(AtomRecord("O", (0.5 + 0.09 * x, 0.5 + 0.09 * y, 0.5 + 0.09 * z), style_key=key))
    return Structure(
        comment="t", lattice=((10.0, 0, 0), (0, 10.0, 0), (0, 0, 10.0)), pbc=(False, False, False), atoms=atoms
    )


class TestStages(unittest.TestCase):
    def test_an_element_rule_matches_every_label_of_the_element(self) -> None:
        s = _water()
        atoms = unit_cell_atoms(s, (True, True, True))
        sites = build_sites(s, atoms, far_mask(atoms, 0.0))
        by_index = {x.index: x for x in sites}
        graph = build_neighbor_graph(atoms, 1.2)
        rules = [BondRule(a="O", b="H", match="elements", min_distance=0.8, max_distance=1.2)]
        bonds = find_bonds(sites, by_index, graph, rules, cell_array(atoms))
        self.assertEqual(sorted(b.b.index for b in bonds), [1, 2])  # H1 and H, both hydrogens
        by_label = [BondRule(a="O", b="H", min_distance=0.8, max_distance=1.2)]
        self.assertEqual([b.b.index for b in find_bonds(sites, by_index, graph, by_label, cell_array(atoms))], [2])

    def test_an_element_rule_and_a_label_rule_for_one_pair_both_draw(self) -> None:
        s = _water()
        atoms = unit_cell_atoms(s, (True, True, True))
        sites = build_sites(s, atoms, far_mask(atoms, 0.0))
        by_index = {x.index: x for x in sites}
        graph = build_neighbor_graph(atoms, 1.2)
        element = BondRule(a="O", b="H", match="elements", min_distance=0.8, max_distance=1.2, radius=0.1)
        label = BondRule(a="O", b="H1", min_distance=0.9, max_distance=1.0, radius=0.2)
        for rules in ([element, label], [label, element]):  # no rule claims a pair: the list order does not matter
            bonds = find_bonds(sites, by_index, graph, rules, cell_array(atoms))
            self.assertEqual(sorted((b.b.index, b.rule.radius) for b in bonds), [(1, 0.1), (1, 0.2), (2, 0.1)])

    def test_two_overlapping_element_rules_both_draw(self) -> None:
        s = _water()
        atoms = unit_cell_atoms(s, (True, True, True))
        sites = build_sites(s, atoms, far_mask(atoms, 0.0))
        by_index = {x.index: x for x in sites}
        graph = build_neighbor_graph(atoms, 1.2)
        rules = [
            BondRule(a="O", b="H", match="elements", min_distance=0.8, max_distance=1.0, radius=0.1),
            BondRule(a="O", b="H", match="elements", min_distance=0.9, max_distance=1.2, radius=0.2),
        ]
        bonds = find_bonds(sites, by_index, graph, rules, cell_array(atoms))
        self.assertEqual(sorted((b.b.index, b.rule.radius) for b in bonds), [(1, 0.1), (1, 0.2), (2, 0.1), (2, 0.2)])

    def test_except_leaves_a_name_out_of_a_bond_rule(self) -> None:
        s = _water()
        atoms = unit_cell_atoms(s, (True, True, True))
        sites = build_sites(s, atoms, far_mask(atoms, 0.0))
        by_index = {x.index: x for x in sites}
        graph = build_neighbor_graph(atoms, 1.2)
        rule = {"a": "O", "b": "H", "match": "elements", "min": 0.8, "max": 1.2}
        for left_out, bonded in ((["He"], [1, 2]), (["H"], [])):  # an element or a label
            (bond_rule,) = scene_config_from_dict({"bonds": [{**rule, "except": left_out}]}).bonds
            bonds = find_bonds(sites, by_index, graph, [bond_rule], cell_array(atoms))
            self.assertEqual(sorted(b.b.index for b in bonds), bonded)

    def test_except_leaves_a_label_out_of_a_polyhedron_rule(self) -> None:
        s = _tetrahedron()
        atoms = unit_cell_atoms(s, (False, False, False))
        sites = build_sites(s, atoms, far_mask(atoms, 0.0))
        by_index = {x.index: x for x in sites}
        graph = build_neighbor_graph(atoms, 2.0)
        raw = {"center": "SiA", "ligands": ["Oa", "Ob"], "min": 0, "max": 2, "min_coordination": 3}
        (rule,) = scene_config_from_dict({"polyhedra": [{**raw, "except": ["Ob"]}]}).polyhedra
        (shell,) = find_polyhedra(sites[:1], by_index, graph, [rule], cell_array(atoms))
        self.assertEqual(sorted(site.label for site in shell.ligands), ["Oa", "Oa", "Oa"])

    def test_style_rules_cascade_by_level_then_by_order(self) -> None:
        o, h1 = _site(0, "O", (0.0, 0.0, 0.0)), _site(1, "H", (0.9, 0.0, 0.0), key="H1")
        window = {"min_distance": 0.8, "max_distance": 1.2}
        geometry = BondRule(a="O", b="H1", **window)
        red = (1.0, 0.0, 0.0, 1.0)
        element = BondRule(a="O", b="H", match="elements", radius=0.1, color=red)
        later_element = BondRule(a="O", b="H", match="elements", radius=0.15)
        label = BondRule(a="O", b="H1", radius=0.2)
        styled = styled_bond(geometry, [label, element, later_element], o, h1)
        # radius: the label rule beats both element rules; color: only the first element rule sets it
        self.assertEqual((styled.radius, styled.color), (0.2, red))
        self.assertEqual(styled_bond(geometry, [element, later_element], o, h1).radius, 0.15)  # equal level: the later
        self.assertEqual(styled_bond(BondRule(a="O", b="H1", radius=0.3, **window), [label], o, h1).radius, 0.3)
        other = _site(2, "H", (0.9, 0.0, 0.0))  # a label the style rule does not name
        self.assertEqual(styled_bond(geometry, [label], o, other).radius, geometry.radius)

    def test_two_polyhedron_rules_on_one_center_build_two_shells(self) -> None:
        s = _tetrahedron()
        atoms = unit_cell_atoms(s, (False, False, False))
        sites = build_sites(s, atoms, far_mask(atoms, 0.0))
        by_index = {x.index: x for x in sites}
        graph = build_neighbor_graph(atoms, 2.0)
        cell = cell_array(atoms)
        element = PolyhedronRule(
            center="Si", ligands=frozenset({"O"}), match="elements", min_distance=0, max_distance=2
        )
        label = PolyhedronRule(
            center="SiA", ligands=frozenset({"Oa"}), min_distance=0, max_distance=2, min_coordination=3
        )
        shells = find_polyhedra(sites[:1], by_index, graph, [element, label], cell)
        self.assertEqual([(spec.rule, len(spec.ligands)) for spec in shells], [(element, 4), (label, 3)])

    def test_a_ligand_named_twice_is_one_ligand_of_the_shell(self) -> None:
        s = _tetrahedron()
        atoms = unit_cell_atoms(s, (False, False, False))
        sites = build_sites(s, atoms, far_mask(atoms, 0.0))
        by_index = {x.index: x for x in sites}
        graph = build_neighbor_graph(atoms, 2.0)
        rule = PolyhedronRule(
            center="SiA", ligands=frozenset({"Oa", "Ob"}), min_distance=0, max_distance=2, min_coordination=4
        )
        (shell,) = find_polyhedra(sites[:1], by_index, graph, [rule, rule], cell_array(atoms))[:1]
        self.assertEqual(sorted(site.index for site in shell.ligands), [1, 2, 3, 4])

    def test_build_sites_style_keys(self) -> None:
        s = _water()
        atoms = unit_cell_atoms(s, (True, True, True))
        sites = build_sites(s, atoms, far_mask(atoms, 0.0))
        self.assertEqual(len(sites), 3)
        self.assertEqual(sites[1].label, "H1")

    def test_select_sites_limits(self) -> None:
        sites = [_site(0, "O", (0, 0, 0)), _site(1, "O", (5, 0, 0))]
        self.assertEqual(len(select_sites(sites, None)), 2)
        self.assertEqual([x.index for x in select_sites(sites, {"x": (-1, 1)})], [0])

    def test_style_lookup_order(self) -> None:
        cfg = SceneConfig(
            elements={
                "H1": ElementStyle(radius=1.0),
                "H": ElementStyle(radius=2.0),
                "default": ElementStyle(radius=3.0),
            }
        )
        self.assertEqual(style_for(cfg, _site(0, "H", (0, 0, 0), "H1"), {}).radius, 1.0)
        self.assertEqual(style_for(cfg, _site(0, "H", (0, 0, 0)), {}).radius, 2.0)
        # labels only: an H2 atom does not take the H1 style, nor does an H1 atom take the H style
        self.assertEqual(style_for(cfg, _site(0, "H", (0, 0, 0), "H2"), {}).radius, 3.0)
        self.assertEqual(style_for(cfg, _site(0, "C", (0, 0, 0)), {}).radius, 3.0)

    def test_element_style_precedence_is_per_field(self) -> None:
        cfg = SceneConfig(
            elements={
                "HW1": ElementStyle(color=(0.2, 0.4, 1.0, 1.0)),
                "H": ElementStyle(radius=0.9),
                "default": ElementStyle(color=(0.5, 0.5, 0.5, 1.0), radius=3.0),
            },
            element_styles={"H": ElementStyle(radius=0.25, color=(1.0, 0.0, 0.0, 1.0), material="metal")},
        )
        # HW1 sets its color: that wins. Its radius and material are the element's, not the "default" entry's.
        hw1 = style_for(cfg, _site(0, "H", (0, 0, 0), "HW1"), {})
        self.assertEqual((hw1.color, hw1.radius, hw1.material), ((0.2, 0.4, 1.0, 1.0), 0.25, "metal"))
        # HW2 has no entry: the element's fields.
        hw2 = style_for(cfg, _site(1, "H", (0, 0, 0), "HW2"), {})
        self.assertEqual((hw2.color, hw2.radius, hw2.material), ((1.0, 0.0, 0.0, 1.0), 0.25, "metal"))
        # A label spelled like an element has its own entry (elements.H) apart from the element's (element_styles.H).
        h = style_for(cfg, _site(2, "H", (0, 0, 0), "H"), {})
        self.assertEqual((h.color, h.radius, h.material), ((1.0, 0.0, 0.0, 1.0), 0.9, "metal"))
        # An element with no element style: the "default" entry, then the built-in style (the material).
        c = style_for(cfg, _site(3, "C", (0, 0, 0)), {})
        self.assertEqual((c.color, c.radius, c.material), ((0.5, 0.5, 0.5, 1.0), 3.0, "matte"))
        self.assertEqual(style_for(SceneConfig(), _site(0, "C", (0, 0, 0)), {}), ResolvedStyle())
        # An own entry that leaves a field out takes it from "default" when no element style has it.
        gap = SceneConfig(elements={"C": ElementStyle(color=(0, 1, 0, 1)), "default": ElementStyle(radius=3.0)})
        self.assertEqual(style_for(gap, _site(0, "C", (0, 0, 0)), {}).radius, 3.0)

    def test_the_scheme_is_the_layer_under_the_element_style_and_over_the_default(self) -> None:
        table = {"H": ElementEntry((1.0, 1.0, 1.0, 1.0), 0.2)}
        cfg = SceneConfig(
            elements={"default": ElementStyle(color=(0.5, 0.5, 0.5, 1.0), radius=3.0)},
            element_styles={"H": ElementStyle(radius=0.9)},
        )
        h = style_for(cfg, _site(0, "H", (0, 0, 0)), table)
        self.assertEqual((h.color, h.radius), ((1.0, 1.0, 1.0, 1.0), 0.9))
        # An element the scheme lacks takes the "default" entry, as an element with no entry always did.
        x = style_for(cfg, _site(0, "X", (0, 0, 0)), table)
        self.assertEqual((x.color, x.radius), ((0.5, 0.5, 0.5, 1.0), 3.0))

    def test_element_styles_keys_are_element_symbols(self) -> None:
        with self.assertRaises(ValueError):
            scene_config_from_dict({"element_styles": {"HW1": {"radius": 0.3}}})
        with self.assertRaises(ValueError):
            scene_config_from_dict({"element_styles": {"h": {"radius": 0.3}}})
        cfg = scene_config_from_dict({"element_styles": {"H": {"radius": 0.3}}})
        self.assertEqual(cfg.element_styles["H"].radius, 0.3)
        self.assertIsNone(cfg.element_styles["H"].color)

    def test_material_variants(self) -> None:
        m = MaterialTable({"bond": MaterialStyle(base_color=(1, 0, 0, 1))})
        self.assertEqual(m.resolve("bond", (1, 0, 0, 1)), "bond")
        variant = m.resolve("bond", (0, 1, 0, 1))
        self.assertNotEqual(variant, "bond")
        self.assertEqual(variant, m.resolve("bond", (0, 1, 0, 1)))

    def test_bonds_and_completion(self) -> None:
        s = _water()
        atoms = unit_cell_atoms(s, (True, True, True))
        sites = build_sites(s, atoms, far_mask(atoms, 0.0))
        by_index = {x.index: x for x in sites}
        cell = cell_array(atoms)
        rules = [BondRule(a="O", b="H", min_distance=0.8, max_distance=1.2, complete="polyhedra")]
        graph = build_neighbor_graph(atoms, 1.2)
        # The rule names the label "H" only: the H1 atom (sites[1]) is not bonded by it.
        bonds = find_bonds(sites, by_index, graph, rules, cell)
        self.assertEqual([b.b.index for b in bonds], [2])
        sec = completion_rules(rules)
        self.assertEqual(len(sec), 1)  # complete=polyhedra
        done = complete_ligand(sites[0], by_index, graph, sec, cell)
        self.assertEqual([(d.partner.element, d.partner.label) for d in done], [("H", "H")])
        # the H ligand completes to its O; the H1 ligand matches no rule, so it completes to nothing
        self.assertEqual([d.partner.element for d in complete_ligand(sites[2], by_index, graph, sec, cell)], ["O"])
        self.assertEqual(complete_ligand(sites[1], by_index, graph, sec, cell), [])
        self.assertEqual(
            completion_rules([BondRule(a="O", b="H", min_distance=0.8, max_distance=1.2, complete="ends")]), []
        )
        self.assertEqual(build_neighbor_graph(atoms, 0.0), {})

    def test_polyhedra_octahedron(self) -> None:
        pts = [(2, 0, 0), (-2, 0, 0), (0, 2, 0), (0, -2, 0), (0, 0, 2), (0, 0, -2)]
        s = Structure(
            comment="oct",
            lattice=((20.0, 0, 0), (0, 20.0, 0), (0, 0, 20.0)),
            pbc=(False, False, False),
            atoms=[AtomRecord("Al", (0.5, 0.5, 0.5))]
            + [AtomRecord("O", (0.5 + x / 20, 0.5 + y / 20, 0.5 + z / 20)) for x, y, z in pts],
        )
        atoms = unit_cell_atoms(s, (True, True, True))
        sites = build_sites(s, atoms, far_mask(atoms, 0.0))
        by_index = {x.index: x for x in sites}
        rule = PolyhedronRule(center="Al", ligands={"O"}, min_distance=1.5, max_distance=2.5, min_coordination=6)
        graph = build_neighbor_graph(atoms, 2.5)
        specs = find_polyhedra(sites, by_index, graph, [rule], cell_array(atoms))
        self.assertEqual(len(specs), 1)
        self.assertEqual(len(specs[0].ligands), 6)
        self.assertEqual(len(specs[0].faces), 8)
        self.assertEqual(specs[0].name, "AlO6")
        rule_strict = PolyhedronRule(center="Al", ligands={"O"}, min_distance=1.5, max_distance=2.5, min_coordination=7)
        self.assertEqual(find_polyhedra(sites, by_index, graph, [rule_strict], cell_array(atoms)), [])

    def test_displacements_scale_zero_and_missing_vectors(self) -> None:
        sites = [_site(0, "O", (0, 0, 0)), _site(1, "O", (1, 0, 0)), _site(2, "O", (2, 0, 0))]
        arrows = make_displacements(sites, {0: (0.1, 0, 0), 1: (0, 0, 0)}, 2.0, "weird")
        # site 1 has a zero vector (skipped); site 2 has none
        self.assertEqual([a.site.index for a in arrows], [0])
        self.assertAlmostEqual(arrows[0].vector[0], 0.2)
        self.assertEqual(arrows[0].mode, "arrow")


class TestWrap(unittest.TestCase):
    def test_snap_and_wrap(self) -> None:
        from gemmy.compile.sites import snap_sites, wrap_sites

        cell = np.eye(3) * 10.0
        near = Site(0, "O", "O", (0.99999, -0.00003, 1.25), (9.9999, -0.0003, 12.5))
        snapped = snap_sites([near], cell, 1e-4, (True, True, False))[0]
        self.assertEqual(snapped.fractional, (1.0, 0.0, 1.25))
        wrapped = wrap_sites([snapped], cell, (True, True, False))[0]
        self.assertEqual(wrapped.fractional, (0.0, 0.0, 1.25))  # z not periodic: untouched
        self.assertEqual(wrapped.shift, (-1, 0, 0))
        self.assertAlmostEqual(wrapped.position[0], 0.0)
        # eps = 0 does not snap
        self.assertEqual(snap_sites([near], cell, 0.0, (True, True, False))[0].fractional, near.fractional)


def test_cell_box_is_the_window_in_fractions_of_the_unit_cell():
    import numpy as np

    from gemmy.compile.lattice import cell_box

    cell = np.diag([4.0, 3.0, 2.0])
    assert cell_box(cell, {}) == ((0.0, 0.0, 0.0), ((4.0, 0.0, 0.0), (0.0, 3.0, 0.0), (0.0, 0.0, 2.0)))
    origin, vectors = cell_box(cell, {"c": (0.25, 0.75)})
    assert origin == (0.0, 0.0, 0.5) and vectors[2] == (0.0, 0.0, 1.0)
    origin, vectors = cell_box(cell, {"a": (-1.0, 2.0)})  # a window past the cell on both sides
    assert origin == (-4.0, 0.0, 0.0) and vectors[0] == (12.0, 0.0, 0.0)


def test_the_scene_always_holds_the_unit_cell_and_the_window():
    from gemmy.compile.assemble_frame import compile_structure

    structure = Structure(
        "c", ((4.0, 0, 0), (0, 3.0, 0), (0, 0, 2.0)), (True, True, True), [AtomRecord("C", (0.5, 0.5, 0.5))]
    )

    def compile_with(cells: dict) -> dict:
        return compile_structure(structure, scene_config_from_dict(cells), {}, None)

    whole = compile_with({})
    assert whole["cell"]["origin"] == [0.0, 0.0, 0.0] and whole["cell"]["vectors"][0] == [4.0, 0.0, 0.0]
    assert whole["display_box"] == whole["cell"]  # the window is always in the scene, even when it is the unit cell
    explicit = compile_with({"cells": {"box": {"a": [0, 1]}}})
    assert explicit["display_box"] == explicit["cell"]
    wide = compile_with({"cells": {"box": {"a": [0, 2]}}})
    assert wide["cell"] == whole["cell"]  # the unit cell does not follow the window
    assert wide["display_box"]["vectors"][0] == [8.0, 0.0, 0.0]
