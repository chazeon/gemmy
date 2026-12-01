"""The viewer draws from instance matrices and merged triangle lists built by pure TypeScript (web/src/render/
instancing.ts, bundled by tests/viewer_bundle.py); run that module in node.

The module turns a scene into
matrix lists per (shape, material) and a triangle soup per polyhedron material; here the matrices are checked to put
the unit shapes where the bond, dash and arrow geometry says, and the face -> polyhedron map to be exact.
"""

from __future__ import annotations

import json
import math
import os
import subprocess
from pathlib import Path

import pytest

from viewer_bundle import available, header

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")

TOPOLOGY = {
    "id": "t",
    "point_ids": ["c", "x", "y", "z", "w"],
    "faces": [[0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 1], [1, 2, 3], [1, 3, 4]],
}
SCENE = {
    "source_comment": "instancing fixture",
    "materials": {"m": {"base_color": [1, 0, 0, 1]}, "n": {"base_color": [0, 0, 1, 0.4]}},
    "points": [
        {"id": "a", "element": "O", "label": "O", "position": [0, 0, 0]},
        {"id": "b", "element": "H", "label": "H", "position": [0, 0, 1.0]},
        {"id": "far", "element": "H", "label": "H", "position": [0, 3.0, 0]},
        {"id": "c", "element": "Si", "label": "Si", "position": [0, 0, 0]},
        {"id": "x", "element": "O", "label": "O", "position": [1, 0, 0]},
        {"id": "y", "element": "O", "label": "O", "position": [0, 1, 0]},
        {"id": "z", "element": "O", "label": "O", "position": [-1, 0, 0]},
        {"id": "w", "element": "O", "label": "O", "position": [0, 0, 1]},
        {"id": "d", "element": "Si", "label": "Si", "position": [5, 0, 0]},
        {"id": "dx", "element": "O", "label": "O", "position": [6, 0, 0]},
        {"id": "dy", "element": "O", "label": "O", "position": [5, 1, 0]},
        {"id": "dz", "element": "O", "label": "O", "position": [4, 0, 0]},
        {"id": "dw", "element": "O", "label": "O", "position": [5, 0, 1]},
    ],
    "topologies": [TOPOLOGY, {**TOPOLOGY, "id": "u", "point_ids": ["d", "dx", "dy", "dz", "dw"]}],
    "primitives": {
        "atoms": [
            {"id": "a0", "point_id": "a", "radius": 0.5, "material_id": "m", "element": "O", "label": "O"},
            {"id": "a1", "point_id": "b", "radius": 0.2, "material_id": "m", "element": "H", "label": "H"},
        ],
        "bonds": [
            {"id": "b0", "a_point_id": "a", "b_point_id": "b", "radius": 0.1, "material_id": "m"},
            {"id": "b1", "a_point_id": "a", "b_point_id": "far", "radius": 0.05, "material_id": "m", "style": "dashed"},
            {"id": "b2", "a_point_id": "a", "b_point_id": "far", "radius": 0.05, "material_id": "m", "style": "dotted"},
        ],
        "displacements": [{"id": "d0", "start_point_id": "a", "vector": [0, -1, 0], "anchor": "tail"}],
        "polyhedra": [
            {"id": "p0", "topology_id": "t", "center_point_id": "c", "ligand_point_ids": ["x"], "material_id": "m"},
            {"id": "p1", "topology_id": "u", "center_point_id": "d", "ligand_point_ids": ["dx"], "material_id": "n"},
            {"id": "p2", "topology_id": "t", "center_point_id": "c", "ligand_point_ids": ["x"], "material_id": "m"},
        ],
    },
}


def _run(body: str, tmp_path: Path) -> dict:
    script = tmp_path / "instancing.mjs"
    script.write_text(header() + f"\nconst data = {json.dumps(SCENE)};\n" + body, encoding="utf-8")
    result = subprocess.run(["node", str(script)], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)


def _apply(m: list[float], p: tuple[float, float, float]) -> list[float]:  # column-major 4x4 times a point
    return [m[i] * p[0] + m[4 + i] * p[1] + m[8 + i] * p[2] + m[12 + i] for i in range(3)]


def test_along_matrix_puts_the_unit_cylinder_between_the_ends(tmp_path: Path) -> None:
    dirs = [[0, 1, 0], [0, -1, 0], [1, 0, 0], [0, 0, -1], [0.6, 0.0, 0.8], [-0.3, -0.5, math.sqrt(1 - 0.34)]]
    out = _run(
        f"console.log(JSON.stringify({json.dumps(dirs)}.map((d) => alongMatrix([1, 2, 3], d, 0.5, 4))));",
        tmp_path,
    )
    for d, m in zip(dirs, out, strict=True):
        top, bottom = _apply(m, (0, 0.5, 0)), _apply(m, (0, -0.5, 0))
        assert [t - b for t, b in zip(top, bottom, strict=True)] == pytest.approx([4 * x for x in d], abs=1e-9)
        assert [(t + b) / 2 for t, b in zip(top, bottom, strict=True)] == pytest.approx([1, 2, 3], abs=1e-9)
        for column in (m[0:3], m[8:11]):  # the radial axes are perpendicular to the axis and 0.5 long
            assert math.hypot(*column) == pytest.approx(0.5, abs=1e-9)
            assert sum(c * x for c, x in zip(column, d, strict=True)) == pytest.approx(0, abs=1e-9)


def test_instances_are_grouped_by_shape_and_material(tmp_path: Path) -> None:
    out = _run(
        "console.log(JSON.stringify(instanceGroups(data).map((g) => ({...g, count: g.refs.length}))));", tmp_path
    )
    got = {(g["shape"], g["material"], g["outlined"]): g for g in out}
    assert set(got) == {
        ("sphere", "m", True),
        ("cylinder", "m", True),  # the solid bond ...
        ("cylinder", "m", False),  # ... and the dashes, which have no outline
        ("dot", "m", False),
        ("cylinder", None, True),  # arrow shaft
        ("cone", None, True),  # arrow head
    }
    atoms = got["sphere", "m", True]
    assert [a["id"] for a in atoms["refs"]] == ["a0", "a1"]
    assert _apply(atoms["matrices"][16:32], (0, 0, 1)) == pytest.approx([0, 0, 1.2])  # H atom: radius 0.2 at z = 1
    solid = got["cylinder", "m", True]
    assert solid["count"] == 1
    assert _apply(solid["matrices"], (0, 0.5, 0)) == pytest.approx([0, 0, 1.0])  # a bond from the origin to the H
    assert got["cylinder", "m", False]["count"] > 1
    assert got["dot", "m", False]["count"] > 1


def _centers_y(group: dict) -> list[float]:
    """The y of each instance's center (a dash or dot of the long bond along y)."""
    return [_apply(group["matrices"][16 * i : 16 * i + 16], (0, 0, 0))[1] for i in range(group["count"])]


def test_a_bond_colored_by_its_atoms_is_drawn_as_two_halves_in_two_materials(tmp_path: Path) -> None:
    """With `b_material_id` a solid bond is two cylinders meeting at the midpoint, each dash that crosses it is cut
    there, and each dot is in the half it is in: the half at a in `material_id`, the half at b in `b_material_id`."""
    scene = json.loads(json.dumps(SCENE))
    for bond in scene["primitives"]["bonds"]:
        bond["b_material_id"] = "n"
    script = tmp_path / "halves.mjs"
    script.write_text(
        header()
        + f"\nconst data = {json.dumps(scene)};\n"
        + "console.log(JSON.stringify(instanceGroups(data).map((g) => ({...g, count: g.refs.length}))));",
        encoding="utf-8",
    )
    result = subprocess.run(["node", str(script)], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    got = {(g["shape"], g["material"], g["outlined"]): g for g in json.loads(result.stdout)}
    # The solid bond a (0,0,0) -> b (0,0,1): one cylinder per half, meeting at z = 0.5.
    first, second = got["cylinder", "m", True], got["cylinder", "n", True]
    assert first["count"] == second["count"] == 1
    assert _apply(first["matrices"], (0, 0.5, 0)) == pytest.approx([0, 0, 0.5])
    assert _apply(first["matrices"], (0, -0.5, 0)) == pytest.approx([0, 0, 0])
    assert _apply(second["matrices"], (0, 0.5, 0)) == pytest.approx([0, 0, 1.0])
    assert _apply(second["matrices"], (0, -0.5, 0)) == pytest.approx([0, 0, 0.5])
    # The dashes and the dots of the long bond a -> far: each piece lies in one half, and both halves have some.
    for shape in ("cylinder", "dot"):
        in_a, in_b = got[shape, "m", False], got[shape, "n", False]
        assert in_a["count"] > 0 and in_b["count"] > 0
        assert max(_centers_y(in_a)) <= 1.5 + 1e-9 and min(_centers_y(in_b)) >= 1.5 - 1e-9


def test_polyhedron_groups_map_triangles_back_to_polyhedra(tmp_path: Path) -> None:
    out = _run("console.log(JSON.stringify(polyhedronGroups(data)));", tmp_path)
    by_material = {g["material"]: g for g in out}
    assert set(by_material) == {"m", "n"}
    solid = by_material["m"]
    assert solid["ranges"] == [[0, 0, 6], [2, 6, 6]]
    assert solid["owner"] == [0] * 6 + [2] * 6
    assert len(solid["positions"]) == 12 * 9
    assert by_material["n"]["owner"] == [1] * 6 and by_material["n"]["ranges"] == [[1, 0, 6]]
    assert len(solid["edges"]) % 6 == 0 and len(solid["edges"]) > 0


# ---- the static output, pinned ----
# The static instance lists (instanceGroups) and polyhedron lists (polyhedronGroups) are hashed for every committed
# fixture and for one mutated scene: dashed and dotted bonds, tip and tail anchors, arrow and line displacements. The
# hashes were made from the code before the motion frame (commit 3b575d4^, the pre-change render/instancing.ts), by
# the same script as _static_hashes below, so a refactor that changes what is drawn at rest fails here.
# To regenerate deliberately (only for an intended change to the static output, and say why in the commit):
#   GEMMY_PRINT_HASHES=1 uv run pytest -s tests/test_view_instancing.py::test_static_output_is_pinned
# then paste the printed dict into PINNED_HASHES.
PINNED_HASHES: dict[str, str] = {
    "benzene": "554e95a4c9c37d079e3ed661d3730bde71c012c86f656144278faa5ef86986aa",
    "box": "7b2df23683af61a2ad0e75a275613c5b8e3d2307b03a0b561df40c8af8803d71",
    "chair-cyclohexane": "46031504b1407818e0fa6effaacdeba0db76f5e6f9c46f535ddbbe55ba1a0b28",
    "corner_poly": "8836f82c60c9451790f2894c397f237b983ce50301870d28a8d7db9ea81abb54",
    "flat_poly": "40e237315e54112134d22d090d14e53a86837d3454bec5d996887397e8b6beab",
    "hydroxide": "4a48bd0601bd97922eb8f7caed68582f2069c9f87e2ff2f647725ded2ab46d3e",
    "labels": "00bf6981732e40fa617d9c47d5aec6a44b9f486fe26006b3ed10ff57f71b5737",
    "mutated-benzene": "c870211e346def771c1ad5d5b1e440c0c3c61f173c45ad68f290cf3b9a4e950b",
    "naphthalene": "838026261e32dfaa504e9bf27685e5c9c14b4287d1ccca718c1cb196bcea564a",
    "rocksalt": "8d7fcf97ff1b5128711a95092933e2b58733f811210ff469de5f03263267c0d9",
    "select_shell": "9e1a4242ae46c422a8f3846c7a60c764b9696b4aaecf43b16c4084df69f2d723",
    "wrap": "69e528fe80e83c1dda4d78e87f7bdc6d6cc2f81abb569c282eb857781b561a4f",
}
FIXTURES = Path(__file__).parent / "fixtures"

STATIC_HASH_SCRIPT = """
import fs from "node:fs";
import crypto from "node:crypto";
const scenes = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const hashes = {};
for (const [name, scene] of Object.entries(scenes)) {
  const groups = instanceGroups(scene).map(({ shape, material, outlined, matrices, refs, bonds }) => ({
    shape, material, outlined, matrices, refs, bonds,
  }));
  const polys = polyhedronGroups(scene).map(({ material, positions, edges, owner, ranges }) => ({
    material, positions, edges, owner, ranges,
  }));
  hashes[name] = crypto.createHash("sha256").update(JSON.stringify({ groups, polys })).digest("hex");
}
console.log(JSON.stringify(hashes));
"""


def pinned_scenes() -> dict[str, dict]:
    """Every committed fixture's compiled scene, and the mutated benzene scene the hashes also cover."""
    scenes = {
        path.parent.name: json.loads(path.read_text(encoding="utf-8"))
        for path in sorted(FIXTURES.glob("*/scene.golden.json"))
    }
    scene = json.loads((FIXTURES / "benzene" / "scene.golden.json").read_text(encoding="utf-8"))
    bonds = scene["primitives"]["bonds"]
    bonds[0]["style"] = "dashed"
    bonds[1]["style"] = "dotted"
    atom = scene["primitives"]["atoms"][0]
    scene["primitives"]["displacements"] = [
        {
            "id": f"d{i}",
            "start_point_id": atom["point_id"],
            "vector": vector,
            "mode": mode,
            "anchor": anchor,
            "radius": 0.1,
            "material_id": atom["material_id"],
        }
        for i, (vector, mode, anchor) in enumerate(
            [
                ([0.0, 0.8, 0.0], "arrow", "tip"),
                ([0.0, 0.0, 0.6], "arrow", "tail"),
                ([0.5, 0.0, 0.0], "line", "tip"),
                ([0.0, -0.4, 0.0], "line", "tail"),
            ]
        )
    ]
    scenes["mutated-benzene"] = scene
    return scenes


def _static_hashes(tmp_path: Path, scenes: dict[str, dict]) -> dict[str, str]:
    scene_path = tmp_path / "scenes.json"
    scene_path.write_text(json.dumps(scenes), encoding="utf-8")
    script = tmp_path / "static_hashes.mjs"
    script.write_text(header() + STATIC_HASH_SCRIPT, encoding="utf-8")
    run = subprocess.run(["node", str(script), str(scene_path)], capture_output=True, text=True)
    assert run.returncode == 0, run.stderr
    return json.loads(run.stdout)


@pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")
def test_static_output_is_pinned(tmp_path: Path) -> None:
    hashes = _static_hashes(tmp_path, pinned_scenes())
    if os.environ.get("GEMMY_PRINT_HASHES"):
        print(json.dumps(hashes, indent=2, sort_keys=True))
    assert hashes == PINNED_HASHES, "the static output changed; see the comment above PINNED_HASHES"
