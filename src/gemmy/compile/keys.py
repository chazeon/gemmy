"""The scene keys and entities (docs/plans/phase-4-contract.md §6.2): the instance key, the entity and the ordered
members of each primitive, built from atom images. Pure functions; the grammar they make is model/scene.py's.

Twin of web/src/build/engine/keys.ts. An atom image compares by atom, then by its shift taken lexicographically, which
is exactly the order of Python's tuples, so `AtomImage` values sort with `sorted` and compare with `<`.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import NamedTuple


class AtomImage(NamedTuple):
    """One atom in one periodic image: its unit-cell index and the integer shift that places it."""

    atom: int
    n: tuple[int, int, int]


@dataclass(frozen=True, slots=True)
class Keyed:
    """An instance key and its entity (§6.2): the key is unique per collection, the entity is shared by copies and
    epochs."""

    key: str
    entity: str


@dataclass(frozen=True, slots=True)
class BondKeys(Keyed):
    """A bond's two endpoints in canonical order, with its keys."""

    ends: tuple[AtomImage, AtomImage]


@dataclass(frozen=True, slots=True)
class MemberKeys(Keyed):
    """A cluster's or ring's members in canonical order, with its keys. The topology's points follow these members."""

    members: list[AtomImage]


# "<atom>@<n0>,<n1>,<n2>"
def image_key(image: AtomImage) -> str:
    n0, n1, n2 = image.n
    return f"{image.atom}@{n0},{n1},{n2}"


def parse_image_key(key: str) -> AtomImage:
    atom, shift = key.split("@")
    n0, n1, n2 = (int(part) for part in shift.split(","))
    return AtomImage(int(atom), (n0, n1, n2))


# Two endpoints in the smaller-first order. For a self-image pair, S = n_b - n_a has a positive first nonzero component
# exactly when n_b > n_a lexicographically, so the same comparison gives §6.2's rule for both cases. The entity's shift
# is S = n_B - n_A of the ordered pair.
def bond_keys(a: AtomImage, b: AtomImage, rule: int) -> BondKeys:
    first, second = (a, b) if a <= b else (b, a)
    shift = [second.n[i] - first.n[i] for i in range(3)]
    return BondKeys(
        key=f"{image_key(first)}|{image_key(second)}|{rule}",
        entity=f"{first.atom}|{second.atom}|{','.join(str(s) for s in shift)}|{rule}",
        ends=(first, second),
    )


# The polyhedron's epoch and hull are 0 at one structure frame; the caller passes them.
def polyhedron_keys(center: AtomImage, rule: int, epoch: int, hull: int) -> Keyed:
    return Keyed(key=f"{image_key(center)}|{rule}|{epoch}|{hull}", entity=f"{center.atom}|{rule}")


# A cluster's members sorted by image.
def cluster_keys(rule: int, members: list[AtomImage]) -> MemberKeys:
    return _member_keys(rule, sorted(members))


# A ring's members in cycle order: `cycle` lists them so that each is next to the next, and the last next to the first,
# in any start and direction. The order starts at the smallest image and goes toward the smaller of its two neighbors.
def ring_keys(rule: int, cycle: list[AtomImage]) -> MemberKeys:
    n = len(cycle)
    start = min(range(n), key=lambda i: cycle[i])
    forward = cycle[(start + 1) % n] <= cycle[(start - 1) % n]
    step = 1 if forward else -1
    members = [cycle[(start + step * i) % n] for i in range(n)]
    return _member_keys(rule, members)


# The topology of a polyhedron or cluster: "t:" plus its owner's instance key.
def topology_key(owner_key: str) -> str:
    return f"t:{owner_key}"


# An arrow's start image and its shell group's index (§4.1).
def arrow_keys(start: AtomImage, group: int) -> Keyed:
    return Keyed(key=f"{image_key(start)}|{group}", entity=f"{start.atom}|{group}")


def _member_keys(rule: int, members: list[AtomImage]) -> MemberKeys:
    key = "|".join([str(rule), *(image_key(m) for m in members)])
    entity = "|".join([str(rule), *(image_key(m) for m in _shifted_members(members))])
    return MemberKeys(key=key, entity=entity, members=members)


# The members shifted so the smallest atom has n = 0. When that atom occurs more than once, each occurrence is tried and
# the smallest list (element by element, by image order) is kept.
def _shifted_members(members: list[AtomImage]) -> list[AtomImage]:
    lowest = min(m.atom for m in members)
    candidates = [
        [AtomImage(m.atom, (m.n[0] - origin.n[0], m.n[1] - origin.n[1], m.n[2] - origin.n[2])) for m in members]
        for origin in members
        if origin.atom == lowest
    ]
    return min(candidates)
