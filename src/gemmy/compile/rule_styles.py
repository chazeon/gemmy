"""Style rules: the look a drawn bond or hull takes from the rules without a window (docs/design/cascade.md, "Style
cascade").

Each field of a drawn bond or hull comes from its geometry rule when the rule sets it, else from the style rules that
match it, else from the field's fallback (the assembler's). A rule sets a field when its value is not the default's:
the resolved config keeps no record of which keys the file wrote. Among the style rules that match, a label rule comes
before an element rule, and for equal level the later rule wins. web/src/build/rules/rule-styles.ts is the same rule.
"""

from __future__ import annotations

from typing import Any, TypeVar

from ..config import DEFAULTS, BondRule, PolyhedronRule
from .bonds import bond_matches
from .polyhedra import names_hull
from .sites import Site

BOND_FIELDS = ("radius", "color", "material", "style", "visible")
POLYHEDRON_FIELDS = ("color", "material", "visible", "hide_covered_bonds")

Rule = TypeVar("Rule", BondRule, PolyhedronRule)


def in_cascade_order(styles: list[Rule]) -> list[Rule]:
    """The style rules strongest first: label rules before element rules, and later before earlier within a level."""
    return sorted(reversed(styles), key=lambda style: style.match != "labels")


def styled(rule: Rule, matching: list[Rule], fields: tuple[str, ...], defaults: dict[str, Any]) -> Rule:
    """The rule with each field it leaves at the default taken from the first matching style rule that sets it."""
    update = {}
    for name in fields:
        if getattr(rule, name) != defaults[name]:
            continue
        for style in in_cascade_order(matching):
            if getattr(style, name) != defaults[name]:
                update[name] = getattr(style, name)
                break
    return rule.model_copy(update=update) if update else rule


def styled_bond(rule: BondRule, styles: list[BondRule], a: Site, b: Site) -> BondRule:
    """The look of the bond that `rule` draws between a and b: the rule's own fields, then the bond style rules that
    name the pair."""
    return styled(rule, [style for style in styles if bond_matches(style, a, b)], BOND_FIELDS, DEFAULTS["bond"])


def styled_polyhedron(
    rule: PolyhedronRule, styles: list[PolyhedronRule], center: Site, ligands: list[Site]
) -> PolyhedronRule:
    """The look of the hull that `rule` draws around a center: the rule's own fields, then the polyhedron style rules
    that name its center and one of its ligands."""
    matching = [style for style in styles if names_hull(style, center, ligands)]
    return styled(rule, matching, POLYHEDRON_FIELDS, DEFAULTS["polyhedron"])
