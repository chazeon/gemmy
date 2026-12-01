"""The drawn positions (web/src/scene/drawn.ts, docs/plans/motion.md §10.7d). With a trajectory on show, the readout
(the card's lengths, means and coordinates, fractional ones included) reads the displayed positions. With none, it reads
the scene's own, as before. The readout scene is the benzene ring of test_view_readout.py, with a cell and one
fractional position added. A traced export reads the same drawn scene: its atoms and polyhedron faces sit where the
frame puts them.
The module runs in node, bundled by tests/viewer_bundle.py."""

from __future__ import annotations

from typing import Any

import pytest

from test_view_readout import _scene
from viewer_bundle import available, node_json

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")
CELL = 10.0  # angstroms: a cubic cell, so a displacement of 0.5 along x is 0.05 in fractional x
# The atom at p0 is displaced by 0.5 along x and the O (p8) by 0.5 along y, on the frame the displayed positions hold.
# The atom at p0 rests at (1.4, 0, 0) in the 10 Å cell: its fraction is its position over the cell, as compiled.
SCENE_FRACTIONAL = [0.14, 0.0, 0.0]


def _case() -> dict[str, Any]:
    scene = _scene()
    scene["points"][0]["fractional"] = SCENE_FRACTIONAL
    scene["cell"] = {"origin": [0.0, 0.0, 0.0], "vectors": [[CELL, 0.0, 0.0], [0.0, CELL, 0.0], [0.0, 0.0, CELL]]}
    return scene


# The loaded scene is the case. The card reads the bond at rest, then at the displayed positions of a frame, then at
# rest again. The displayed positions are passed in, as the picking module passes them.
SCRIPT = """
const c = args[0];
const data = {
  points: c.points,
  primitives: { atoms: c.atoms, bonds: c.bonds, polyhedra: c.polyhedra },
  cell: c.cell,
};
loaded.value = {
  ...loaded.value,
  data,
  points: new Map(c.points.map((point) => [point.id, point])),
  polyhedra: c.polyhedra,
};
const p0 = c.points[0];
describe({ kind: "bond", bond: c.bonds[0] }, null);
const restLength = readout.value.length;
const positions = new Float32Array(c.points.length * 3);
c.points.forEach((point, i) => positions.set(point.position, 3 * i));
positions[0] += 0.5;
positions[3 * 8 + 1] += 0.5;
const cell = new Float64Array([10, 0, 0, 0, 10, 0, 0, 0, 10]);
const frame = { positions, cell };
describe({ kind: "bond", bond: c.bonds[0] }, frame);
const movedLength = readout.value.length;
describe({ kind: "atom", atom: c.atoms[0] }, frame);
const atom = readout.value;
describe({ kind: "polyhedron", poly: c.polyhedra[1] }, frame);
const heBonds = readout.value.bonds;
describe({ kind: "polyhedron", poly: c.polyhedra[1] }, null);
const backBonds = readout.value.bonds;
const result = {
  restLength,
  movedLength,
  atomCartesian: atom.cartesian,
  atomFractional: atom.fractional,
  heBonds,
  backBonds,
  sameWithoutMotion: drawnPoint(data, null, p0) === p0,
  drawnFractional: drawnPoint(data, frame, p0).fractional,
  drawnPosition: drawnPosition(data, frame, 0),
  sceneUntouched: data.points[0].position,
};
"""


@pytest.fixture(scope="module")
def drawn() -> dict[str, Any]:
    return node_json(SCRIPT, _case())


def test_the_card_reads_the_displayed_bond_length(drawn: dict[str, Any]) -> None:
    assert drawn["restLength"] == "1.000"
    # p0 at (1.9, 0, 0) and O at (2.4, 0.5, 0): their distance is the root of 0.5 squared twice.
    assert drawn["movedLength"] == "0.707"


def test_the_card_reads_the_displayed_coordinates_and_fractional_position(drawn: dict[str, Any]) -> None:
    assert drawn["atomCartesian"] == "1.900, 0.000, 0.000"
    x, y, z = SCENE_FRACTIONAL
    assert drawn["atomFractional"] == f"{x + 0.05:.4f}, {y:.4f}, {z:.4f}"


def test_a_polyhedron_mean_follows_the_displayed_members(drawn: dict[str, Any]) -> None:
    # He6 is centered at the origin: one member is moved out to 1.9, the others stay at 1.4.
    assert drawn["heBonds"] == "5 × 1.400, 1.900"


def test_without_a_trajectory_the_card_reads_the_scene(drawn: dict[str, Any]) -> None:
    assert drawn["backBonds"] == "6 × 1.400"
    assert drawn["sameWithoutMotion"] is True


def test_the_drawn_position_is_the_one_accessor_and_the_scene_is_not_changed(drawn: dict[str, Any]) -> None:
    assert drawn["drawnPosition"] == pytest.approx([1.9, 0.0, 0.0], abs=1e-6)
    # The scene itself is not changed: its point still rests at 1.4.
    assert drawn["sceneUntouched"] == pytest.approx([1.4, 0.0, 0.0], abs=1e-6)
    x, y, z = SCENE_FRACTIONAL
    assert drawn["drawnFractional"] == pytest.approx([x + 0.05, y, z], abs=1e-6)


# The card's fractional coordinates are in the trajectory frame's own cell, at the shown time, not in the display box
# (the scene's cell). Two scenarios: a constant fraction in a cell that grows from 10 to 20 Å, and a 10 Å cell cropped
# to a 5 Å display box. The frame's cell is passed as the trajectory gives it: its lattice at the shown time, row-major.
FRACTION_SCRIPT = """
const c = args[0];
const data = {
  points: [c.point],
  primitives: { atoms: [], bonds: [], polyhedra: [], displacements: [] },
  cell: c.displayBox,
};
const point = { ...c.point, fractional: c.fractional, position: c.rest };
function fractionAt(frameCell, moved) {
  const positions = new Float32Array(c.positions_count * 3);
  positions.set(moved, 0);
  return drawnPoint(data, { positions, cell: new Float64Array(frameCell) }, point).fractional;
}
const result = {
  growing: fractionAt(c.growing.cell, c.growing.moved),
  cropped: fractionAt(c.cropped.cell, c.cropped.moved),
};
"""


def test_the_card_fractions_follow_the_frame_cell_not_the_display_box() -> None:
    # A constant fraction of 0.25 in a cell that grows from 10 to 20 Å stays 0.25: the frame's cell, not the first one.
    growing_cell = [20.0, 0, 0, 0, 20.0, 0, 0, 0, 20.0]
    # A 10 Å cell cropped to a 5 Å display box: the atom moves from 2.5 to 3.5 Å, which is 0.35 of the frame's cell.
    cropped_cell = [10.0, 0, 0, 0, 10.0, 0, 0, 0, 10.0]
    case = {
        "point": {"id": "p", "label": "X", "position": [2.5, 0.0, 0.0], "fractional": None},
        "fractional": [0.25, 0.0, 0.0],
        "rest": [2.5, 0.0, 0.0],
        "displayBox": {"origin": [0.0, 0.0, 0.0], "vectors": [[5.0, 0, 0], [0, 5.0, 0], [0, 0, 5.0]]},
        "positions_count": 1,
        "growing": {"cell": growing_cell, "moved": [5.0, 0.0, 0.0]},
        "cropped": {"cell": cropped_cell, "moved": [3.5, 0.0, 0.0]},
    }
    result = node_json(FRACTION_SCRIPT, case)
    assert result["growing"] == pytest.approx([0.25, 0.0, 0.0], abs=1e-6)
    assert result["cropped"] == pytest.approx([0.35, 0.0, 0.0], abs=1e-6)


# The card's fractions are in the unit cell, as the static view's are. A 10 Å trajectory cell holds the scene: an
# atom at 5 Å in it is at 0.5, as the static view reads it. The frame's cell is the trajectory's lattice (cellAt
# gives it).
CELL_SCRIPT = """
const c = args[0];
const data = {
  points: [c.point],
  primitives: { atoms: [], bonds: [], polyhedra: [], displacements: [] },
  cell: c.cellBox,
};
const point = { ...c.point, fractional: c.fractional, position: c.rest };
const frameCell = new Float64Array(9);
cellAt(c.frames, 0, frameCell);
const positions = new Float32Array(3);
positions.set(c.moved, 0);
const result = {
  fractional: drawnPoint(data, { positions, cell: frameCell }, point).fractional,
  cell: Array.from(frameCell),
};
"""


def test_the_card_fractions_are_in_the_unit_cell_as_the_static_view_reads_them() -> None:
    trajectory_lattice = [[10.0, 0.0, 0.0], [0.0, 10.0, 0.0], [0.0, 0.0, 10.0]]
    case = {
        "point": {"id": "p", "label": "X", "position": [5.0, 0.0, 0.0], "fractional": None},
        "fractional": [0.5, 0.0, 0.0],
        "rest": [5.0, 0.0, 0.0],
        "moved": [5.0, 0.0, 0.0],
        "cellBox": {"origin": [0.0, 0.0, 0.0], "vectors": [[10.0, 0, 0], [0, 10.0, 0], [0, 0, 10.0]]},
        "frames": [{"lattice": trajectory_lattice}, {"lattice": trajectory_lattice}],
    }
    result = node_json(CELL_SCRIPT, case)
    assert result["cell"] == pytest.approx([10.0, 0, 0, 0, 10.0, 0, 0, 0, 10.0], abs=1e-9)
    assert result["fractional"] == pytest.approx([0.5, 0.0, 0.0], abs=1e-6)


# A tetrahedron of four corner atoms round a center atom, with its polyhedron: the geometry the traced SVG takes from
# the scene (trace/objects.ts reads instanceGroups and polyhedronGroups of the scene it is given, see traced.ts).
TETRA = [[1.0, 1.0, 1.0], [1.0, -1.0, -1.0], [-1.0, 1.0, -1.0], [-1.0, -1.0, 1.0]]
TRACE_SCRIPT = """
const c = args[0];
const scene = {
  source_comment: "",
  materials: c.materials,
  points: c.points,
  topologies: c.topologies,
  primitives: { atoms: c.atoms, bonds: [], polyhedra: c.polyhedra, displacements: [] },
  cell: null,
  schema_version: 1,
};
const positions = new Float32Array(c.points.length * 3);
c.points.forEach((point, i) => positions.set(point.position, 3 * i));
positions[0] += 0.5;
const cell = new Float64Array([10, 0, 0, 0, 10, 0, 0, 0, 10]);
function atomAt(data, id, drawn) {
  const group = instanceGroups(data, drawn).find((g) => g.shape === "sphere");
  const slot = group.refs.findIndex((ref) => ref !== null && ref.id === id);
  const at = slot * MATRIX_SIZE;
  return [group.matrices[at + 12], group.matrices[at + 13], group.matrices[at + 14]];
}
function hasVertex(data, vertex, drawn) {
  const flat = polyhedronGroups(data, drawn)[0].positions;
  for (let i = 0; i < flat.length; i += 3) {
    if (flat[i] === vertex[0] && flat[i + 1] === vertex[1] && flat[i + 2] === vertex[2]) return true;
  }
  return false;
}
const corner = [1.5, 1.0, 1.0];
const result = {
  restAtom: atomAt(scene, "atom_0", null),
  movedAtom: atomAt(scene, "atom_0", positions),
  restHasVertex: hasVertex(scene, corner, null),
  movedHasVertex: hasVertex(scene, corner, positions),
  sceneUntouched: scene.points[0].position,
};
"""


def test_a_trace_built_from_the_displayed_scene_has_its_atoms_and_faces_where_the_frame_puts_them() -> None:
    points = [
        {"id": f"p{k}", "element": "Si", "label": "Si", "position": corner, "fractional": None, "ref": str(k)}
        for k, corner in enumerate(TETRA)
    ]
    points.append(
        {"id": "p4", "element": "He", "label": "He", "position": [0.0, 0.0, 0.0], "fractional": None, "ref": "4"}
    )
    atoms = [
        {
            "id": f"atom_{k}",
            "element": p["element"],
            "label": p["label"],
            "point_id": p["id"],
            "radius": 0.3,
            "material_id": "m",
        }
        for k, p in enumerate(points)
    ]
    polyhedra = [
        {
            "id": "poly_0",
            "name": "Si4",
            "center_point_id": "p4",
            "ligand_point_ids": ["p0", "p1", "p2", "p3"],
            "topology_id": "topo_0",
            "topology_mode": "topology_locked",
            "material_id": "m",
            "per_frame_topology": None,
        }
    ]
    topologies = [
        {
            "id": "topo_0",
            "point_ids": ["p0", "p1", "p2", "p3"],
            "faces": [[0, 1, 2], [0, 1, 3], [0, 2, 3], [1, 2, 3]],
        }
    ]
    material = {"type": "toon", "base_color": [1.0, 0.0, 0.0, 1.0], "roughness": 0.5, "metallic": 0.0, "alpha": 1.0}
    case = {
        "materials": {"m": material},
        "points": points,
        "atoms": atoms,
        "polyhedra": polyhedra,
        "topologies": topologies,
    }
    traced = node_json(TRACE_SCRIPT, case)
    assert traced["restAtom"] == pytest.approx([1.0, 1.0, 1.0])
    # The atom moved with its point, and so did a face corner of the polyhedron the trace reads.
    assert traced["movedAtom"] == pytest.approx([1.5, 1.0, 1.0])
    assert traced["restHasVertex"] is False
    assert traced["movedHasVertex"] is True
    assert traced["sceneUntouched"] == pytest.approx([1.0, 1.0, 1.0])
