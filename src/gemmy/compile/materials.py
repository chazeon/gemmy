"""Material resolution and element style lookup."""

from __future__ import annotations

import dataclasses
from dataclasses import dataclass

from ..color_schemes import ElementEntry
from ..config import ElementStyle, SceneConfig
from ..model.wire import Color, MaterialStyle
from .sites import Site

# Two alphas closer than this are the same alpha: a base material keeps its id when only rounding differs.
ALPHA_MATCH_TOLERANCE = 1e-8


@dataclass(frozen=True)
class ResolvedStyle:
    """The style an atom is drawn with: every field has a value."""

    visible: bool = True
    representation: str = "sphere"
    radius: float = 0.35
    color: Color = (0.8, 0.8, 0.8, 1.0)
    material: str = "matte"


_FIELDS = tuple(field.name for field in dataclasses.fields(ResolvedStyle))


def resolve_style(config: SceneConfig, label: str, element: str, table: dict[str, ElementEntry]) -> ResolvedStyle:
    """The style of an atom with this label and element, field by field: the label's own entry (`elements`), else the
    element's (`element_styles`), else the scheme's table (color and radius), else the "default" entry, else the
    built-in style. `table` is the element table of the scheme the structure takes (color_schemes.element_table).
    web/src/build/rules/style-resolve.ts styleOf is the same rule."""
    scheme = table.get(element)
    layers = [
        config.elements.get(label),
        config.element_styles.get(element),
        None if scheme is None else ElementStyle(color=scheme.color, radius=scheme.radius),
        config.elements.get("default"),
    ]
    chosen = {}
    for name in _FIELDS:
        for layer in layers:
            if layer is not None and getattr(layer, name) is not None:
                chosen[name] = getattr(layer, name)
                break
    return ResolvedStyle(**chosen)


def style_for(config: SceneConfig, site: Site, table: dict[str, ElementEntry]) -> ResolvedStyle:
    return resolve_style(config, site.label, site.element, table)


def shape_color(
    config: SceneConfig, table: dict[str, ElementEntry], name: str, match: str, element_of: dict[str, str]
) -> Color:
    """The color of a polyhedron or cluster rule that sets none: the resolved color of its center label (a cluster:
    its first atom). `name` is a label, or an element symbol with match "elements"; `element_of` gives each label of the
    structure its element."""
    element = name if match == "elements" else element_of.get(name, name)
    return resolve_style(config, name, element, table).color


def is_hidden(style: ResolvedStyle) -> bool:
    return not style.visible or style.representation == "hidden"


def _variant_id(base_material: str, color: Color) -> str:
    # -0.0 is written as 0.0: a JSON -0 reads as the integer 0 here, and the TypeScript side reads it as -0 (both must
    # give one id; web/src/build/rules/material-table.ts does the same).
    values = [0.0 if c == 0 else c for c in color]
    parts = "_".join(f"{value:.4f}" for value in values)
    return f"{base_material}_{parts}".replace("-", "m").replace(".", "p")


def ghost_color(color: Color, opacity: float, saturation: float, value: float) -> Color:
    """Tinted glass: same hue, saturation scaled by `saturation`, brightness `value`, alpha `opacity`."""
    import colorsys

    h, s, _ = colorsys.rgb_to_hsv(color[0], color[1], color[2])
    r, g, b = colorsys.hsv_to_rgb(h, s * saturation, value)
    return (r, g, b, opacity)


class MaterialTable:
    """Config materials plus color variants created on demand."""

    def __init__(self, base: dict[str, MaterialStyle]) -> None:
        self.materials: dict[str, MaterialStyle] = dict(base)
        self._variants: dict[tuple[str, Color], str] = {}

    def resolve(self, base_material: str, color: Color) -> str:
        key = (base_material, color)
        if key in self._variants:
            return self._variants[key]
        base = self.materials.get(base_material)
        if base is None:
            base = MaterialStyle()
            self.materials[base_material] = base
        if base.base_color == color and abs(base.alpha - color[3]) <= ALPHA_MATCH_TOLERANCE:
            material_id = base_material
        else:
            candidate = _variant_id(base_material, color)
            suffix = 1
            while candidate in self.materials:
                candidate = f"{_variant_id(base_material, color)}_{suffix}"
                suffix += 1
            self.materials[candidate] = MaterialStyle(
                type=base.type,
                base_color=color,
                roughness=base.roughness,
                metallic=base.metallic,
                alpha=color[3],
            )
            material_id = candidate
        self._variants[key] = material_id
        return material_id

    def base(self, base_material: str) -> str:
        """A material drawn as it is (a bond in the material's own gray): its id, made if the config has none."""
        self.materials.setdefault(base_material, MaterialStyle())
        return base_material


def visible_sites(config: SceneConfig, sites: list[Site], table: dict[str, ElementEntry]) -> list[Site]:
    """Sites that may get a sphere or arrow (hidden elements/labels are dropped)."""
    return [site for site in sites if not is_hidden(style_for(config, site, table))]
