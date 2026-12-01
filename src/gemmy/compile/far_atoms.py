"""Far atoms: the atoms a neighbor list refuses per atom, by fastatoms' own rule (fastatoms' far_atoms, C++
find_far_atoms in src/core/neighbor_list.cpp at wasm-core 4492c0b), in numpy, so that gemmy needs no fastatoms here.
The page drops the same atoms with fastatoms' farAtoms, at the same cutoff (structure/far-atoms.ts); the test in
tests/test_far_atoms.py holds this rule to fastatoms.far_atoms on synthetic cases.

The rules, in fastatoms' order:
  1. Per atom: a non-finite coordinate; a rounding error |x| * 2^-52 at or above 1e-3 of the cutoff.
  2. A periodic fractional coordinate beyond 1e6 cells (on the box with unit free rows).
  3. Free axes, in order: among the atoms still kept, the window of 1e6 cutoffs that holds the most of them (ties take
     the smallest start); the atoms outside it are refused.
  4. A free-axis fractional coordinate beyond 2^28, on the box that the kept atoms span; those atoms are refused for
     good, and rule 3 runs again on the rest, in rounds, until no atom fails rule 4.
"""

from __future__ import annotations

import math

import numpy as np

from ..readers.record import PartialSite, Structure

# The limits of fastatoms' neighbor_internal.hpp and neighbor_list.cpp.
MAX_EXTENT_IN_CUTOFFS = 1e6
MAX_FRACTIONAL = 1e6
MAX_FREE_FRACTIONAL = 2.0**28
MAX_ROUNDOFF_IN_CUTOFFS = 1e-3
SINGULAR_TOLERANCE = 1e-12  # neighbor_internal.hpp kSingularTol
EPSILON = 2.0**-52  # the spacing of doubles at 1, as std::numeric_limits<double>::epsilon


def far_atom_indices(positions, cell, periodic: tuple[bool, bool, bool], cutoff: float) -> list[int]:
    """The sorted indices of the atoms that fastatoms' neighbor list refuses at this cutoff. `positions` are Cartesian
    (n x 3), `cell` the lattice rows (3 x 3), `periodic` the axes that repeat. A cutoff must be finite and positive, and
    a periodic cell must not be singular (ValueError, as fastatoms raises it)."""
    if not math.isfinite(cutoff) or cutoff <= 0.0:
        raise ValueError("far atoms: cutoff must be finite and positive")
    pos = np.asarray(positions, dtype=float).reshape(-1, 3)
    cell = np.asarray(cell, dtype=float).reshape(3, 3)
    if not np.isfinite(cell).all():
        raise ValueError("far atoms: cell entries must be finite")
    _check_periodic_cell(cell, periodic)
    n = len(pos)
    if n == 0:
        return []

    refused = np.zeros(n, dtype=bool)
    # Rule 1: per atom.
    with np.errstate(invalid="ignore"):
        finite = np.isfinite(pos).all(axis=1)
        magnitude = np.abs(pos).max(axis=1, initial=0.0)
    refused |= ~finite
    roundoff_limit = MAX_ROUNDOFF_IN_CUTOFFS * cutoff
    refused |= finite & (magnitude * EPSILON >= roundoff_limit)

    periodic_axes = [k for k in range(3) if periodic[k]]
    free_axes = [k for k in range(3) if not periodic[k]]
    dirs = _canonical(_free_directions(cell, periodic_axes))

    # The projections on each free axis that overflow are refused (rule 1).
    for f in range(len(free_axes)):
        with np.errstate(invalid="ignore", over="ignore"):
            projection = _project(dirs[f], pos)
        refused |= ~refused & ~np.isfinite(projection)

    # Rule 2: periodic fractional coordinates, on the box with unit free rows.
    if periodic_axes:
        unit_box = cell.copy()
        for f, k in enumerate(free_axes):
            unit_box[k] = dirs[f]
        if np.linalg.det(unit_box) == 0.0 or not math.isfinite(np.linalg.det(unit_box)):
            raise ValueError("far atoms: the cell is singular")
        inv = np.linalg.inv(unit_box)
        for k in periodic_axes:
            with np.errstate(invalid="ignore", over="ignore"):
                frac = pos[:, 0] * inv[0, k] + pos[:, 1] * inv[1, k] + pos[:, 2] * inv[2, k]
            refused |= ~(np.abs(frac) <= MAX_FRACTIONAL)

    # Rules 3 and 4, in rounds.
    window = MAX_EXTENT_IN_CUTOFFS * cutoff
    doomed = np.zeros(n, dtype=bool)
    while True:
        kept = ~refused & ~doomed
        # Rule 3: the best window on each free axis, in order.
        for f in range(len(free_axes)):
            idx = np.flatnonzero(kept)
            if idx.size == 0:
                continue
            proj = _project(dirs[f], pos[idx])
            if proj.max() - proj.min() <= window:
                continue
            start = _best_window_start(proj, window)
            outside = ~((proj >= start) & (proj - start <= window))
            kept[idx[outside]] = False

        kept_idx = np.flatnonzero(kept)
        if kept_idx.size == 0:
            break
        # Rule 4: the free-axis fractional coordinates, on the box that the kept atoms span.
        box = _vesin_box(pos[kept_idx], cell, periodic, free_axes, cutoff)
        det = np.linalg.det(box)
        if det == 0.0:
            raise ValueError("far atoms: the cell is singular")
        inv = np.linalg.inv(box)
        newly = np.zeros(n, dtype=bool)
        for k in free_axes:
            with np.errstate(invalid="ignore", over="ignore"):
                frac = pos[kept_idx, 0] * inv[0, k] + pos[kept_idx, 1] * inv[1, k] + pos[kept_idx, 2] * inv[2, k]
            newly[kept_idx[~(np.abs(frac) <= MAX_FREE_FRACTIONAL)]] = True
        if not newly.any():
            break
        doomed |= newly

    # The last round's kept atoms: rule 3's refusals of that round stand.
    return [int(i) for i in np.flatnonzero(~kept)]


def _project(direction, pos):
    """The projections of the positions on a direction, the products summed in x, y, z order."""
    return pos[:, 0] * direction[0] + pos[:, 1] * direction[1] + pos[:, 2] * direction[2]


def _check_periodic_cell(cell, periodic) -> None:
    rows = [cell[k] for k in range(3) if periodic[k]]
    if len(rows) == 1:
        ok = np.linalg.norm(rows[0]) > SINGULAR_TOLERANCE
    elif len(rows) == 2:
        scale = np.linalg.norm(rows[0]) * np.linalg.norm(rows[1])
        ok = scale > 0.0 and np.linalg.norm(np.cross(rows[0], rows[1])) > SINGULAR_TOLERANCE * scale
    elif len(rows) == 3:
        scale = np.linalg.norm(rows[0]) * np.linalg.norm(rows[1]) * np.linalg.norm(rows[2])
        ok = scale > 0.0 and abs(float(np.dot(rows[0], np.cross(rows[1], rows[2])))) > SINGULAR_TOLERANCE * scale
    else:
        ok = True
    if not ok:
        raise ValueError("far atoms: the cell is singular along a periodic axis")


def _unit(v):
    return v / np.linalg.norm(v)


def _free_directions(cell, periodic_axes) -> list[np.ndarray]:
    """Three directions for the free axes (fastatoms' free_directions): any orthogonal frame with no periodicity, two
    vectors orthogonal to one periodic row, or the normal of two periodic rows."""
    if not periodic_axes:
        return [np.array([1.0, 0.0, 0.0]), np.array([0.0, 1.0, 0.0]), np.array([0.0, 0.0, 1.0])]
    if len(periodic_axes) == 1:
        a = _unit(cell[periodic_axes[0]])
        e = 0
        for k in (1, 2):
            if abs(a[k]) < abs(a[e]):
                e = k
        axis = np.zeros(3)
        axis[e] = 1.0
        u = _unit(np.cross(a, axis))
        v = np.cross(a, u)
        return [u, v, np.zeros(3)]
    normal = _unit(np.cross(cell[periodic_axes[0]], cell[periodic_axes[1]]))
    return [normal, normal, normal]


def _canonical(dirs: list[np.ndarray]) -> list[np.ndarray]:
    """Each direction with its largest-magnitude component positive (the first one on a tie)."""
    out = []
    for v in dirs:
        big = 0
        for k in (1, 2):
            if abs(v[k]) > abs(v[big]):
                big = k
        out.append(-v if v[big] < 0.0 else v.copy())
    return out


def _best_window_start(values: np.ndarray, width: float) -> float:
    """The start of the window of this width that holds the most values (ties take the smallest start)."""
    sorted_values = np.sort(values)
    m = len(sorted_values)
    r = 0
    best_count = 0
    best_start = float(sorted_values[0])
    for left in range(m):
        if r < left:
            r = left
        while r < m and sorted_values[r] - sorted_values[left] <= width:
            r += 1
        if r - left > best_count:
            best_count = r - left
            best_start = float(sorted_values[left])
    return best_start


def _vesin_box(pos, cell, periodic, free_axes, cutoff):
    """The box the kept atoms span along the free axes (fastatoms' vesin_box): the free rows replaced by the free
    directions, each of the extent of the atoms plus the cutoff (twice it when a periodic row is kept)."""
    box = cell.copy()
    if not free_axes:
        return box
    periodic_axes = [k for k in range(3) if periodic[k]]
    replacement = _free_directions(cell, periodic_axes)
    if not periodic_axes:
        lo = pos.min(axis=0)
        hi = pos.max(axis=0)
        for f, k in enumerate(free_axes):
            length = (hi[k] - lo[k]) + cutoff
            box[k] = replacement[f] * length
        return box
    for f, k in enumerate(free_axes):
        direction = replacement[f]
        proj = _project(direction, pos)
        length = (proj.max() - proj.min()) + 2.0 * cutoff
        box[k] = direction * length
    return box


def far_note(count: int) -> str:
    """The one line that says atoms were dropped as far outside the cell: the page's warning shows it, and so does
    `gemmy compile`'s. The wording is web/src/structure/far-atoms.ts's farNote."""
    if count == 1:
        return "1 atom far outside the cell was left out."
    return f"{count} atoms far outside the cell were left out."


def drop_far_atoms(structure: Structure, periodic: tuple[bool, bool, bool], cutoff: float):
    """The structure without its far atoms, at this neighbor cutoff: (structure, kept, dropped). `kept` lists each
    kept atom's index in the given structure (None when nothing is dropped). Partly occupied sites follow their atoms,
    and a dropped atom's partial site goes with it. A cutoff of zero searches no neighbors, so nothing is dropped."""
    if cutoff <= 0.0 or not structure.atoms:
        return structure, None, 0
    frac = np.array([atom.fractional for atom in structure.atoms], dtype=float)
    cell = np.array(structure.lattice, dtype=float)
    far = set(far_atom_indices(frac @ cell, cell, periodic, cutoff))
    if not far:
        return structure, None, 0
    kept = [i for i in range(len(structure.atoms)) if i not in far]
    new_index = {old: new for new, old in enumerate(kept)}
    partial = [
        PartialSite(index=new_index[site.index], occupants=site.occupants)
        for site in structure.partial
        if site.index in new_index
    ]
    trimmed = Structure(
        comment=structure.comment,
        lattice=structure.lattice,
        pbc=structure.pbc,
        atoms=[structure.atoms[i] for i in kept],
        partial=partial,
    )
    return trimmed, kept, len(far)
