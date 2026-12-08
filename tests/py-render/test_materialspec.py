from __future__ import annotations

import json
from dataclasses import replace
from pathlib import Path

from gemmy.model.scene import Scene
from gemmy.model.wire import MaterialStyle, from_dict
from gemmy.render.materials import ShaderSpec, resolve_shader, shade_bands
from gemmy.render.walk import build_scene_with_backend
from gemmy.settings import PolyhedronStyle, RenderSettings
from recording import RecordingBackend

SCENE_FIXTURES = Path(__file__).parents[1] / "fixtures-scene"


def _poly(**kw):
    base = dict(
        transmission=None,
        opacity=None,
        roughness=None,
        ior=1.05,
        absorption=0.0,
        edge_color=None,
        edge_width=0.05,
        scale=1.0,
    )
    return PolyhedronStyle(**{**base, **kw})


def _mat(**kw):
    base = dict(type="principled", base_color=(0.8, 0.8, 0.8, 1.0), roughness=0.4, metallic=0.0, alpha=1.0)
    return MaterialStyle(**{**base, **kw})


def test_opaque_polyhedron_from_alpha() -> None:
    spec = resolve_shader(_mat(alpha=1.0), polyhedron=_poly())
    assert spec.transmission == 0.0 and spec.alpha == 1.0 and spec.absorption_density == 0.0


def test_translucent_polyhedron_transmits_by_alpha() -> None:
    spec = resolve_shader(_mat(alpha=0.2), polyhedron=_poly())
    assert abs(spec.transmission - 0.8) < 1e-9 and spec.alpha == 1.0


def test_overrides_win() -> None:
    style = _poly(transmission=0.92, opacity=1.0, roughness=0.1)
    spec = resolve_shader(_mat(alpha=0.2), polyhedron=style)
    assert spec.transmission == 0.92 and spec.roughness == 0.1


def test_opacity_override_makes_opaque() -> None:
    spec = resolve_shader(_mat(alpha=0.2), polyhedron=_poly(opacity=1.0))
    assert spec.transmission == 0.0


def test_plain_material_untouched_and_matte() -> None:
    assert resolve_shader(_mat(roughness=0.3)).roughness == 0.3
    assert resolve_shader(_mat(roughness=0.3), matte=True).emission == 1.0


def _shaders(scene: Scene) -> dict[str, ShaderSpec]:
    """The shader the walk gives each material of the scene, under the default plan."""
    backend = RecordingBackend()
    build_scene_with_backend(scene, backend, RenderSettings().resolve("scene.json"))
    return {args[0]: args[1] for args, _ in backend.of("ensure_material")}


def test_polyhedron_materials_come_from_the_polyhedra_and_clusters_only() -> None:
    scene = from_dict(Scene, json.loads((SCENE_FIXTURES / "ring-molecule-polyhedron.json").read_text(encoding="utf-8")))
    # A material named like a polyhedron, used by no polyhedron or cluster, is an ordinary material (no name rule).
    scene = replace(scene, materials={**scene.materials, "polyhedron_x": _mat(alpha=0.2)})
    mesh = {p.material for p in scene.polyhedra} | {c.material for c in scene.clusters}
    assert mesh and "polyhedron_x" not in mesh
    plan = RenderSettings().resolve("scene.json")
    bands = shade_bands(plan.look.toon_bands, plan.look.shadow)
    shaders = _shaders(scene)
    for name, style in scene.materials.items():
        polyhedron = plan.polyhedron if name in mesh else None
        expected = resolve_shader(style, polyhedron=polyhedron, srgb=plan.look.srgb_colors, bands=bands)
        assert shaders[name] == expected, name


def test_flat_materials_are_emission_fills() -> None:
    spec = resolve_shader(_mat(), matte=True)
    assert spec.emission == 1.0 and spec.specular == 0.0


def test_translucent_polyhedron_in_a_toon_look_is_blended_not_transmissive() -> None:
    bands = ((0.0, 0.7), (0.6, 1.0))
    spec = resolve_shader(_mat(alpha=0.2), polyhedron=_poly(), bands=bands)
    assert spec.blended and spec.alpha == 0.2 and spec.transmission == 0.0 and spec.bands == bands
    assert not resolve_shader(_mat(alpha=1.0), polyhedron=_poly(), bands=bands).blended
    assert not resolve_shader(_mat(alpha=0.2), polyhedron=_poly(), bands=()).blended  # other looks keep transmission
    assert not resolve_shader(_mat(alpha=0.2), polyhedron=_poly(transmission=0.5), bands=bands).blended
    assert not resolve_shader(_mat(alpha=0.2), bands=bands).blended  # atoms and bonds are never ghosts
