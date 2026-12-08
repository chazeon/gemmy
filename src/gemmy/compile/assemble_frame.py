"""The one-frame compile (phase-4 contract §4, stages 5 to 13): a structure's facts (frame_facts.py) to a keyed
document. The Python twin of compileFacts in web/src/build/engine/assemble-frame.ts. The stages read the facts only, in
the TS order, with the KeyedAssembler in place of the positional one.

"""

from __future__ import annotations

import warnings
from collections.abc import Mapping
from dataclasses import replace
from typing import Any

from ..color_schemes import AUTO, CRYSTAL_SCHEME, MOLECULE_SCHEME, element_table
from ..config import SceneConfig
from ..model.wire import Vec3
from ..readers.record import Structure
from .assemble import Coloring, KeyedAssembler
from .bonds import BondSpec, closing_bonds, complete_ligand, completion_rules, find_bonds
from .clusters import ClusterSpec, find_clusters
from .displacements import ArrowSpec, make_displacements
from .frame_facts import FrameFacts, place_of, structure_facts
from .lattice import cell_box
from .materials import visible_sites
from .polyhedra import PolyhedronSpec, covered_by, rules_for_center
from .rule_styles import styled_polyhedron
from .selection import CheckedRef, apply_selection
from .sites import Site, point_key
from .window import display_box

# A hull to draw: its spec, and its rule's place in config.polyhedra (a styled spec keeps the place of its rule).
Drawn = tuple[PolyhedronSpec, int]


def compile_structure(
    structure: Structure,
    config: SceneConfig,
    labels: Mapping[int, str],
    vectors: dict[int, Vec3] | None,
) -> dict[str, Any]:
    """The document of a structure at N = 1 (§4): frame 1 of the file, with no centering (t = 0).

    `labels` are the file's label overrides (source index -> label) and `vectors` the displacement vectors (None when
    displacements are off), both loaded by the caller. The made-up box of a file with no cell takes its corner from the
    structure (R18.5). The stages' warnings are emitted as the v5 compile emits its own.
    """
    facts = structure_facts(structure, config, labels)
    messages: list[str] = []
    document = _compile_facts(facts, structure, config, vectors, messages)
    for message in messages:
        warnings.warn(message, UserWarning, stacklevel=2)
    return document


def _compile_facts(
    facts: FrameFacts,
    structure: Structure,
    config: SceneConfig,
    vectors: dict[int, Vec3] | None,
    messages: list[str],
) -> dict[str, Any]:
    """Stages 5 to 13 (§4): selection, highlights and hulls, clusters, bonds, polyhedra, arrows, closing bonds, then the
    header and the document."""
    shown = _selected_images(facts, config)
    marked_centers = [facts.resolve_ref(ref) for ref in facts.refs.highlight]
    marked = {point_key(center) for center in marked_centers}
    drawn = _polyhedra_to_show(shown, marked_centers, facts, config, messages)
    labels = {site.label: site.element for site in facts.by_index.values()}
    coloring = Coloring(config, _scheme_table(structure, config), labels)
    asm = KeyedAssembler(coloring, facts.wrap_shift, covered_by([spec for spec, _ in drawn]))

    for site in shown:
        asm.add_site(site)
    for spec in _clusters_to_show(shown, facts, config, messages):
        ghost = bool(marked) and not any(point_key(site) in marked for site in spec.members)
        asm.add_cluster(spec, place_of(config.clusters, spec.rule), ghost)
    for bond in find_bonds(
        shown, facts.by_index, facts.graph, config.bonds, facts.cell, strict=config.select.is_active()
    ):
        asm.add_site(bond.a)
        asm.add_site(bond.b)
        asm.add_bond(bond)
    _add_polyhedra(asm, drawn, marked, facts, config)
    if config.displacements.enabled:
        asm.add_arrows(_arrows_of(asm, vectors or {}, facts, config))
    for bond in closing_bonds(list(asm.drawn.values()), facts.by_index, facts.graph, config.bonds, facts.cell):
        asm.add_bond(bond)

    header = {
        "cell": _box_json(cell_box(facts.cell, {})),
        "origin": list(structure.origin),
        "display_box": _box_json(display_box(facts.window, facts.cell, asm.sphere_fractions)),
        "made_up_box": _made_up_box(structure, facts),
        "source_comment": structure.comment,
    }
    return asm.to_document(header)


def _selected_images(facts: FrameFacts, config: SceneConfig) -> list[Site]:
    """The images the selection keeps (stage 5). Without a selection, every placed image. With one, the images that
    `labels` or `indices` name (all of their copies), then the shell of `shell_of` (its center and ligands) is added. A
    selection that names only a shell keeps no placed image first: the shell is the whole of it."""
    select = config.select
    if not select.is_active():
        return list(facts.placed)
    kept: list[Site] = []
    if select.labels or select.indices:
        kept = apply_selection(
            facts.placed,
            select,
            None,
            facts.by_index,
            facts.file,
            facts.graph,
            config.polyhedra,
            facts.cell,
            facts.periodic,
        )
    if facts.refs.select is None:
        return kept
    center, ligands = _shell_of(facts, config, facts.refs.select)
    have = {point_key(site) for site in kept}
    for site in (center, *ligands):
        if point_key(site) not in have:
            kept.append(site)
    return kept


def _shell_of(facts: FrameFacts, config: SceneConfig, ref: CheckedRef) -> tuple[Site, list[Site]]:
    """The center a ref names and its polyhedron ligands: the ligands of every hull it has, in rule order, each once."""
    center = facts.resolve_ref(ref)
    ligands: list[Site] = []
    seen: set[Any] = set()
    for rule in rules_for_center(config.polyhedra, center):
        spec = facts.hull_at(center, rule).spec
        if spec is None:
            continue
        for site in spec.ligands:
            if point_key(site) not in seen:
                seen.add(point_key(site))
                ligands.append(site)
    return center, ligands


def _polyhedra_to_show(
    shown: list[Site],
    marked_centers: list[Site],
    facts: FrameFacts,
    config: SceneConfig,
    messages: list[str],
) -> list[Drawn]:
    """The polyhedra to draw (stage 6): each shown center's hulls by rule (a copy only under image_centers), then the
    hull of each highlighted center and rule the placed pass has no hull for (R12.4: the fallback is per center and
    rule), in the look the style rules give it. A hull a style rule hides is left out. A highlighted center named twice
    is looked up once. The rule book's skip messages are appended to `messages`."""
    found: list[Drawn] = []
    for center in shown:
        for rule in rules_for_center(config.polyhedra, center):
            if center.copy and not rule.image_centers:
                continue
            hull = facts.hull_at(center, rule)
            if hull.warning is not None:
                messages.append(hull.warning)
            if hull.spec is not None:
                found.append((hull.spec, hull.rule_index))
    placed = {(point_key(spec.center), rule_index) for spec, rule_index in found}
    centers = list({point_key(center): center for center in marked_centers}.values())
    for center in centers:
        for rule in rules_for_center(config.polyhedra, center):
            hull = facts.hull_at(center, rule)
            if hull.warning is not None:
                messages.append(hull.warning)
            if hull.spec is not None and (point_key(hull.spec.center), hull.rule_index) not in placed:
                found.append((hull.spec, hull.rule_index))
    styled: list[Drawn] = []
    for spec, rule_index in found:
        look = styled_polyhedron(spec.rule, config.polyhedron_styles, spec.center, spec.ligands)
        if look.visible:
            styled.append((replace(spec, rule=look), rule_index))
    return styled


def _clusters_to_show(
    shown: list[Site], facts: FrameFacts, config: SceneConfig, messages: list[str]
) -> list[ClusterSpec]:
    """The clusters and rings of the rules, in rule order (stage 8). With an active selection, a cluster is kept only
    when every member is shown."""
    found = find_clusters(
        shown,
        facts.by_index,
        facts.graph,
        config.clusters,
        facts.cell,
        config.cell.box,
        facts.periodic,
        config.cell.eps,
        messages,
    )
    if not config.select.is_active():
        return found
    shown_keys = {point_key(site) for site in shown}
    return [spec for spec in found if all(point_key(site) in shown_keys for site in spec.members)]


def _add_polyhedra(
    asm: KeyedAssembler,
    drawn: list[Drawn],
    marked: set[Any],
    facts: FrameFacts,
    config: SceneConfig,
) -> None:
    """Each polyhedron (stage 10): its center, its ligands, the bonds that complete each ligand (rules with
    complete: polyhedra), then the polyhedron, a ghost when some center is highlighted and this one is not."""
    secondary = completion_rules(config.bonds)
    for spec, rule_index in drawn:
        asm.add_site(spec.center)
        for ligand in spec.ligands:
            asm.add_site(ligand)
            for done in complete_ligand(ligand, facts.by_index, facts.graph, secondary, facts.cell):
                asm.add_site(done.partner)
                asm.add_bond(BondSpec(a=ligand, b=done.partner, rule=done.rule))
        ghost = bool(marked) and point_key(spec.center) not in marked
        asm.add_polyhedron(spec, rule_index, ghost, 0, 0)


def _arrows_of(
    asm: KeyedAssembler,
    vectors: dict[int, Vec3],
    facts: FrameFacts,
    config: SceneConfig,
) -> list[tuple[ArrowSpec, int]]:
    """The arrows (stage 11). The corners of each ref's polyhedron get their points; with no refs, every drawn site gets
    an arrow. Each group (a ref's shell, or the one group of every site) is its index in this order (§4.1)."""
    disp = config.displacements
    refs = facts.refs.displacements or facts.refs.highlight
    groups: list[tuple[list[Site], Vec3 | None]] = []
    for ref in refs:
        center, corners = _shell_of(facts, config, ref)
        for site in corners:
            asm.add_site(site)
        groups.append((corners, center.position if disp.inward == "outside" else None))
    if not refs:
        groups.append((list(asm.drawn.values()), None))
    arrows: list[tuple[ArrowSpec, int]] = []
    for index, (sites, inward_from) in enumerate(groups):
        shown = sites if disp.include_hidden else asm.uncovered(visible_sites(config, sites, asm.scheme))
        for arrow in make_displacements(shown, vectors, disp.scale, disp.style, inward_from):
            arrows.append((arrow, index))
    return arrows


def _scheme_table(structure: Structure, config: SceneConfig) -> dict[str, Any]:
    """The element table of the scheme the atoms take. Auto takes the file's kind (structure-kind.ts): a molecule when
    the file has residues or no periodic axis, else a crystal. color_schemes.resolve_scheme reads the pbc alone, so
    this rule is the TS rule, kept here."""
    choice = config.scheme.atoms
    if choice == AUTO:
        molecule = structure.residues is not None or not any(structure.pbc)
        choice = MOLECULE_SCHEME if molecule else CRYSTAL_SCHEME
    return element_table(choice)


def _box_json(box: Any) -> dict[str, Any]:
    """A CellBox as its document shape: origin and vectors as lists."""
    return {"origin": list(box.origin), "vectors": [list(row) for row in box.vectors]}


def _made_up_box(structure: Structure, facts: FrameFacts) -> dict[str, Any] | None:
    """The made-up box of a file with no cell (R18.5): the reader's corner as origin, and the cell's vectors. None for a
    file's own cell."""
    if not structure.made_up_box:
        return None
    return {"origin": list(structure.made_up_corner), "vectors": facts.cell.tolist()}
