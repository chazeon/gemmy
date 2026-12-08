"""Fan the convex hull's nearly coplanar faces from their lowest atom index."""

from collections import defaultdict
from math import cos, radians

import numpy as np

from ..model.wire import Vec3

# Same angle as the outline in web/src/view/draw-data/hard-edges.ts.
HARD_EDGE_ANGLE_DEG = 1
HARD_EDGE_COS = cos(radians(HARD_EDGE_ANGLE_DEG))

Triangle = tuple[int, int, int]


def canonical_faces(points: list[Vec3], faces: list[Triangle], atoms: list[int] | None = None) -> list[Triangle]:
    if len(faces) < 2:
        return faces
    corners = np.asarray(points)[faces]
    normals = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])
    normals /= np.linalg.norm(normals, axis=1)[:, None]
    owners = {(a, b): index for index, face in enumerate(faces) for a, b in _sides(face)}
    patches = [set() for _ in faces]
    for (a, b), first in owners.items():
        second = owners.get((b, a))
        if second is not None and second > first and np.dot(normals[first], normals[second]) > HARD_EDGE_COS:
            patches[first].add(second)
            patches[second].add(first)
    groups = _connected_faces(patches)
    out: list[Triangle] = []
    for group in groups:
        if len(group) == 1:
            out.append(faces[next(iter(group))])
            continue
        sides = [(a, b) for face in group for a, b in _sides(faces[face]) if owners.get((b, a)) not in group]
        fan = _fan(sides, atoms)
        out.extend(fan if fan is not None else (faces[index] for index in group))
    return out


def _sides(face: Triangle) -> tuple[tuple[int, int], tuple[int, int], tuple[int, int]]:
    a, b, c = face
    return (a, b), (b, c), (c, a)


def _connected_faces(patches: list[set[int]]) -> list[set[int]]:
    groups: defaultdict[int, set[int]] = defaultdict(set)
    seen: set[int] = set()
    for first in range(len(patches)):
        if first in seen:
            continue
        stack = [first]
        seen.add(first)
        while stack:
            face = stack.pop()
            groups[first].add(face)
            for neighbor in patches[face] - seen:
                seen.add(neighbor)
                stack.append(neighbor)
    return list(groups.values())


def _fan(sides: list[tuple[int, int]], atoms: list[int] | None) -> list[Triangle] | None:
    # On a sufficiently finely faceted solid a soft-edge component can wrap around the hull.
    # A patch needs a single boundary to define a polygon.
    next_corner = dict(sides)
    if not sides or len(next_corner) != len(sides):
        return None
    first = min(next_corner, key=lambda corner: (atoms[corner] if atoms is not None else corner, corner))
    corners = [first]
    corner = next_corner[first]
    while corner != first:
        corners.append(corner)
        corner = next_corner[corner]
    if len(corners) != len(sides):
        return None
    return [(first, corners[i], corners[i + 1]) for i in range(1, len(corners) - 1)]
