"""The synthetic trajectory texts that the three trajectory test files share: test_ts_trajectory.py (the reader),
test_ts_worker_loop.py (the stream and the worker's loop) and test_ts_frame_heads.py (the heads). The builders that
write them are here too, and test_ts_motion_points.py builds its extended XYZ frames with extxyz_fractional.

The texts are built inline, so each expected value can be worked out from the text beside it. The reader runs in node
(tests/ts_bundle.py), so read_ok and read_error run the TypeScript reader.
"""

from __future__ import annotations

from typing import Any

from ts_bundle import run

AXES = 3
LATTICE_4A = '"4 0 0 0 4 0 0 0 4"'
LATTICE_5A = '"5 0 0 0 5 0 0 0 5"'
DUMP_BOX = "0.0 4.0\n0.0 4.0\n0.0 4.0"
EXTXYZ_OPTIONS = {"fileName": "traj.xyz"}
DUMP_OPTIONS = {"fileName": "traj.dump", "configTypes": {"1": "Fe1", "2": "O1"}}


def cartesian_of(fractional: list[float], lattice: list[list[float]]) -> list[float]:
    return [sum(fractional[row] * lattice[row][axis] for row in range(AXES)) for axis in range(AXES)]


def extxyz_fractional(lattice: list[list[float]], pbc: list[bool], atoms: list[tuple[str, list[float]]]) -> str:
    """One extended XYZ frame whose atoms are given in fractional coordinates; the file holds them as Cartesian (Å)."""
    cell = " ".join(f"{x:.12f}" for row in lattice for x in row)
    flags = " ".join("T" if periodic else "F" for periodic in pbc)
    rows = []
    for element, fractional in atoms:
        x, y, z = cartesian_of(fractional, lattice)
        rows.append(f"{element} {x:.12f} {y:.12f} {z:.12f}")
    header = f'Lattice="{cell}" Properties=species:S:1:pos:R:3 pbc="{flags}"'
    return "\n".join([str(len(atoms)), header, *rows]) + "\n"


def extxyz_cartesian(lattice: str, pbc: str, rows: list[tuple[str, float, float, float]]) -> str:
    """One extended XYZ frame; the positions are Cartesian (Å)."""
    body = "\n".join(f"{element} {x} {y} {z}" for element, x, y, z in rows)
    return f'{len(rows)}\nLattice={lattice} Properties=species:S:1:pos:R:3 pbc="{pbc}"\n{body}\n'


def dump_frame(timestep: int, rows: list[tuple[int, int, float, float, float]]) -> str:
    """One LAMMPS dump frame with scaled columns; each row is (id, type, xs, ys, zs)."""
    atoms = "\n".join(f"{i} {t} {x} {y} {z}" for i, t, x, y, z in rows)
    return (
        f"ITEM: TIMESTEP\n{timestep}\nITEM: NUMBER OF ATOMS\n{len(rows)}\n"
        f"ITEM: BOX BOUNDS pp pp pp\n{DUMP_BOX}\nITEM: ATOMS id type xs ys zs\n{atoms}\n"
    )


def _outcome(text: str, options: dict[str, Any]) -> dict[str, Any]:
    (result,) = run([{"fn": "readTrajectoryPlain", "args": [text, options]}])
    return result


def read_ok(text: str, options: dict[str, Any]) -> dict[str, Any]:
    result = _outcome(text, options)
    assert "ok" in result, result
    return result["ok"]


def read_error(text: str, options: dict[str, Any]) -> str:
    result = _outcome(text, options)
    assert "error" in result, result
    return result["error"]


# An Fe atom crosses the x = 1 face. Its raw fractional x is 0.95, 0.05, 0.10 (the file wraps it). Unwrapped: frame 2 is
# 0.95 + minimum_image(0.05 - 0.95) = 0.95 + 0.10 = 1.05, and frame 3 is 1.05 + minimum_image(0.10 - 0.05) = 1.10.
# The O atom stays at 0.5 in every axis. An extended XYZ frame has no timestep (R18), so each is null.
EXTXYZ_CROSSING = "".join(
    [
        extxyz_cartesian(LATTICE_4A, "T T T", [("Fe", 3.8, 2.0, 2.0), ("O", 2.0, 2.0, 2.0)]),
        extxyz_cartesian(LATTICE_4A, "T T T", [("Fe", 0.2, 2.0, 2.0), ("O", 2.0, 2.0, 2.0)]),
        extxyz_cartesian(LATTICE_4A, "T T T", [("Fe", 0.4, 2.0, 2.0), ("O", 2.0, 2.0, 2.0)]),
    ]
)


# Three frames of one Fe (id 1) and two O (ids 2 and 3). Frame 2 lists its rows shuffled (3, 1, 2). Fe crosses the face
# (raw x 0.90, 0.05, 0.10): unwrapped 0.90, 1.05, 1.10. id 3 moves 0.75, 0.80, 0.85; id 2 stays at 0.25. The timesteps
# are the ITEM: TIMESTEP values 100, 200, 300. The atoms come out in id order, so atom i is the same atom in every frame
# (the reader sorts by id; a shuffled frame would otherwise fail R16 or move the wrong atom).
DUMP_SHUFFLED = "".join(
    [
        dump_frame(100, [(1, 1, 0.9, 0.5, 0.5), (2, 2, 0.25, 0.25, 0.25), (3, 2, 0.75, 0.75, 0.75)]),
        dump_frame(200, [(3, 2, 0.8, 0.75, 0.75), (1, 1, 0.05, 0.5, 0.5), (2, 2, 0.25, 0.25, 0.25)]),
        dump_frame(300, [(1, 1, 0.1, 0.5, 0.5), (2, 2, 0.25, 0.25, 0.25), (3, 2, 0.85, 0.75, 0.75)]),
    ]
)
