"""Placement groups and the wrap shifts of one frame (compile/groups.py, phase-4 contract §1.2 and §3).

Ported from web/test/engine/groups.test.ts and context.test.ts: the cases that need one frame only (the run's
centering and fragments are not here). Each bond is given as its two directed neighbor pairs, as the neighbor
search returns them."""

from __future__ import annotations

import pytest

from gemmy.compile.bonds import Neighbor, NeighborGraph
from gemmy.compile.groups import (
    PlacementGroup,
    membership_cutoff,
    n_from_ref,
    placement_groups,
    ref_from_n,
    wrap_shifts,
)
from gemmy.config import BondRule, CellConfig, SceneConfig
from gemmy.readers.record import AtomRecord, Structure

PERIODIC = (True, True, True)
CUBE = ((1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0))
EPS = 1e-4


def atom(element: str, fractional: tuple[float, float, float]) -> AtomRecord:
    return AtomRecord(element=element, fractional=fractional, style_key=element)


def structure_of(atoms, pbc=PERIODIC, residues=None) -> Structure:
    return Structure(
        comment="synthetic",
        lattice=CUBE,
        pbc=pbc,
        atoms=atoms,
        residues=None if residues is None else tuple(residues),
    )


def graph_of(bonds) -> NeighborGraph:
    """The neighbor graph of bonds (a, b, S, d): each bond gives its two directed edges, a self-image bond both."""
    graph: NeighborGraph = {}
    for a, b, shift, distance in bonds:
        graph.setdefault(a, []).append(Neighbor(b, shift, distance))
        graph.setdefault(b, []).append(Neighbor(a, (-shift[0], -shift[1], -shift[2]), distance))
    return graph


def config_of(bonds: list[BondRule], whole_molecules: bool | None = None) -> SceneConfig:
    return SceneConfig(
        cell=CellConfig(periodic=PERIODIC, whole_molecules=whole_molecules),
        bonds=bonds,
    )


C_C = BondRule(a="C", b="C", match="elements", min_distance=0.0, max_distance=1.6)
FE_O = BondRule(a="Fe", b="O", match="elements", min_distance=0.0, max_distance=2.5)


def groups_of(structure: Structure, bonds, neighbors: NeighborGraph, config: SceneConfig | None = None):
    return placement_groups(
        structure,
        config if config is not None else config_of(bonds),
        PERIODIC,
        neighbors,
    )


# Membership and offsets


def test_a_molecule_split_across_a_periodic_face_gets_consistent_offsets() -> None:
    # Chain A(0.9) - B(0.1) - C(0.2): the A-B bond crosses the face at x = 1, the B-C bond does not.
    structure = structure_of([atom("C", (0.9, 0, 0)), atom("C", (0.1, 0, 0)), atom("C", (0.2, 0, 0))])
    neighbors = graph_of([(0, 1, (1, 0, 0), 0.2), (1, 2, (0, 0, 0), 0.1)])
    result = groups_of(structure, [C_C], neighbors)

    assert len(set(result.group.tolist())) == 1
    assert result.groups == [PlacementGroup(lowest=0, infinite=False, residue_only=False)]
    # Offsets follow the bonds: B is one cell over from A, and C is reached from B with no shift.
    assert result.offset.tolist() == [[0, 0, 0], [1, 0, 0], [1, 0, 0]]


def test_a_chain_that_winds_through_the_cell_is_infinite_and_its_atoms_are_placed_alone() -> None:
    # Atoms 0-1-2 form a ring whose last bond reaches the image of atom 0 one cell over.
    structure = structure_of([atom("C", (0.1, 0, 0)), atom("C", (0.4, 0, 0)), atom("C", (0.7, 0, 0))])
    neighbors = graph_of([(0, 1, (0, 0, 0), 0.3), (1, 2, (0, 0, 0), 0.3), (2, 0, (1, 0, 0), 0.4)])
    result = groups_of(structure, [C_C], neighbors)

    assert result.groups == [PlacementGroup(lowest=0, infinite=True, residue_only=False)]
    assert len(set(result.group.tolist())) == 1
    assert result.offset.tolist() == [[0, 0, 0], [0, 0, 0], [0, 0, 0]]


def test_a_bond_from_an_atom_to_its_own_image_is_infinite() -> None:
    structure = structure_of([atom("C", (0.5, 0, 0))])
    neighbors = graph_of([(0, 0, (1, 0, 0), 1.0)])
    result = groups_of(structure, [C_C], neighbors)

    assert result.groups == [PlacementGroup(lowest=0, infinite=True, residue_only=False)]
    assert result.offset.tolist() == [[0, 0, 0]]


def test_a_diatomic_straddling_the_face_at_0_95_and_0_05_is_one_molecule() -> None:
    structure = structure_of([atom("Fe", (0.95, 0.5, 0.5)), atom("O", (0.05, 0.5, 0.5))])
    neighbors = graph_of([(0, 1, (1, 0, 0), 0.1)])
    result = groups_of(structure, [FE_O], neighbors)

    assert result.groups == [PlacementGroup(lowest=0, infinite=False, residue_only=False)]
    assert result.offset.tolist() == [[0, 0, 0], [1, 0, 0]]
    # The unwrapped molecule is compact: 0.95 and 0.05 + 1.
    assert structure.atoms[1].fractional[0] + result.offset[1][0] == pytest.approx(1.05)


def test_a_bond_outside_its_rule_s_window_does_not_join_atoms() -> None:
    structure = structure_of([atom("Fe", (0.2, 0, 0)), atom("O", (0.6, 0, 0))])
    # max 2.5 is inclusive; 2.6 is outside.
    inside = groups_of(structure, [FE_O], graph_of([(0, 1, (0, 0, 0), 0.4)]))
    outside = groups_of(structure, [FE_O], graph_of([(0, 1, (0, 0, 0), 2.6)]))

    assert inside.group[0] == inside.group[1]
    assert inside.groups[inside.group[0]].lowest == 0
    assert outside.group[0] != outside.group[1]


def test_membership_cutoff_includes_hidden_rules() -> None:
    hidden = BondRule(a="Na", b="Cl", match="elements", min_distance=0.0, max_distance=9.0, visible=False)
    assert membership_cutoff([FE_O, C_C]) == 2.5
    assert membership_cutoff([FE_O, C_C, hidden]) == 9.0
    assert membership_cutoff([]) == 0.0


# Residues


def test_a_mixed_system_keeps_bonded_molecules_and_residue_only_water_apart() -> None:
    # Atoms 0-1: a Fe-O bond. Atoms 2-4: a water with no rule that bonds it, given only by its residue.
    structure = structure_of(
        [
            atom("Fe", (0.3, 0.3, 0.3)),
            atom("O", (0.4, 0.3, 0.3)),
            atom("O", (0.9, 0.5, 0.5)),
            atom("H", (0.02, 0.5, 0.5)),
            atom("H", (0.8, 0.5, 0.5)),
        ],
        residues=[0, 0, 2, 2, 2],
    )
    # The water's O-H pair is in the search, but no rule draws it.
    neighbors = graph_of([(0, 1, (0, 0, 0), 0.1), (2, 3, (0, 0, 0), 0.96)])
    result = groups_of(structure, [FE_O], neighbors)

    assert result.group[0] == result.group[1]
    assert result.groups[result.group[0]] == PlacementGroup(lowest=0, infinite=False, residue_only=False)
    assert result.group[2] == result.group[3] == result.group[4]
    assert result.groups[result.group[2]] == PlacementGroup(lowest=2, infinite=False, residue_only=True)
    # H at 0.02 unwraps to 1.02 next to O at 0.9; H at 0.8 stays put.
    assert result.offset[2:5].tolist() == [[0, 0, 0], [1, 0, 0], [0, 0, 0]]


def test_a_residue_atom_at_exactly_plus_0_5_from_its_first_atom_gets_offset_minus_1() -> None:
    structure = structure_of([atom("C", (0.2, 0.5, 0.5)), atom("H", (0.7, 0.5, 0.5))], residues=[0, 0])
    result = groups_of(structure, [], graph_of([]))

    assert result.group[0] == result.group[1]
    assert result.offset.tolist() == [[0, 0, 0], [-1, 0, 0]]


def test_a_residue_offset_is_zero_on_an_open_axis() -> None:
    structure = structure_of(
        [atom("C", (0.2, 0.5, 0.5)), atom("H", (0.7, 0.5, 0.5))],
        pbc=(False, True, True),
        residues=[0, 0],
    )
    result = placement_groups(structure, config_of([]), (False, True, True), graph_of([]))

    assert result.offset.tolist() == [[0, 0, 0], [0, 0, 0]]


def test_a_file_with_residues_keeps_its_molecules_whole_by_default_a_crystal_does_not() -> None:
    water = structure_of([atom("O", (0.1, 0.1, 0.1))], pbc=(False, False, False), residues=[0])
    crystal = structure_of([atom("Fe", (0.1, 0.1, 0.1))])
    empty = graph_of([])

    assert groups_of(water, [], empty).whole_molecules is True
    assert groups_of(crystal, [], empty).whole_molecules is False


def test_the_whole_molecules_setting_overrides_the_file_s_kind() -> None:
    water = structure_of([atom("O", (0.1, 0.1, 0.1))], pbc=(False, False, False), residues=[0])
    assert groups_of(water, [], graph_of([]), config_of([], whole_molecules=False)).whole_molecules is False


# Wrap shifts and refs (context.ts, one frame)


def test_an_atom_at_0_99996_has_wrap_shift_minus_1_so_ref_5_names_n_minus_1() -> None:
    structure = structure_of([atom("C", (0.99996, 0.5, 0.5))])
    wrap = wrap_shifts(structure, PERIODIC, EPS)
    assert wrap == [(-1, 0, 0)]
    assert n_from_ref((0, 0, 0), wrap[0]) == (-1, 0, 0)


def test_a_structure_s_wrap_shifts_come_from_its_unshifted_frame_1() -> None:
    structure = structure_of([atom("C", (0.3, 0.5, 0.5)), atom("C", (1.2, 0.5, 0.5))])
    # 0.3 stays in the cell; 1.2 wraps by -1.
    assert wrap_shifts(structure, PERIODIC, EPS) == [(0, 0, 0), (-1, 0, 0)]


def test_a_wrap_shift_is_zero_on_an_open_axis() -> None:
    structure = structure_of([atom("C", (1.2, 1.2, 1.2))], pbc=(False, True, True))
    assert wrap_shifts(structure, (False, True, True), EPS) == [(0, -1, -1)]


def test_n_is_ref_shift_plus_wrap_shift_and_back() -> None:
    assert n_from_ref((2, -1, 0), (-1, 0, 3)) == (1, -1, 3)
    assert ref_from_n((1, -1, 3), (-1, 0, 3)) == (2, -1, 0)
    wrap = (1, -2, 0)
    for ref in [(0, 0, 0), (3, 1, -4)]:
        assert ref_from_n(n_from_ref(ref, wrap), wrap) == ref


def test_a_hidden_bond_still_places_its_molecule() -> None:
    structure = structure_of([atom("Fe", (0.95, 0.5, 0.5)), atom("O", (0.05, 0.5, 0.5))])
    neighbors = graph_of([(0, 1, (1, 0, 0), 0.1)])
    hidden = BondRule(a="Fe", b="O", match="elements", min_distance=0.0, max_distance=2.5, visible=False)
    result = groups_of(structure, [hidden], neighbors)
    assert result.group.tolist() == [0, 0]
    assert result.offset.tolist() == [[0, 0, 0], [1, 0, 0]]
