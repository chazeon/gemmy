"""The polyhedron topology cache (web/src/compile/hull-cache.ts, docs/plans/motion.md §5.3) in node: facesStillValid on
hand-worked clouds, and HullCache over scripted frames (traceHullCache in web/test/compile-entry.ts). Faces the cache
reuses must be a valid hull of the moved points; faces a moved vertex has pushed outside are invalidated and built
again; a flat cloud is never reused; sweep forgets a polyhedron that was not asked for."""

from __future__ import annotations

import random
from typing import Any

import pytest

from ts_bundle import available, run

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")

# Octahedron corners on the axes (+x, +y, -x, -y, +z, -z): eight triangular faces, one per sign triple of the axes.
OCTAHEDRON = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [-1.0, 0.0, 0.0], [0.0, -1.0, 0.0], [0.0, 0.0, 1.0], [0.0, 0.0, -1.0]]
OCTAHEDRON_FACES = 8
# A square in the plane z = 0: flat, so its faces are never reused.
SQUARE = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [-1.0, 0.0, 0.0], [0.0, -1.0, 0.0]]
# The octahedron with corner -y moved to (1, 1, 0.5). That corner is at x + y + z = 2.5 on the outer side of the face
# +x+y+z, whose plane is x + y + z = 1, so that face no longer holds and the cached faces are invalid.
TWISTED = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [-1.0, 0.0, 0.0], [1.0, 1.0, 0.5], [0.0, 0.0, 1.0], [0.0, 0.0, -1.0]]
# Cube corners: 0 to 3 are the top square (z = 1) in order, 4 to 7 the bottom square below them.
CUBE = [
    [1.0, 1.0, 1.0],
    [-1.0, 1.0, 1.0],
    [-1.0, -1.0, 1.0],
    [1.0, -1.0, 1.0],
    [1.0, 1.0, -1.0],
    [-1.0, 1.0, -1.0],
    [-1.0, -1.0, -1.0],
    [1.0, -1.0, -1.0],
]
# The cube with top corner 0 dipped to z = 0.8. Its top quad is now folded: the diagonal 0-2 (faces [0,1,2], [0,2,3])
# has corner 3 outside its face [0,1,2], so it is reflex; the diagonal 1-3 (faces [1,2,3], [1,3,0]) is the valid one.
CUBE_DIPPED = [[1.0, 1.0, 0.8]] + CUBE[1:]
JITTER = 1e-3  # far below the octahedron's size and below the distance that moves a vertex past a face


def _ok(result: dict[str, Any]) -> Any:
    assert "ok" in result, result
    return result["ok"]


def _jittered(points: list[list[float]], rng: random.Random, amount: float) -> list[list[float]]:
    return [[coordinate + rng.uniform(-amount, amount) for coordinate in point] for point in points]


def _canonical(faces: list[list[int]]) -> list[list[int]]:
    """The triangles in a fixed order. A triangle is rotated to start at its lowest index, which keeps its winding (a
    rotation is the same triangle, the same way round); the order of the list does not matter."""
    rotated = []
    for face in faces:
        start = face.index(min(face))
        rotated.append(face[start:] + face[:start])
    return sorted(rotated)


def _trace(frames: list[list[dict[str, Any]]]) -> list[dict[str, Any]]:
    return _ok(run([{"fn": "traceHullCache", "args": [frames]}])[0])


def _hull(points: list[list[float]]) -> list[list[int]]:
    return _ok(run([{"fn": "convexHullFaces", "args": [points]}])[0])


def _valid(points: list[list[float]], faces: list[list[int]]) -> bool:
    return _ok(run([{"fn": "facesStillValid", "args": [points, faces]}])[0])


def _cube_with_diagonal(corners: list[list[int]]) -> list[list[int]]:
    """The cube's hull faces with the top quad split along the given diagonal. The side faces come from the hull; the
    two top triangles are replaced. Both top triangles wind outwards (+z), as convexHullFaces does."""
    top = {0, 1, 2, 3}
    sides = [face for face in _hull(CUBE) if not set(face) <= top]
    assert len(sides) == 10, "a cube has twelve triangles: two per face, and two of them top"
    return sides + corners


DIAGONAL_02 = [[0, 1, 2], [0, 2, 3]]
DIAGONAL_13 = [[1, 2, 3], [1, 3, 0]]


def test_jittered_octahedron_reuses_its_faces() -> None:
    rng = random.Random(7)
    clouds = [OCTAHEDRON] + [_jittered(OCTAHEDRON, rng, JITTER) for _ in range(4)]
    trace = _trace([[{"key": 0, "points": cloud}] for cloud in clouds])
    assert (trace[0]["built"], trace[0]["reused"]) == (1, 0)
    for frame in trace[1:]:
        assert (frame["reused"], frame["built"], frame["invalidated"]) == (1, 0, 0), frame
    # The octahedron's points are not coplanar within any face's tolerance, so the reused faces equal convexHullFaces'
    # faces for the same points, triangle for triangle.
    for cloud, frame in zip(clouds, trace, strict=True):
        faces = frame["faces"][0]
        assert len(faces) == OCTAHEDRON_FACES
        assert _canonical(faces) == _canonical(_hull(cloud))


def test_twisted_octahedron_is_invalidated_and_built_again() -> None:
    faces = _trace([[{"key": 0, "points": OCTAHEDRON}]])[0]["faces"][0]
    assert _valid(TWISTED, faces) is False
    trace = _trace([[{"key": 0, "points": OCTAHEDRON}], [{"key": 0, "points": TWISTED}]])
    assert (trace[1]["reused"], trace[1]["built"], trace[1]["invalidated"]) == (0, 0, 1)
    assert _valid(TWISTED, trace[1]["faces"][0]) is True


def test_a_new_key_is_built() -> None:
    # A ligand joining or leaving gives a new id, so the same points under a new id are built again.
    trace = _trace([[{"key": 0, "points": OCTAHEDRON}], [{"key": 1, "points": OCTAHEDRON}]])
    assert (trace[1]["reused"], trace[1]["built"], trace[1]["invalidated"]) == (0, 1, 0)


def test_a_points_length_mismatch_is_invalidated() -> None:
    # The cached faces index up to 5; a cloud of five points cannot be indexed by them, so it is built again.
    five = OCTAHEDRON[:5]
    trace = _trace([[{"key": 0, "points": OCTAHEDRON}], [{"key": 0, "points": five}]])
    assert (trace[1]["reused"], trace[1]["built"], trace[1]["invalidated"]) == (0, 0, 1)
    assert _valid(five, trace[1]["faces"][0]) is True


def test_a_flat_square_is_never_reused() -> None:
    trace = _trace([[{"key": 0, "points": SQUARE}], [{"key": 0, "points": SQUARE}]])
    assert (trace[0]["built"], trace[0]["invalidated"], trace[0]["reused"]) == (1, 0, 0)
    assert (trace[1]["built"], trace[1]["invalidated"], trace[1]["reused"]) == (0, 1, 0)
    faces = trace[0]["faces"][0]
    assert faces, "a square has a polygon's triangles"
    assert _valid(SQUARE, faces) is False


def test_sweep_forgets_polyhedra_not_asked_for() -> None:
    # Without the empty frame the second frame reuses the faces; the sweep in between forgets them, so they are built.
    kept = _trace([[{"key": 0, "points": OCTAHEDRON}], [{"key": 0, "points": OCTAHEDRON}]])
    assert (kept[1]["reused"], kept[1]["built"]) == (1, 0)
    forgotten = _trace([[{"key": 0, "points": OCTAHEDRON}], [], [{"key": 0, "points": OCTAHEDRON}]])
    assert (forgotten[1]["reused"], forgotten[1]["built"], forgotten[1]["invalidated"]) == (0, 0, 0)
    assert (forgotten[2]["reused"], forgotten[2]["built"], forgotten[2]["invalidated"]) == (0, 1, 0)


def test_a_cube_keeps_the_diagonal_that_still_holds() -> None:
    # The cube's top quad split along 1-3 is valid for the dipped cube; split along 0-2 it is not (corner 3 lies outside
    # face 0,1,2). So the reused faces are the 1-3 split, and the 0-2 split must be built again.
    along_02 = _cube_with_diagonal(DIAGONAL_02)
    along_13 = _cube_with_diagonal(DIAGONAL_13)
    assert _valid(CUBE_DIPPED, along_13) is True
    assert _valid(CUBE_DIPPED, along_02) is False
    # A fresh hull of the dipped cube takes the 1-3 split on its top quad (its side faces may differ from the unmoved
    # cube's, so only the top is compared).
    fresh = {frozenset(face) for face in _hull(CUBE_DIPPED)}
    assert {frozenset({1, 2, 3}), frozenset({0, 1, 3})} <= fresh
    assert frozenset({0, 1, 2}) not in fresh


def test_facesStillValid_on_hand_worked_clouds() -> None:
    faces = _hull(OCTAHEDRON)
    assert _valid(OCTAHEDRON, faces) is True
    assert _valid(_jittered(OCTAHEDRON, random.Random(3), JITTER), faces) is True
    assert _valid(TWISTED, faces) is False
    # Faces of a flat cloud, and too few points, are never kept.
    assert _valid(SQUARE, _hull(SQUARE)) is False
    assert _valid(OCTAHEDRON[:3], faces) is False
    assert _valid(OCTAHEDRON, []) is False


# Four points in the plane z = 0: the triangle (0, 0), (2, 0), (0, 2) with (0.5, 0.5) inside it, a flat hull. Its last
# point moves to z = -1, and the cloud is a tetrahedron: a solid with four faces.
FLAT_CLOUD = [[0.0, 0.0, 0.0], [2.0, 0.0, 0.0], [0.0, 2.0, 0.0], [0.5, 0.5, 0.0]]
SOLID_CLOUD = [[0.0, 0.0, 0.0], [2.0, 0.0, 0.0], [0.0, 2.0, 0.0], [0.5, 0.5, -1.0]]


def test_a_planar_polygon_is_not_reused_once_the_cloud_is_solid() -> None:
    # The cached planar triangle holds for the moved point (on the inner side of its plane): it must not be reused.
    trace = _trace([[{"key": 0, "points": FLAT_CLOUD}], [{"key": 0, "points": SOLID_CLOUD}]])
    assert (trace[1]["reused"], trace[1]["built"], trace[1]["invalidated"]) == (0, 0, 1)
    assert len(trace[1]["faces"][0]) == 4
    assert _canonical(trace[1]["faces"][0]) == _canonical(_hull(SOLID_CLOUD))
