# compile/: structure + config to `scene.json`

Outer process (numpy and scipy allowed). The stages that decide which atoms are shown, as plain functions in a fixed
order. Stages take plain data and return plain data. The pipeline accumulates warnings and assembles geometry in `KeyedAssembler` (`assemble.py`).

## Owns

| File | Stage |
|---|---|
| `lattice.py` | offsets, snap and wrap, box shifts, limits, convex hull (numpy) |
| `canonical_faces.py` | coplanar convex-hull face fanning |
| `sites.py` | `Site`, snap and wrap, display box, limits, name matching, `point_key` |
| `window.py` | window tests, Cartesian limits, display box (twin of `web/src/build/engine/window.ts`) |
| `groups.py` | placement groups and wrap shifts (twin of `web/src/build/engine/groups.ts`) |
| `labels.py` | label sources (sidecar file, labeler hook) and applying them |
| `selection.py` | labels, indices, `shell_of`; apart from `sites` because it needs `polyhedra` |
| `bonds.py` | neighbor graph, rule matching, bond finding, completion and closing |
| `polyhedra.py`, `clusters.py` | coordination polyhedra; molecules and rings |
| `far_atoms.py` | the atoms a neighbor list refuses (fastatoms' rule) |
| `displacements.py` | displacement arrows |
| `materials.py` | element style, material variants, visibility; `resolve_style`, `shape_color` |
| `rule_styles.py` | bond and polyhedron style cascade (twin of `web/src/build/rules/rule-styles.ts`) |
| `material_ids.py` | JS-matching material ids |
| `keys.py` | scene instance keys and entities (twin of `web/src/build/engine/keys.ts`) |
| `assemble.py` | `KeyedAssembler`, `Coloring`, `DefinedMaterials` (twin of `web/src/build/engine/assemble.ts`) |
| `pipeline.py` | `compile_scene`, `compile_scene_from_files`, `compile_to_json` (the file IO around the stages) |
| `frame_facts.py` | one structure frame's facts (phase 4 step 4g.3): sites, window, placement, graph, hulls (twin of `web/src/build/engine/frame-facts.ts`) |
| `assemble_frame.py` | the one-frame compile, stages 5 to 13 (`compile_structure`; twin of `web/src/build/engine/assemble-frame.ts`) |

`frame_facts.py` checks refs, resolves periodic axes, builds the neighbor graph, far mask and placement groups on the
positions as read, builds sites, applies labels, snaps sites, and places images through the window and Cartesian limits.
`assemble_frame.py` applies selection, resolves highlights and prepares hulls, adds sites and clusters, adds bonds and
their ends, adds polyhedra and arrows, then closes bonds. Visibility is applied during primitive emission. The
user-facing rule, with its edge cases, is README.md "Which atoms are shown".

## Entry points

`compile_structure(structure, config, labels, vectors)` (stages only, in `assemble_frame.py`, returning a plain scene
document dict), `compile_scene` (adds the displacement and label files and decodes to `Scene`),
`compile_scene_from_files` (config and structure files), `compile_to_json` (writes the JSON with `model/scene_file.py`).
The CLI is `gemmy compile` (`cli.py`, lazily imported). The pipeline entry points return a `Scene`
(`src/gemmy/model/scene.py`).

## Rules

- The scene layout is the contract in `model/scene.py` (`SCENE_SCHEMA_VERSION`, read from `scene_version.json`): keyed
  records (points, topologies, atoms, bonds, polyhedra, clusters, arrows) that name point keys and integer rule indices
  (into `rules`) and never copy geometry. A contract change is its own
  commit, with the golden files updated in that commit only (CLAUDE.md, "Contracts").
- Color and radius come from one resolver (`resolve_style`, `shape_color`); the config holds only choices (`docs/ui.md`,
  "Colors: the config holds only choices"). The scheme tables are `src/gemmy/schemes/*.json`, shared with the page.
- Periodic axes are one resolved flag triple read by every stage (`resolved_periodic`); an open axis only cuts. Reader
  contract R25.
- A new stage is a file and a line in `assemble_frame.py`. No stub or identity files; no re-exports.
- Imports: ase, numpy, scipy and pydantic are fine here; `render/**` and `model/` must not import this package
  (`tests/always/test_import_boundaries.py`).

## Tests

- `tests/py-compile/test_golden.py` compares its named scene fixtures against their `scene.golden.json` files. Regenerate
  only deliberately: `GEMMY_UPDATE_GOLDEN=1 uv run pytest tests/py-compile/test_golden.py`.
- `tests/py-compile/test_compile_stages.py`, `tests/py-compile/test_lattice.py`, `tests/compile/test_whole_molecules.py`,
  `tests/py-config/test_config.py`, `tests/cli/test_cli_colors.py` and `tests/cli/test_examples.py` (compiles every
  committed example).

## Twin

The TypeScript twin spans `web/src/build/compile/` (`web/src/build/compile/README.md`), `web/src/build/engine/`
(`web/src/build/engine/README.md`), `web/src/build/rules/` and `web/src/build/config/`. Parity: `tests/compile/test_ts_compile.py` (full scene, every fixture and small example),
`tests/structure/test_ts_stages.py`, `tests/rules/test_ts_sites.py`, `tests/rules/test_ts_bonds.py` and
`tests/config/test_ts_config.py`. A rule changed here is changed there in the same series, and the other way round.
