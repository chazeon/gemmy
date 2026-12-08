"""The keyed assembler (phase-4 contract §4 stages 5 to 13, §6.1 and §6.2). Every record is keyed by its images.
The dedup and coverage rules are the assembler's: one bond per rule per pair, a covered bond dropped, a hidden atom
keeps its point, a ghost keeps its color lightened.

Twin of web/src/build/engine/assemble.ts. A document is a plain dict in the JSON shape of model/scene.py.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any, NamedTuple

from ..config import BOND_WHITE, SceneConfig
from ..model.scene import SCENE_SCHEMA_VERSION
from ..model.wire import Color, MaterialStyle, Vec3
from .bonds import BondSpec
from .clusters import ClusterSpec
from .displacements import ARROW_MATERIAL, DISPLACEMENT_COLOR, DISPLACEMENT_RADIUS, ArrowSpec
from .keys import (
    AtomImage,
    Keyed,
    arrow_keys,
    bond_keys,
    cluster_keys,
    image_key,
    polyhedron_keys,
    ring_keys,
    topology_key,
)
from .material_ids import material_id
from .materials import ghost_color, is_hidden, resolve_style, shape_color, style_for
from .polyhedra import Covered, PolyhedronSpec
from .rule_styles import styled_bond
from .sites import Site, point_key, site_ref

# ---- Colors (the rule book's Coloring, in the Python helpers' terms)


class BondEnd(NamedTuple):
    """One end of a bond: its label and its element."""

    label: str
    element: str


class Coloring:
    """The colors a compile gives what has none of its own: the config, the scheme table and each label's element."""

    def __init__(self, config: SceneConfig, scheme: Mapping[str, Any], element_of: Mapping[str, str]) -> None:
        self.config = config
        self.scheme = scheme  # the element table of the scheme the atoms take
        self.element_of = element_of

    def solid(self, rule: Any) -> Color:
        """The color of a cluster that its rule sets none of: its first atom's resolved color."""
        if rule.color is not None:
            return rule.color
        return shape_color(self.config, self.scheme, rule.atoms[0], rule.match, self.element_of)

    def ghosted(self, color: Color) -> Color:
        """The color of a polyhedron or cluster that a highlight leaves out: lightened, at the highlight's opacity."""
        highlight = self.config.highlight
        return ghost_color(color, highlight.ghost_opacity, highlight.ghost_saturation, highlight.ghost_value)

    def polyhedron(self, rule: Any, center_label: str) -> Color:
        """The color of the polyhedron around one center atom: the rule's own, else the center label's resolved color (a
        rule that matches by element covers labels of different colors)."""
        if rule.color is not None:
            return rule.color
        return shape_color(self.config, self.scheme, center_label, "labels", self.element_of)

    def bond(self, materials: DefinedMaterials, rule: Any, a_end: BondEnd, b_end: BondEnd) -> tuple[str, str | None]:
        """The material of a bond's half at a and, when the halves differ, of its half at b. A rule with its own
        color is one piece in that color. Else the scheme decides: "gray" is the material as it is, "white" is
        white, "atoms" is each half in the resolved color of the atom at its end."""
        if rule.color is not None:
            return materials.resolve(rule.material, rule.color), None
        if self.config.scheme.bonds == "gray":
            return materials.base(rule.material), None
        if self.config.scheme.bonds == "white":
            return materials.resolve(rule.material, BOND_WHITE), None
        a_color = resolve_style(self.config, a_end.label, a_end.element, self.scheme).color
        b_color = resolve_style(self.config, b_end.label, b_end.element, self.scheme).color
        material = materials.resolve(rule.material, a_color)
        other = materials.resolve(rule.material, b_color)
        return material, None if other == material else other


class DefinedMaterials:
    """The materials of a document, each written out as its definition. A material is resolved where a record uses
    it, so a document lists only the materials its records use (R13.2)."""

    def __init__(self, config_materials: Mapping[str, MaterialStyle]) -> None:
        self.config = config_materials
        self.materials: dict[str, dict[str, Any]] = {}

    def resolve(self, name: str, color: Color) -> str:
        """The material of a base name in a color: the base's type, roughness and metallic, and the color's alpha."""
        base = self.config.get(name, MaterialStyle())
        definition = {
            "type": base.type,
            "base_color": list(color),
            "roughness": base.roughness,
            "metallic": base.metallic,
            "alpha": color[3],
        }
        ident = material_id(name, definition)
        self.materials[ident] = definition
        return ident

    def base(self, name: str) -> str:
        """The base material in its own color (a bond drawn in the material's gray)."""
        return self.resolve(name, self.config.get(name, MaterialStyle()).base_color)


# ---- The records of a document


def rules_of(config: SceneConfig) -> dict[str, list[str | None]]:
    """The document's rule lists, in config order (§6.1): a bond rule is named "a-b" (bond rules have no name)."""
    return {
        "bonds": [f"{rule.a}-{rule.b}" for rule in config.bonds],
        "polyhedra": [rule.name or None for rule in config.polyhedra],
        "clusters": [rule.name or None for rule in config.clusters],
    }


def order_records(doc: dict[str, Any]) -> dict[str, Any]:
    """The order of every collection of a document (R12.7, R13.4). Points, atoms and arrows by key; bonds, polyhedra and
    clusters by rule index, then key. Topologies follow their owners: polyhedron owners first, then cluster owners, each
    in its owners' order. The sort is stable, as the TS sort is."""
    polyhedra = _by_rule_then_key(doc["polyhedra"])
    clusters = _by_rule_then_key(doc["clusters"])
    owner_rank = {owner["key"]: rank for rank, owner in enumerate([*polyhedra, *clusters])}
    return {
        **doc,
        "points": _by_key(doc["points"]),
        "topologies": sorted(doc["topologies"], key=lambda topology: owner_rank[topology["key"][2:]]),
        "atoms": _by_key(doc["atoms"]),
        "bonds": _by_rule_then_key(doc["bonds"]),
        "polyhedra": polyhedra,
        "clusters": clusters,
        "arrows": _by_key(doc["arrows"]),
    }


def _by_key(items: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    return sorted(items, key=lambda item: item["key"])


def _by_rule_then_key(items: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    return sorted(items, key=lambda item: (item["rule"], item["key"]))


def _image_of(site: Site) -> AtomImage:
    """The image a site stands for: its file index and the integer shift that places it (the site's total shift)."""
    a, b, c = site.shift
    return AtomImage(int(site.index), (int(a), int(b), int(c)))


def _index_of(items: Sequence[Any], item: Any) -> int:
    """A rule's place in its config list, by identity: two equal rules are two rules (§6.2)."""
    return next(i for i, candidate in enumerate(items) if candidate is item)


def _vector(values: Sequence[float]) -> list[float]:
    return [float(v) for v in values]


class KeyedAssembler:
    """Adds a frame's records to one document, keyed by their images; `to_document` writes them in order."""

    def __init__(
        self,
        coloring: Coloring,
        wrap_shifts: Mapping[int, tuple[int, int, int]],
        covered: Covered | None = None,
    ) -> None:
        self.coloring = coloring
        self.config = coloring.config
        self.scheme = coloring.scheme
        self.wrap_shifts = (
            wrap_shifts  # atom index -> the shift that wrapped it into the cell (refs are relative to it)
        )
        self.covered = covered or Covered(set(), set())  # what the polyhedra that hide their covered bonds draw instead
        self.materials = DefinedMaterials(self.config.materials)
        # The records by their keys, in first-added order (the document's order).
        self.points: dict[str, dict[str, Any]] = {}
        self.atoms: list[dict[str, Any]] = []
        self.bonds: list[dict[str, Any]] = []
        self.polyhedra: list[dict[str, Any]] = []
        self.clusters: list[dict[str, Any]] = []
        self.arrows: list[dict[str, Any]] = []
        self.topologies: list[dict[str, Any]] = []
        # Every site that gets a point, by point key, in first-seen order (arrows and closing bonds follow it).
        self.drawn: dict[str, Site] = {}
        # The fractions of the atoms that have a sphere: the images an uncut open axis's outline spans (§2, "Outlines").
        self.sphere_fractions: list[Vec3] = []
        self._atom_keys: set[str] = set()
        self._bond_keys: set[str] = set()

    def uncovered(self, sites: list[Site]) -> list[Site]:
        """The sites a covering polyhedron does not hide."""
        return [site for site in sites if point_key(site) not in self.covered.centers]

    def add_site(self, site: Site) -> str:
        """Registers the site's point and its atom (unless hidden or covered), and remembers the site as drawn."""
        key = self._add_atom(site)
        self.drawn.setdefault(key, site)
        return key

    def point_of(self, site: Site) -> str:
        """The point of a site, registered on first use. Its ref is what the user types for the image (site_ref)."""
        key = image_key(_image_of(site))
        if key not in self.points:
            self.points[key] = {
                "key": key,
                "element": site.element,
                "label": site.label,
                "position": _vector(site.position),
                "fractional": _vector(site.fractional),
                "ref": site_ref(site, self.wrap_shifts.get(site.index, (0, 0, 0))),
            }
        return key

    def _add_atom(self, site: Site) -> str:
        """The atom of a site: one per image, none for a hidden or covered site (its point stays)."""
        key = self.point_of(site)
        style = style_for(self.config, site, self.scheme)
        if key in self._atom_keys or is_hidden(style) or point_key(site) in self.covered.centers:
            return key
        self.atoms.append(
            {
                "key": key,
                "point": key,
                "radius": style.radius,
                "material": self.materials.resolve(style.material, style.color),
            }
        )
        self._atom_keys.add(key)
        self.sphere_fractions.append(site.fractional)
        return key

    def add_bond(self, bond: BondSpec) -> None:
        """The bond its rule draws between two points, in the look the style rules give it. One bond per rule per
        pair; a bond a polyhedron covers is not drawn and registers no point (as the static assembler)."""
        if frozenset((point_key(bond.a), point_key(bond.b))) in self.covered.pairs:
            return
        a = self.point_of(bond.a)
        rule_index = _index_of(self.config.bonds, bond.rule)
        keyed = bond_keys(_image_of(bond.a), _image_of(bond.b), rule_index)
        self.point_of(bond.b)
        if keyed.key in self._bond_keys:
            return
        self._bond_keys.add(keyed.key)
        rule = styled_bond(bond.rule, self.config.bond_styles, bond.a, bond.b)
        if not rule.visible:
            return
        material, b_material = self.coloring.bond(
            self.materials,
            rule,
            BondEnd(bond.a.label, bond.a.element),
            BondEnd(bond.b.label, bond.b.element),
        )
        # The canonical order puts one end first; materials[0] belongs to points[0].
        first, second = (image_key(end) for end in keyed.ends)
        record: dict[str, Any] = {
            "key": keyed.key,
            "entity": keyed.entity,
            "points": [first, second],
            "rule": rule_index,
            "radius": rule.radius,
            "line_style": rule.style,
        }
        if b_material is None:
            record["material"] = material
        elif first == a:
            record["materials"] = [material, b_material]
        else:
            record["materials"] = [b_material, material]
        self.bonds.append(record)

    def add_polyhedron(self, spec: PolyhedronSpec, rule_index: int, ghost: bool, epoch: int, hull: int) -> None:
        """A polyhedron: its center and ligands are registered here, and its hull lists the ligands in their order. Its
        name is the drawn name (§6.1). Its key carries the hull occurrence's epoch and hull (§6.2). `rule_index` is the
        rule's place in config order: the spec's rule may be a styled copy, which has no place of its own."""
        center = self.point_of(spec.center)
        ligands = [self.point_of(ligand) for ligand in spec.ligands]
        keyed = polyhedron_keys(_image_of(spec.center), rule_index, epoch, hull)
        topology = self._add_topology(keyed, "hull", ligands, spec.faces)
        color = self.coloring.polyhedron(spec.rule, spec.center.label)
        self.polyhedra.append(
            {
                "key": keyed.key,
                "entity": keyed.entity,
                "name": spec.name,
                "center": center,
                "ligands": ligands,
                "rule": rule_index,
                "topology": topology,
                "mode": spec.rule.topology_mode,
                "material": self.materials.resolve(spec.rule.material, self._solid_color(color, ghost)),
            }
        )

    def add_cluster(self, spec: ClusterSpec, rule_index: int, ghost: bool) -> None:
        """A cluster or a ring: its members in canonical order (cluster_keys sorts them, ring_keys takes the
        cycle's order), its centroid as a computed point keyed by the cluster's key, and its topology over the
        members (and the centroid for a ring). The faces are the spec's, renumbered to the canonical member order."""
        rule = spec.rule
        is_ring = rule.kind == "ring"
        spec_images = [_image_of(member) for member in spec.members]
        keyed = ring_keys(rule_index, spec_images) if is_ring else cluster_keys(rule_index, spec_images)
        for member in spec.members:
            self.add_site(member)
        member_points = [image_key(member) for member in keyed.members]
        centroid = self._add_computed(keyed.key, spec.centroid, spec.centroid_fractional)
        spec_order = [keyed.members.index(image) for image in spec_images]
        faces = [[spec_order[i] if i < len(spec_order) else i for i in face] for face in spec.faces]
        topology = self._add_topology(
            keyed,
            "ring" if is_ring else "hull",
            [*member_points, centroid] if is_ring else member_points,
            faces,
        )
        self.clusters.append(
            {
                "key": keyed.key,
                "entity": keyed.entity,
                "members": member_points,
                "centroid": centroid,
                "rule": rule_index,
                "topology": topology,
                "material": self.materials.resolve(rule.material, self._solid_color(self.coloring.solid(rule), ghost)),
            }
        )

    def add_arrows(self, arrows: Sequence[tuple[ArrowSpec, int]]) -> None:
        """Arrows, one per (site image, group), all in the displacement material. Resolved per arrow, so no arrow-less
        document lists it (R13.2)."""
        for arrow, group in arrows:
            keyed = arrow_keys(_image_of(arrow.site), group)
            self.arrows.append(
                {
                    "key": keyed.key,
                    "entity": keyed.entity,
                    "point": self.point_of(arrow.site),
                    "vector": _vector(arrow.vector),
                    "mode": arrow.mode,
                    "anchor": arrow.anchor,
                    "radius": DISPLACEMENT_RADIUS,
                    "material": self.materials.resolve(ARROW_MATERIAL, DISPLACEMENT_COLOR),
                }
            )

    def to_document(self, header: Mapping[str, Any]) -> dict[str, Any]:
        """The document: the schema version, the header (its boxes, origin and comment), the rule lists and every
        record, in the order a sample has (R13.4)."""
        return order_records(
            {
                "schema_version": SCENE_SCHEMA_VERSION,
                **header,
                "rules": rules_of(self.config),
                "materials": dict(self.materials.materials),
                "points": list(self.points.values()),
                "topologies": self.topologies,
                "atoms": self.atoms,
                "bonds": self.bonds,
                "polyhedra": self.polyhedra,
                "clusters": self.clusters,
                "arrows": self.arrows,
            }
        )

    # A computed point (a cluster's centroid): no element and no ref, its fractional from its position (§6.1).
    def _add_computed(self, cluster_key: str, position: Vec3, fractional: Vec3) -> str:
        key = f"c:{cluster_key}"
        if key not in self.points:
            self.points[key] = {
                "key": key,
                "element": "",
                "position": _vector(position),
                "fractional": _vector(fractional),
                "ref": "",
            }
        return key

    # The topology of a polyhedron or cluster, keyed by its owner ("t:" plus the owner's key).
    def _add_topology(self, owner: Keyed, kind: str, points: list[str], faces: list[list[int]]) -> str:
        key = topology_key(owner.key)
        self.topologies.append({"key": key, "kind": kind, "points": list(points), "faces": [list(f) for f in faces]})
        return key

    # The color of a solid: a ghost keeps it, lightened, at the highlight's opacity.
    def _solid_color(self, color: Color, ghost: bool) -> Color:
        return self.coloring.ghosted(color) if ghost else color
