"""The motion frame's pure core (web/src/render/motion-frame.ts): the instance matrices and polyhedron vertices
that follow the points, run in node through tests/viewer_bundle.py.

Frame 0 is checked against instanceGroups (the matrices drawn today), a moved point against the instances that use it,
a bond's length and direction against its ends, and the update loop against allocation. The scenes are the benzene
fixture with a dashed and a dotted bond and two displacements added, and a synthetic 10k-atom chain for the timing.
"""

from __future__ import annotations

import copy
import json
import subprocess
from pathlib import Path

import pytest

from viewer_bundle import available, header

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")

FIXTURES = Path(__file__).parent / "fixtures"
TOLERANCE = 1e-5  # the frame's buffers are float32; the rest matrices are doubles
SHIFT = [0.3, -0.2, 0.1]


def _benzene_with_pieces() -> dict:
    """The benzene fixture, with one dashed and one dotted bond and two displacements (an arrow and a line)."""
    scene = json.loads((FIXTURES / "benzene" / "scene.golden.json").read_text(encoding="utf-8"))
    scene = copy.deepcopy(scene)
    bonds = scene["primitives"]["bonds"]
    bonds[0]["style"] = "dashed"
    bonds[1]["style"] = "dotted"
    start = scene["primitives"]["atoms"][0]["point_id"]
    scene["primitives"]["displacements"] = [
        {
            "id": "d0",
            "start_point_id": start,
            "vector": [0.0, 0.8, 0.0],
            "mode": "arrow",
            "anchor": "tail",
            "radius": 0.1,
            "material_id": scene["primitives"]["atoms"][0]["material_id"],
        },
        {
            "id": "d1",
            "start_point_id": start,
            "vector": [0.0, 0.0, 0.6],
            "mode": "line",
            "anchor": "tip",
            "radius": 0.1,
            "material_id": scene["primitives"]["atoms"][0]["material_id"],
        },
    ]
    return scene


def _chain(atoms: int) -> dict:
    """A synthetic chain of atoms along x, each bonded to the next: the timing scene."""
    material = "m"
    points = [
        {
            "id": f"p{i}",
            "element": "C",
            "label": "C",
            "position": [1.5 * i, (i % 7) * 0.1, 0.0],
            "fractional": None,
            "ref": None,
        }
        for i in range(atoms)
    ]
    atoms_prims = [
        {"id": f"a{i}", "element": "C", "label": "C", "point_id": f"p{i}", "radius": 0.4, "material_id": material}
        for i in range(atoms)
    ]
    bonds = [
        {
            "id": f"b{i}",
            "a_point_id": f"p{i}",
            "b_point_id": f"p{i + 1}",
            "radius": 0.1,
            "material_id": material,
            "a_element": "C",
            "b_element": "C",
            "a_label": "C",
            "b_label": "C",
            "style": "solid",
        }
        for i in range(atoms - 1)
    ]
    return {
        "source_comment": "chain",
        "materials": {
            material: {"type": "toon", "base_color": [0.5, 0.5, 0.5, 1], "roughness": 0.5, "metallic": 0, "alpha": 1}
        },
        "points": points,
        "topologies": [],
        "primitives": {"atoms": atoms_prims, "bonds": bonds, "polyhedra": [], "displacements": []},
        "cell": None,
        "schema_version": 1,
    }


def _point_index(scene: dict, point_id: str) -> int:
    return next(i for i, p in enumerate(scene["points"]) if p["id"] == point_id)


def _run(tmp_path: Path, body: str, scene: dict, *extra: object, expose_gc: bool = False) -> dict:
    """Runs a script with the bundle loaded and `scene` as `scene`, and returns the JSON value its `result` holds."""
    scene_path = tmp_path / "scene.json"
    scene_path.write_text(json.dumps(scene), encoding="utf-8")
    script = tmp_path / "animate.mjs"
    script.write_text(
        header()
        + "import fs from 'node:fs';\n"
        + f"const scene = JSON.parse(fs.readFileSync({json.dumps(str(scene_path))}, 'utf8'));\n"
        + f"const extra = {json.dumps(list(extra))};\n"
        + body
        + "\nconsole.log(JSON.stringify(result));\n",
        encoding="utf-8",
    )
    command = ["node", "--expose-gc", str(script)] if expose_gc else ["node", str(script)]
    run = subprocess.run(command, capture_output=True, text=True)
    assert run.returncode == 0, run.stderr
    return json.loads(run.stdout)


FRAME_ZERO = """
const groups = instanceGroups(scene);
const frame = new MotionFrame(scene);
let worst = 0;
let sameLayout = groups.length === frame.groups.length;
groups.forEach((g, i) => {
  const mine = frame.groups[i];
  sameLayout = sameLayout && g.matrices.length === mine.matrices.length;
  for (let k = 0; k < g.matrices.length && sameLayout; k++) {
    worst = Math.max(worst, Math.abs(g.matrices[k] - mine.matrices[k]));
  }
});
const shapes = groups.map((g) => `${g.shape}|${g.outlined}|${g.matrices.length / 16}`);
var result = { sameLayout, worst, shapes, polyhedra: frame.polyhedra.length };
"""


def test_frame_zero_is_the_matrices_drawn_today(tmp_path: Path) -> None:
    result = _run(tmp_path, FRAME_ZERO, _benzene_with_pieces())
    assert result["sameLayout"], result
    assert result["worst"] <= TOLERANCE, result
    shapes = result["shapes"]
    # The fixture has every kind: spheres, solid, dashed and dotted bonds, arrow shafts and heads, line displacements.
    assert any(s.startswith("sphere") for s in shapes)
    assert any(s.startswith("dot|") for s in shapes)
    assert any(s.startswith("cone|") for s in shapes)
    assert any(s.startswith("cylinder|false") for s in shapes)  # dashes


# Audit 3 item 4: the SVG export places a dashed bond with the dash count it has on the canvas (decided at the
# scene's own positions, as MotionFrame decides it), not the count its moved ends would give. The dashed bond's far end
# moves to twice its length, and the SVG's instances of that bond must be as many as the canvas's.
def test_svg_dashes_of_a_stretched_bond_are_the_canvas_dashes(tmp_path: Path) -> None:
    result = _run(
        tmp_path,
        """
const dashed = scene.primitives.bonds.find((b) => b.style === "dashed");
const ia = scene.points.findIndex((p) => p.id === dashed.a_point_id);
const ib = scene.points.findIndex((p) => p.id === dashed.b_point_id);
const at = (p) => scene.points[p].position;
const stretched = at(ib).map((x, axis) => at(ia)[axis] + 2 * (x - at(ia)[axis]));
const drawn = Float64Array.from(scene.points.flatMap((p, i) => (i === ib ? stretched : p.position)));
const canvas = new MotionFrame(scene).instances.filter((p) => p.bond === dashed).length;
const svg = instanceGroups(scene, drawn).flatMap((g) => g.bonds).filter((b) => b === dashed).length;
var result = { canvas, svg };
""",
        _benzene_with_pieces(),
    )
    assert result["canvas"] > 0
    assert result["svg"] == result["canvas"], result


def test_moving_one_point_moves_only_what_uses_it(tmp_path: Path) -> None:
    scene = _benzene_with_pieces()
    # A point that is both an atom's and a polyhedron's vertex, so both kinds of drawn thing have to follow it.
    atom_points = {a["point_id"] for a in scene["primitives"]["atoms"]}
    moved = next(
        i
        for i, p in enumerate(scene["points"])
        if p["id"] in atom_points and p["id"] in scene["topologies"][0]["point_ids"]
    )
    result = _run(
        tmp_path,
        """
const k = extra[0];
const shift = extra[1];
const frame = new MotionFrame(scene);
const before = frame.groups.map((g) => Float32Array.from(g.matrices));
const beforePoly = frame.polyhedra.map((p) => Float32Array.from(p.positions));
const positions = Float32Array.from(scene.points.flatMap((p) => p.position));
for (let axis = 0; axis < 3; axis++) positions[k * 3 + axis] += shift[axis];
frame.update(positions);
const changedInstances = new Set();
for (const p of frame.instances) {
  const now = frame.groups[p.group].matrices;
  const was = before[p.group];
  for (let j = 0; j < 16; j++) {
    if (now[p.slot * 16 + j] !== was[p.slot * 16 + j]) { changedInstances.add(p); break; }
  }
}
const using = new Set(frame.instances.filter((p) => p.points.includes(k)));
let changedNotUsing = 0;
for (const p of changedInstances) if (!using.has(p)) changedNotUsing++;
let unchangedUsing = 0;
for (const p of using) if (!changedInstances.has(p)) unchangedUsing++;
// Polyhedron vertices: a vertex that moved must sit at the moved point.
let polyMovedOther = 0;
let polyMovedHere = 0;
frame.polyhedra.forEach((poly, g) => {
  for (let v = 0; v < poly.corners.length; v++) {
    let moved = false;
    for (let axis = 0; axis < 3; axis++) {
      const i = v * 3 + axis;
      if (poly.positions[i] !== beforePoly[g][i]) moved = true;
    }
    if (moved && poly.corners[v] !== k) polyMovedOther++;
    if (moved && poly.corners[v] === k) polyMovedHere++;
  }
});
var result = { changed: changedInstances.size, using: using.size, changedNotUsing, unchangedUsing,
  polyMovedOther, polyMovedHere };
""",
        scene,
        moved,
        SHIFT,
    )
    assert result["changedNotUsing"] == 0, result
    assert result["unchangedUsing"] == 0, result
    assert result["changed"] > 0 and result["using"] > 0, result
    assert result["polyMovedOther"] == 0, result
    assert result["polyMovedHere"] > 0, result  # the polyhedron has a vertex at the moved point


def test_a_bond_follows_its_ends_in_length_and_direction(tmp_path: Path) -> None:
    scene = _benzene_with_pieces()
    bond = scene["primitives"]["bonds"][2]  # a solid bond
    end = _point_index(scene, bond["b_point_id"])
    result = _run(
        tmp_path,
        """
const bondId = extra[0];
const movedPoint = extra[1];
const shift = extra[2];
const frame = new MotionFrame(scene);
const positions = Float32Array.from(scene.points.flatMap((p) => p.position));
for (let axis = 0; axis < 3; axis++) positions[movedPoint * 3 + axis] += shift[axis];
frame.update(positions);
// A bond colored by its atoms is two halves: the pieces together run from the first end to the second.
const pieces = frame.instances.filter((p) => p.bond && p.bond.id === bondId).map((place) => {
  const m = frame.groups[place.group].matrices;
  const at = place.slot * 16;
  const colY = [m[at + 4], m[at + 5], m[at + 6]];
  const length = Math.hypot(...colY);
  const direction = colY.map((x) => x / length);
  const center = [m[at + 12], m[at + 13], m[at + 14]];
  const half = (sign) => center.map((x, k) => x + (sign * direction[k] * length) / 2);
  return { place, length, direction, from: half(-1), to: half(1) };
});
const ends = pieces[0].place.points.map((i) => scene.points[i].position.map((x, axis) => positions[i * 3 + axis]));
const [a, b] = ends;
const span = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
const unit = [(b[0] - a[0]) / span, (b[1] - a[1]) / span, (b[2] - a[2]) / span];
var result = {
  pieces: pieces.length,
  length: pieces.reduce((sum, piece) => sum + piece.length, 0), span,
  direction: pieces[0].direction, unit,
  start: pieces[0].from, end: pieces[pieces.length - 1].to, a, b,
  joint: pieces.length === 2 ? [pieces[0].to, pieces[1].from] : null,
};
""",
        scene,
        bond["id"],
        end,
        SHIFT,
    )
    assert result["length"] == pytest.approx(result["span"], abs=TOLERANCE)
    for got, want in zip(result["direction"], result["unit"], strict=True):
        assert got == pytest.approx(want, abs=TOLERANCE)
    for got, want in zip(result["start"], result["a"], strict=True):
        assert got == pytest.approx(want, abs=TOLERANCE)
    for got, want in zip(result["end"], result["b"], strict=True):
        assert got == pytest.approx(want, abs=TOLERANCE)
    assert result["pieces"] in (1, 2)
    if result["joint"] is not None:  # the halves meet
        for got, want in zip(*result["joint"], strict=True):
            assert got == pytest.approx(want, abs=TOLERANCE)


def test_a_dashed_bond_keeps_its_dashes_between_its_moved_ends(tmp_path: Path) -> None:
    scene = _benzene_with_pieces()
    bond = scene["primitives"]["bonds"][0]  # dashed
    end = _point_index(scene, bond["b_point_id"])
    result = _run(
        tmp_path,
        """
const bondId = extra[0];
const movedPoint = extra[1];
const shift = extra[2];
const frame = new MotionFrame(scene);
const positions = Float32Array.from(scene.points.flatMap((p) => p.position));
for (let axis = 0; axis < 3; axis++) positions[movedPoint * 3 + axis] += shift[axis];
frame.update(positions);
const pieces = frame.instances.filter((p) => p.bond && p.bond.id === bondId);
const first = pieces[0];
const last = pieces[pieces.length - 1];
const a = [0, 1, 2].map((k) => positions[first.points[0] * 3 + k]);
const b = [0, 1, 2].map((k) => positions[first.points[1] * 3 + k]);
function ends(piece) {
  const m = frame.groups[piece.group].matrices;
  const at = piece.slot * 16;
  const half = [m[at + 4] / 2, m[at + 5] / 2, m[at + 6] / 2];
  const c = [m[at + 12], m[at + 13], m[at + 14]];
  return [c.map((x, k) => x - half[k]), c.map((x, k) => x + half[k])];
}
var result = { count: pieces.length, startGap: Math.hypot(...ends(first)[0].map((x, k) => x - a[k])),
  endGap: Math.hypot(...ends(last)[1].map((x, k) => x - b[k])) };
""",
        scene,
        bond["id"],
        end,
        SHIFT,
    )
    assert result["count"] > 1, result
    assert result["startGap"] <= TOLERANCE, result  # the first dash starts at the first end
    assert result["endGap"] <= TOLERANCE, result  # and the last one ends at the second


def test_update_allocates_nothing_per_call(tmp_path: Path) -> None:
    """update() writes into buffers the frame made once. Garbage from it would be collected before a heap check sees
    it, so the check is that the buffers are the same objects after 1000 calls and the heap does not grow after a
    collection.
    """
    result = _run(
        tmp_path,
        """
const frame = new MotionFrame(scene);
const positions = Float32Array.from(scene.points.flatMap((p) => p.position));
const buffers = frame.groups.map((g) => g.matrices);
const polyBuffers = frame.polyhedra.map((p) => p.positions);
gc();
const before = process.memoryUsage().heapUsed;
for (let call = 0; call < 1000; call++) {
  positions[call % positions.length] += 1e-4;
  frame.update(positions);
}
gc();
const after = process.memoryUsage().heapUsed;
var result = {
  sameBuffers: frame.groups.every((g, i) => g.matrices === buffers[i]) &&
    frame.polyhedra.every((p, i) => p.positions === polyBuffers[i]),
  heapGrowth: after - before,
};
""",
        _benzene_with_pieces(),
        expose_gc=True,
    )
    assert result["sameBuffers"], result
    assert result["heapGrowth"] < 1_000_000, result  # bytes: a per-call allocation of the instances would be far more


def test_scene_positions_overwrite_only_the_mapped_points(tmp_path: Path) -> None:
    scene = {
        "source_comment": "positions",
        "materials": {},
        "points": [
            {
                "id": f"p{i}",
                "element": "C",
                "label": "C",
                "position": [float(i), 0.0, 0.0],
                "fractional": None,
                "ref": None,
            }
            for i in range(3)
        ],
        "topologies": [],
        "primitives": {"atoms": [], "bonds": [], "polyhedra": [], "displacements": []},
        "cell": None,
        "schema_version": 1,
    }
    result = _run(
        tmp_path,
        """
const map = { points: [{ atom: 0, fractional: [0.5, 0.5, 0.5] }], scenePoint: Int32Array.from([2]), centroids: [] };
const frames = [{ lattice: [[2, 0, 0], [0, 2, 0], [0, 0, 2]], fractional: [0.25, 0.5, 0.75] }];
const out = new Float32Array(9);
scenePositions(scene, map, frames, 0, out);
var result = Array.from(out);
""",
        scene,
    )
    # Point 2 is at the fraction 0.5 of the cell of edge 2 Å (frame 0 is the rest frame, so the atom has not moved).
    assert result == pytest.approx([0, 0, 0, 1, 0, 0, 1, 1, 1], abs=TOLERANCE)


def test_update_timing_at_ten_thousand_atoms(tmp_path: Path) -> None:
    scene = _chain(10_000)
    result = _run(
        tmp_path,
        """
const frame = new MotionFrame(scene);
const positions = Float32Array.from(scene.points.flatMap((p) => p.position));
for (let warm = 0; warm < 20; warm++) frame.update(positions);
const calls = 200;
const start = performance.now();
for (let call = 0; call < calls; call++) {
  positions[call % positions.length] += 1e-4;
  frame.update(positions);
}
var result = { msPerCall: (performance.now() - start) / calls, instances: frame.instances.length };
""",
        scene,
    )
    print(f"update() at 10k atoms: {result['msPerCall']:.3f} ms per call ({result['instances']} instances)")
    assert result["instances"] == 19_999  # 10k spheres and 9,999 bonds
    assert result["msPerCall"] < 100  # a loose bound: the frame loop is milliseconds, not a frame budget


# ---- the alive table: what is hidden on a frame ----
# A pyramid (the center c and its ligands x, y, z, w) with a completion atom q five Å beyond x, bonded to x by a solid
# and a dashed bond. The alive table gives the atom and both bonds the runs [2, 6) and [3, 6), and the polyhedron
# [2, 6): all dead on frame 1, all alive on frame 4. The bond c-x is always alive.
ALIVE_TOPOLOGY = {
    "id": "t",
    "point_ids": ["c", "x", "y", "z", "w"],
    "faces": [[0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 1], [1, 2, 3], [1, 3, 4]],
}
ALIVE_TABLE = {
    "atoms": [None, None, [{"start": 2, "end": 6}]],
    "bonds": [None, [{"start": 3, "end": 6}], [{"start": 3, "end": 6}]],
    "polyhedra": [[{"start": 2, "end": 6}]],
}


def _alive_scene() -> dict:
    positions = {"c": [0, 0, 0], "x": [1, 0, 0], "y": [0, 1, 0], "z": [-1, 0, 0], "w": [0, 0, 1], "q": [6, 0, 0]}
    points = [
        {"id": pid, "element": "C", "label": "C", "position": pos, "fractional": None, "ref": None}
        for pid, pos in positions.items()
    ]
    material = "m"
    atoms = [
        {"id": f"a{pid}", "element": "C", "label": "C", "point_id": pid, "radius": 0.4, "material_id": material}
        for pid in ("c", "x", "q")
    ]
    bond = {"radius": 0.1, "material_id": material, "a_element": "C", "b_element": "C", "a_label": "C", "b_label": "C"}
    bonds = [
        {"id": "bcx", "a_point_id": "c", "b_point_id": "x", "style": "solid", **bond},
        {"id": "bxq", "a_point_id": "x", "b_point_id": "q", "style": "solid", **bond},
        {"id": "bxq-dashed", "a_point_id": "x", "b_point_id": "q", "style": "dashed", **bond},
    ]
    polyhedron = {
        "id": "p0",
        "name": "p0",
        "center_point_id": "c",
        "ligand_point_ids": ["x", "y", "z", "w"],
        "topology_id": "t",
        "topology_mode": "fixed",
        "material_id": material,
        "per_frame_topology": None,
    }
    return {
        "source_comment": "alive",
        "materials": {
            material: {"type": "toon", "base_color": [0.5, 0.5, 0.5, 1], "roughness": 0.5, "metallic": 0, "alpha": 1}
        },
        "points": points,
        "topologies": [ALIVE_TOPOLOGY],
        "primitives": {"atoms": atoms, "bonds": bonds, "polyhedra": [polyhedron], "displacements": []},
        "cell": None,
        "schema_version": 1,
    }


ALIVE_FRAME = """
const alive = extra[0];
const gated = new MotionFrame(scene, alive);
const plain = new MotionFrame(scene);
const nulls = new MotionFrame(scene, {
  atoms: scene.primitives.atoms.map(() => null),
  bonds: scene.primitives.bonds.map(() => null),
  polyhedra: scene.primitives.polyhedra.map(() => null),
});
const positions = Float32Array.from(scene.points.flatMap((p) => p.position));
function sameBuffers(a, b) {
  const sameMatrices = a.groups.every((g, i) => g.matrices.every((x, k) => x === b.groups[i].matrices[k]));
  const samePolys = a.polyhedra.every((p, i) =>
    ["positions", "normals", "edges"].every((key) => p[key].every((x, k) => x === b.polyhedra[i][key][k])));
  return sameMatrices && samePolys;
}
nulls.update(positions, 1);
plain.update(positions);
const nullTableSame = sameBuffers(nulls, plain);

gated.update(positions, 1);
const owners = {};
let alwaysAliveMismatch = 0;
for (const p of gated.instances) {
  const key = p.ref ? `atom:${p.ref.id}` : p.bond ? `bond:${p.bond.id}` : "arrow";
  const m = gated.groups[p.group].matrices;
  const was = plain.groups[p.group].matrices;
  const at = p.slot * 16;
  const zero = [...m.slice(at, at + 16)].every((x) => x === 0);
  owners[key] ??= { total: 0, zero: 0 };
  owners[key].total += 1;
  if (zero) owners[key].zero += 1;
  if (key === "atom:ac" || key === "atom:ax" || key === "bond:bcx") {
    for (let k = 0; k < 16; k++) if (m[at + k] !== was[at + k]) alwaysAliveMismatch += 1;
  }
}
const deadPoly = gated.polyhedra[0];
const target = scene.points[deadPoly.corners[0]].position;
let vertexOff = 0;
let normalNonZero = 0;
let edgeOff = 0;
for (let v = 0; v < deadPoly.corners.length; v++) {
  for (let k = 0; k < 3; k++) {
    if (deadPoly.positions[v * 3 + k] !== target[k]) vertexOff += 1;
    if (deadPoly.normals[v * 3 + k] !== 0) normalNonZero += 1;
  }
}
for (let e = 0; e < deadPoly.edgeCorners.length; e++) {
  for (let k = 0; k < 3; k++) if (deadPoly.edges[e * 3 + k] !== target[k]) edgeOff += 1;
}

gated.update(positions, 4);
const aliveSame = sameBuffers(gated, plain);
var result = { nullTableSame, owners, alwaysAliveMismatch, vertexCount: deadPoly.corners.length,
  vertexOff, normalNonZero, edgeCount: deadPoly.edgeCorners.length, edgeOff, aliveSame };
"""


def test_a_dead_frame_hides_its_atom_bonds_and_polyhedron(tmp_path: Path) -> None:
    result = _run(tmp_path, ALIVE_FRAME, _alive_scene(), ALIVE_TABLE)
    owners = result["owners"]
    # The completion atom and both bonds to it: every instance of them is a zero matrix (the dashed bond has several).
    assert owners["atom:aq"]["total"] == 1 and owners["atom:aq"]["zero"] == 1, result
    assert owners["bond:bxq"]["zero"] == owners["bond:bxq"]["total"] == 1, result
    dashes = owners["bond:bxq-dashed"]
    assert dashes["total"] > 1 and dashes["zero"] == dashes["total"], result
    # What is always alive is not hidden on a dead frame: the atom c, and the bond c-x.
    assert owners["atom:ac"]["zero"] == 0 and owners["bond:bcx"]["zero"] == 0, result
    assert result["alwaysAliveMismatch"] == 0, result
    # The polyhedron's vertices and edge ends are all one point (its first corner), with zero normals.
    assert result["vertexCount"] > 0 and result["edgeCount"] > 0, result
    assert result["vertexOff"] == 0 and result["edgeOff"] == 0 and result["normalNonZero"] == 0, result


def test_an_alive_frame_and_a_null_table_equal_the_static_buffers(tmp_path: Path) -> None:
    result = _run(tmp_path, ALIVE_FRAME, _alive_scene(), ALIVE_TABLE)
    assert result["aliveSame"], result  # frame 4: every primitive is alive, so the buffers are the static ones
    assert result["nullTableSame"], result  # a table of null runs is the same as no table


def test_update_with_an_alive_table_allocates_nothing_per_call(tmp_path: Path) -> None:
    result = _run(
        tmp_path,
        """
const alive = extra[0];
const frame = new MotionFrame(scene, alive);
const positions = Float32Array.from(scene.points.flatMap((p) => p.position));
const buffers = frame.groups.map((g) => g.matrices);
const polyBuffers = frame.polyhedra.map((p) => p.positions);
gc();
const before = process.memoryUsage().heapUsed;
for (let call = 0; call < 1000; call++) {
  positions[call % positions.length] += 1e-4;
  frame.update(positions, call % 7);
}
gc();
const after = process.memoryUsage().heapUsed;
var result = {
  sameBuffers: frame.groups.every((g, i) => g.matrices === buffers[i]) &&
    frame.polyhedra.every((p, i) => p.positions === polyBuffers[i]),
  heapGrowth: after - before,
};
""",
        _alive_scene(),
        ALIVE_TABLE,
        expose_gc=True,
    )
    assert result["sameBuffers"], result
    assert result["heapGrowth"] < 1_000_000, result


def test_a_bond_stretched_past_its_break_length_is_hidden(tmp_path: Path) -> None:
    # The frame-0 topology before the bake: bond c-x is 1 long and x-q 5 long, each with a break length of 2. The long
    # one (and its dashed twin) is hidden; moving q to 1.5 from x shows it again. Atoms have no limit.
    result = _run(
        tmp_path,
        """
const frame = new MotionFrame(scene, null, Float64Array.from([2, 2, 2]));
const positions = Float32Array.from(scene.points.flatMap((p) => p.position));
function hidden() {
  const out = {};
  for (const p of frame.instances) {
    const key = p.ref ? `atom:${p.ref.id}` : `bond:${p.bond.id}`;
    const at = p.slot * 16;
    const zero = [...frame.groups[p.group].matrices.slice(at, at + 16)].every((x) => x === 0);
    out[key] = (out[key] ?? true) && zero;
  }
  return out;
}
frame.update(positions, 0);
const stretched = hidden();
const q = scene.points.findIndex((p) => p.id === "q");
positions[q * 3] = 2.5;
frame.update(positions, 0);
var result = { stretched, near: hidden() };
""",
        _alive_scene(),
    )
    stretched, near = result["stretched"], result["near"]
    assert stretched["bond:bxq"] and stretched["bond:bxq-dashed"], result
    assert not stretched["bond:bcx"] and not stretched["atom:aq"], result
    assert not near["bond:bxq"] and not near["bond:bxq-dashed"], result
