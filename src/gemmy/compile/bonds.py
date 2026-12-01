"""Bonds: neighbor search, rule matching, bond detection, secondary completion and
closing, the last pass over the final shown set."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from ase import Atoms
from ase.neighborlist import neighbor_list

from ..config import BondRule
from .sites import PointKey, Site, point_key, rule_name_matches


@dataclass(frozen=True, slots=True)
class Neighbor:
    index: int
    shift: tuple[int, int, int]
    distance: float


NeighborGraph = dict[int, list[Neighbor]]


def build_neighbor_graph(atoms: Atoms, cutoff: float) -> NeighborGraph:
    if cutoff <= 0:
        return {}
    i_idx, j_idx, shifts, distances = neighbor_list("ijSd", atoms, cutoff)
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
    """Whether a bond rule names the pair, in either orientation."""
    match = rule.match
    return (rule_name_matches(match, rule.a, a) and rule_name_matches(match, rule.b, b)) or (
        rule_name_matches(match, rule.a, b) and rule_name_matches(match, rule.b, a)
    )


def label_rule_names(rules: list[BondRule], a: Site, b: Site) -> bool:
    """Whether some label rule names the pair (a label rule is the pair's own: element rules give way to it)."""
    return any(rule.match == "labels" and bond_matches(rule, a, b) for rule in rules)


def best_bond_rule(rules: list[BondRule], a: Site, b: Site, distance: float) -> BondRule | None:
    """The rule that draws the pair: the first visible label rule that names it and whose window contains `distance`.
    When a label rule names the pair at all (whatever its window or visibility), no element rule draws it; otherwise
    the first visible element rule that names it and whose window contains `distance`."""
    for rule in rules:
        if rule.match == "labels" and rule.visible and rule.min_distance <= distance <= rule.max_distance:
            if bond_matches(rule, a, b):
                return rule
    if label_rule_names(rules, a, b):
        return None
    for rule in rules:
        if rule.match == "elements" and rule.visible and rule.min_distance <= distance <= rule.max_distance:
            if bond_matches(rule, a, b):
                return rule
    return None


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
    """Bonds from every shown site to neighbor images; the first matching rule wins.

    Every shown site (including box copies) starts bonds to all its neighbor images, so a bond
    leaving the box shows its far end (one hop), even where the box crops every copy of that atom. Rules with
    `complete: none` skip bonds whose far end is not shown (closing_bonds draws them later if both ends end up shown).
    `strict` (an active selection) acts as `none` for every rule.
    Each geometric bond is returned once.
    """
    shown_keys = {point_key(site) for site in shown}
    seen: set[frozenset[PointKey]] = set()
    out: list[BondSpec] = []
    for a in shown:
        for nb in graph.get(a.index, []):
            b = by_index[nb.index].image(add_shifts(a.shift, nb.shift), cell)
            key = frozenset((point_key(a), point_key(b)))
            if key in seen:
                continue
            rule = best_bond_rule(rules, a, b, nb.distance)
            if rule is None:
                continue
            if (strict or rule.complete == "none") and point_key(b) not in shown_keys:
                continue
            seen.add(key)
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
            rule = best_bond_rule(rules, a, b, nb.distance)
            if rule is not None:
                out.append(BondSpec(a=a, b=b, rule=rule))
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
    all_rules: list[BondRule],
    cell: np.ndarray,
) -> list[Completion]:
    """Nearest bonded partner per rule (one per ligand per rule), one hop only. Works for any pair of names. `rules`
    are the completing rules, `all_rules` every rule: an element rule leaves a pair that a label rule names."""
    out: list[Completion] = []
    for rule in rules:
        best = None
        for nb in graph.get(ligand.index, []):
            partner = by_index[nb.index]
            if not bond_matches(rule, ligand, partner):
                continue
            if not (rule.min_distance <= nb.distance <= rule.max_distance):
                continue
            if rule.match == "elements" and label_rule_names(all_rules, ligand, partner):
                continue
            if best is None or nb.distance < best[0]:
                best = (nb.distance, partner.image(add_shifts(ligand.shift, nb.shift), cell))
        if best is not None:
            out.append(Completion(partner=best[1], rule=rule))
    return out
