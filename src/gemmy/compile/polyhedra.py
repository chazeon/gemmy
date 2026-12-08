"""Coordination polyhedra: which centers get one, their ligand images and hull faces."""

from __future__ import annotations

from dataclasses import dataclass
from typing import NamedTuple

import numpy as np

from ..config import PolyhedronRule
from .bonds import NeighborGraph
from .lattice import MIN_POLYGON_CORNERS, convex_hull_faces, is_planar
from .sites import PointKey, Site, is_excepted, point_key, rule_name_matches, rule_names, within_window


@dataclass(frozen=True, slots=True)
class PolyhedronSpec:
    center: Site
    ligands: list[Site]  # periodic images
    faces: list[tuple[int, int, int]]
    rule: PolyhedronRule
    name: str


def names_center(rule: PolyhedronRule, site: Site) -> bool:
    """Whether the rule's center is this site's label (match "labels") or element (match "elements"), and the rule does
    not leave the site out (`except`)."""
    return rule_name_matches(rule.match, rule.center, site) and not is_excepted(rule.excluded, site)


def rules_for_center(rules: list[PolyhedronRule], center: Site) -> list[PolyhedronRule]:
    """The visible rules that name this site as a center."""
    return [r for r in rules if r.visible and names_center(r, center)]


def is_ligand(rule: PolyhedronRule, site: Site) -> bool:
    """Whether the site is one of the rule's ligand names and not one it leaves out (`except`)."""
    return rule_names(rule.match, rule.ligands, site) and not is_excepted(rule.excluded, site)


def names_hull(rule: PolyhedronRule, center: Site, ligands: list[Site]) -> bool:
    """Whether a rule names a hull: it takes the hull's center, and, when it names ligands, one of the hull's ligands is
    among them (a style rule without ligands names every hull of its center)."""
    return names_center(rule, center) and (rule.ligands is None or any(is_ligand(rule, ligand) for ligand in ligands))


class Covered(NamedTuple):
    """What the polyhedra that hide their covered bonds draw in place of atoms and bonds: the point keys of their
    centers, and the bonds (as the point keys of their two ends) between each such center and its ligands."""

    centers: set[PointKey]
    pairs: set[frozenset[PointKey]]


def covered_by(specs: list[PolyhedronSpec]) -> Covered:
    """The center atoms and center-ligand bonds that the drawn polyhedra with `hide_covered_bonds` cover. Each hull
    covers the bonds to its own ligands only; the membership of every hull is settled before this runs."""
    hiding = [spec for spec in specs if spec.rule.hide_covered_bonds]
    return Covered(
        {point_key(spec.center) for spec in hiding},
        {frozenset((point_key(spec.center), point_key(ligand))) for spec in hiding for ligand in spec.ligands},
    )


def polyhedron_name(rule: PolyhedronRule, cn: int) -> str:
    """The rule's name, or the default `<center><ligands><count>` when it has none (an empty name takes the default)."""
    return rule.name or f"{rule.center}{''.join(sorted(rule.ligands))}{cn}"


def skipped_message(center: Site, rule: PolyhedronRule, cn: int) -> str:
    """Why a center has no polyhedron: its ligands have no hull. Same text as web/src/build/rules/polyhedra.ts."""
    name = polyhedron_name(rule, cn)
    shift_text = "(" + ", ".join(str(v) for v in center.shift) + ")"
    # Two or more ligands without a hull must lie on one line; fewer than two cannot make one.
    reason = "its ligands are collinear" if cn >= 2 else f"it has only {cn} ligand(s)"
    return (
        f"polyhedron {name} skipped for center {center.label} (atom {center.index}, image {shift_text}): {reason}, "
        f"so there is no polygon to draw (a polygon needs {MIN_POLYGON_CORNERS} ligands that are not on one line)"
    )


def with_back_faces(faces: list[tuple[int, int, int]]) -> list[tuple[int, int, int]]:
    """A flat polygon has no inside: each triangle is drawn once from each side (the opposite winding), so the
    renderers, which cull back faces, show it from either side."""
    return faces + [(i, k, j) for i, j, k in faces]


def find_polyhedra(
    centers: list[Site],
    by_index: dict[int, Site],
    graph: NeighborGraph,
    rules: list[PolyhedronRule],
    cell: np.ndarray,
    warnings: list[str] | None = None,
) -> list[PolyhedronSpec]:
    """Polyhedra for the centers that meet their rule's coordination. A center whose ligands have no hull (on a line,
    or fewer than 3) is skipped, and a message naming it is appended to `warnings` when given."""
    out: list[PolyhedronSpec] = []
    for center in centers:
        for rule in rules_for_center(rules, center):
            if center.copy and not rule.image_centers:
                continue
            ligands: list[Site] = []
            seen: set[PointKey] = set()
            for nb in graph.get(center.index, []):
                if not within_window(rule.min_distance, rule.max_distance, nb.distance):
                    continue
                base = by_index[nb.index]
                if not is_ligand(rule, base):
                    continue
                image = base.image(
                    (center.shift[0] + nb.shift[0], center.shift[1] + nb.shift[1], center.shift[2] + nb.shift[2]), cell
                )
                key = point_key(image)
                if key in seen:
                    continue
                seen.add(key)
                ligands.append(image)
            cn = len(ligands)
            if cn < rule.min_coordination or (rule.max_coordination is not None and cn > rule.max_coordination):
                continue
            name = polyhedron_name(rule, cn)
            positions = [lig.position for lig in ligands]
            faces = convex_hull_faces(positions)
            if not faces:
                if warnings is not None:
                    warnings.append(skipped_message(center, rule, cn))
                continue
            if is_planar(positions):
                faces = with_back_faces(faces)
            out.append(PolyhedronSpec(center=center, ligands=ligands, faces=faces, rule=rule, name=name))
    return out
