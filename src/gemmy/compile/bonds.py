"""Bonds: neighbor search, rule matching, bond detection, secondary completion and
closing, the last pass over the final shown set."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from ase import Atoms
from ase.neighborlist import neighbor_list

from ..config import BondRule, SceneConfig
from .far_atoms import far_mask
from .sites import PointKey, Site, is_excepted, point_key, rule_name_matches, within_window

# The neighbor lists are strict (ASE and fastatoms return distances below the cutoff), but the rules match inclusively
# (min <= d <= max). The search radius is wider than the longest max by this relative margin, so a neighbor exactly at
# a rule's max is found; the rules still compare exactly. Mirrored in web/src/build/rules/bonds.ts.
NEIGHBOR_CUTOFF_MARGIN = 1e-9


@dataclass(frozen=True, slots=True)
class Neighbor:
    index: int
    shift: tuple[int, int, int]
    distance: float


NeighborGraph = dict[int, list[Neighbor]]


def bond_cutoff(config: SceneConfig) -> float:
    """The neighbor search radius: the longest bond, polyhedron or cluster rule, widened by
    NEIGHBOR_CUTOFF_MARGIN (0.0 when there is none)."""
    bond_reach = max((r.max_distance for r in config.bonds), default=0.0)
    polyhedron_reach = max((r.max_distance for r in config.polyhedra), default=0.0)
    cluster_reach = max((r.max_distance for r in config.clusters), default=0.0)
    return max(bond_reach, polyhedron_reach, cluster_reach) * (1 + NEIGHBOR_CUTOFF_MARGIN)


def build_neighbor_graph(atoms: Atoms, cutoff: float) -> NeighborGraph:
    """The neighbors of every atom within the cutoff, in the atoms' own (file) indices. The far atoms (far_mask) are not
    searched: they have no neighbors and are no one's."""
    if cutoff <= 0:
        return {}
    searched = np.setdiff1d(np.arange(len(atoms)), far_mask(atoms, cutoff).atoms)
    i_idx, j_idx, shifts, distances = neighbor_list("ijSd", atoms[searched], cutoff)
    i_idx, j_idx = searched[i_idx], searched[j_idx]
    graph: NeighborGraph = {}
    for n in range(len(i_idx)):
        s = shifts[n]
        shift = (int(s[0]), int(s[1]), int(s[2]))
        graph.setdefault(int(i_idx[n]), []).append(Neighbor(int(j_idx[n]), shift, float(distances[n])))
    for items in graph.values():  # ASE order depends on float noise; make ids reproducible
        items.sort(key=lambda nb: (nb.index, nb.shift))
    return graph


def add_shifts(a: tuple[int, int, int], b: tuple[int, int, int]) -> tuple[int, int, int]:
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def cell_array(atoms: Atoms) -> np.ndarray:
    return np.asarray(atoms.cell.array, dtype=float)


def bond_matches(rule: BondRule, a: Site, b: Site) -> bool:
    """Whether a bond rule names the pair, in either orientation, and leaves neither atom out (its `except`)."""
    match = rule.match
    if is_excepted(rule.excluded, a) or is_excepted(rule.excluded, b):
        return False
    return (rule_name_matches(match, rule.a, a) and rule_name_matches(match, rule.b, b)) or (
        rule_name_matches(match, rule.a, b) and rule_name_matches(match, rule.b, a)
    )


def bond_draws(rule: BondRule, a: Site, b: Site, distance: float) -> bool:
    """Whether a rule draws the pair: it is visible, names the pair and its window holds `distance`."""
    return rule.visible and within_window(rule.min_distance, rule.max_distance, distance) and bond_matches(rule, a, b)


def bonds_drawing(rules: list[BondRule], a: Site, b: Site, distance: float) -> list[BondRule]:
    """Every rule that draws the pair, in rule order: rules are additive, so two that match both draw."""
    return [rule for rule in rules if bond_draws(rule, a, b, distance)]


def pulls_in_far_end(rule: BondRule, strict: bool) -> bool:
    """Whether a rule pulls in a bond's far end when only one end is shown: every rule does but `complete: none`, and
    none does under an active selection (`strict`)."""
    return not strict and rule.complete != "none"


@dataclass(frozen=True, slots=True)
class BondSpec:
    a: Site
    b: Site  # periodic image next to `a`
    rule: BondRule


def find_bonds(
    shown: list[Site],
    by_index: dict[int, Site],
    graph: NeighborGraph,
    rules: list[BondRule],
    cell: np.ndarray,
    strict: bool = False,
) -> list[BondSpec]:
    """Bonds from every shown site to neighbor images; every rule that draws a pair draws its own bond.

    Every shown site (including box copies) starts bonds to all its neighbor images, so a bond
    leaving the box shows its far end (one hop), even where the box crops every copy of that atom. Rules with
    `complete: none` skip bonds whose far end is not shown (closing_bonds draws them later if both ends end up shown).
    `strict` (an active selection) acts as `none` for every rule.
    Each geometric bond is returned once per rule.
    """
    shown_keys = {point_key(site) for site in shown}
    seen: set[tuple[frozenset[PointKey], int]] = set()  # (the pair, the rule's place in `rules`)
    out: list[BondSpec] = []
    for a in shown:
        for nb in graph.get(a.index, []):
            b = by_index[nb.index].image(add_shifts(a.shift, nb.shift), cell)
            pair = frozenset((point_key(a), point_key(b)))
            for place, rule in enumerate(rules):
                if (pair, place) in seen or not bond_draws(rule, a, b, nb.distance):
                    continue
                if not pulls_in_far_end(rule, strict) and point_key(b) not in shown_keys:
                    continue
                seen.add((pair, place))
                out.append(BondSpec(a=a, b=b, rule=rule))
    return out


def closing_bonds(
    shown: list[Site],
    by_index: dict[int, Site],
    graph: NeighborGraph,
    rules: list[BondRule],
    cell: np.ndarray,
) -> list[BondSpec]:
    """Every bond between two shown points, whatever its rule's `complete` mode.

    Runs once the shown set is final, so a far end is only looked up among `shown` and no atom is added.
    It finds bonds the earlier stages could not see, such as the bonds inside a polyhedron cage whose
    atoms all lie outside the box. The far end is checked by key before its image is built.
    """
    shown_keys = {point_key(site) for site in shown}
    seen_pairs: set[frozenset[PointKey]] = set()  # each geometric pair is seen from both ends; keep one
    out: list[BondSpec] = []
    for a in shown:
        for nb in graph.get(a.index, []):
            far_key = (nb.index, add_shifts(a.shift, nb.shift))
            if far_key not in shown_keys:
                continue
            pair = frozenset((point_key(a), far_key))
            if pair in seen_pairs:
                continue
            seen_pairs.add(pair)
            b = by_index[nb.index].image(far_key[1], cell)
            out.extend(BondSpec(a=a, b=b, rule=rule) for rule in bonds_drawing(rules, a, b, nb.distance))
    return out


@dataclass(frozen=True, slots=True)
class Completion:
    partner: Site  # image of the bonded atom
    rule: BondRule


def completion_rules(rules: list[BondRule]) -> list[BondRule]:
    """Rules with `complete: polyhedra`: an atom pulled in as a polyhedron ligand gets this bond too."""
    return [rule for rule in rules if rule.visible and rule.complete == "polyhedra"]


def complete_ligand(
    ligand: Site,
    by_index: dict[int, Site],
    graph: NeighborGraph,
    rules: list[BondRule],
    cell: np.ndarray,
) -> list[Completion]:
    """Nearest bonded partner per rule (one per ligand per rule), one hop only. Works for any pair of names. `rules`
    are the completing rules."""
    out: list[Completion] = []
    for rule in rules:
        best = None
        for nb in graph.get(ligand.index, []):
            partner = by_index[nb.index]
            if not bond_draws(rule, ligand, partner, nb.distance):
                continue
            if best is None or nb.distance < best[0]:
                best = (nb.distance, partner.image(add_shifts(ligand.shift, nb.shift), cell))
        if best is not None:
            out.append(Completion(partner=best[1], rule=rule))
    return out
