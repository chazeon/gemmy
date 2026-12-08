# render/: a scene to a Blender render

Render side: stdlib and `bpy` only. `bpy` is imported lazily inside the Blender code. Reads an already-validated
`scene.json` with `model.scene_file.load_scene`, which checks the schema version and builds a `Scene`. Full
validation happens in the outer process only (`model.scene.validate_scene`).

## Owns

- `walk.py`: `render_plan(plan, backend)` and `build_scene_with_backend`. `render_plan` loads the scene, calls
  the walk to recenter it and build every keyed primitive through the backend Protocols, then computes bounds for
  framing and renders each shot.
- `runner.py`: the helpers the walk draws with (the axis triple, the plain material, the camera in recentered
  coordinates, the box outline, the lattice directions).
- `protocols.py`: the backend contract (`Geometry`, `Stage`, `SceneBackend`, `AxesSpec`). All methods are mandatory; the
  walk never probes a backend with `hasattr`.
- `looks.py`: look presets, named views and camera framing, one registry entry each (data, no bpy).
- `materials.py`: a scene material to a `ShaderSpec` (pure; no bpy, no name-based special cases).
- `launch.py`: find Blender (`find_blender`) and run a resolved plan in it (`run_plan_in_blender`). `gemmy render` uses
  `launch.py` to find Blender and start `_run-plan` inside it.
- `blender/`: the one backend, one mixin per concern: `atoms` (linked duplicates, Geometry Nodes instancing),
  `primitives`, `keyed` (keyed geometry methods storing record keys on objects), `materials`, `world` (lights, backdrop,
  camera), `renderer` (device, engine, output), `overlay` (axes triad).
- The numbers the backend applies come from `src/gemmy/geom.py` (vectors, look-at, cylinders, arrows, dashes, bounds,
  screen directions, axis labels). The backend gets numbers from there and only applies transforms.

## Rules

- Minimum Blender 4.2 LTS (Python 3.11). Run the in-process Blender tests with `scripts/check.sh --blender`. Keep
  Blender runs tiny: a Blender out-of-memory can freeze the machine.
- Imports: no ase, numpy, scipy, pydantic, tyro or fastatoms in any scope; no `compile`, `readers` or `config` at module
  level (CLAUDE.md table, `tests/always/test_import_boundaries.py`).
- Settings and plan are `src/gemmy/settings.py` (`RenderSettings` is what the user writes, `RenderPlan` is resolved). A
  new look, view or material rule is a registry entry or table row, not a branch in the walk.
- Add a backend feature by adding a Protocol method and implementing it in the mixin for its concern.

## Tests

- `tests/cli/test_runner.py` (the runner through a recording backend), `tests/cli/test_blender_launch.py`,
  `tests/cli/test_settings.py`, `tests/py-render/test_looks.py`, `tests/camera/test_geom.py`, `tests/py-compile/test_geometry.py`
  and `tests/always/test_import_boundaries.py`.
- `tests/py-render/test_blender.py` drives the real backend in-process (marker `blender`, `scripts/check.sh --blender`; skipped when
  `bpy` is missing).

## Twin

The viewer draws the same scene in three.js (`web/src/view/render/`, `web/src/view/camera/`). The geometry that both must
agree on: `tests/camera/test_view_framing.py` checks framing. `src/gemmy/view.py` injects framing constants and axis font data into the viewer (`web/src/core/config.ts`
carries the framing numbers), so the page and the render share them.
