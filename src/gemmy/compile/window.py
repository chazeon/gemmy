"""The window and the images of one frame (phase-4 contract §2): the test that admits an atom placed
alone and a molecule's center, the open-axis kinds, the Cartesian limits and the display box.

This is the one-frame part of web/src/build/engine/window.ts at h = 0. The band is eps, so a start and
a hold are the same test; the image runs (the band beyond eps, the debounce) belong to the run (4d).
Pure: fractions in, shifts and boxes out. The cell's rows are its vectors, as everywhere in compile/."""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Literal, NamedTuple

import numpy as np

from ..model.wire import Vec3
from . import lattice

Shift = tuple[int, int, int]

# "periodic": the axis repeats, so an image may sit at any integer shift. "cut": an open axis the
# window clips. "uncut": an open axis the window does not clip; it admits always (§2, "Open axes").
AxisKind = Literal["periodic", "cut", "uncut"]


@dataclass(frozen=True, slots=True)
class Window:
    """The window of a unit: its bounds per axis as fractions, and each axis's kind."""

    low: Vec3
    high: Vec3
    kinds: tuple[AxisKind, AxisKind, AxisKind]


class CartesianLimits(NamedTuple):
    """Limits per axis, inclusive. An unlimited side is -inf or inf."""

    low: Vec3
    high: Vec3


def window_for(box: dict[str, tuple[float, float]], periodic: tuple[bool, bool, bool]) -> Window:
    """The window of a config's box and the resolved periodic axes. A periodic axis repeats. An open
    axis is cut when the config names its box range, else uncut: it admits always. An axis the box
    leaves out spans (0, 1)."""
    ranges = lattice.resolve_box(box)
    kinds = tuple(
        "periodic" if periodic[k] else ("cut" if axis in box else "uncut") for k, axis in enumerate(lattice.BOX_AXES)
    )
    return Window(
        low=(ranges[0][0], ranges[1][0], ranges[2][0]),
        high=(ranges[0][1], ranges[1][1], ranges[2][1]),
        kinds=kinds,
    )


def snap_fraction(f: float, eps: float) -> float:
    """One coordinate pulled onto the nearest integer when it lies within eps of it. Python's round is
    half to even, as the TS twin's roundHalfEven is, so a tie snaps to the same integer on both sides."""
    nearest = float(round(f))
    return nearest if abs(f - nearest) <= eps else f


def _axis_passes(kind: AxisKind, centered: bool, x: float, low: float, high: float, eps: float) -> bool:
    """Whether a position x on one axis passes that axis's test (§2). An uncut axis always passes. An
    atom is inclusive on [low - eps, high + eps]. A center on a periodic axis is half-open on
    [low - eps, high - eps): the low-side copy counts and the high-side one does not, so a window of
    width 1 keeps exactly one copy per period. A center on an open axis takes the atoms' test."""
    if kind == "uncut":
        return True
    if centered and kind == "periodic":
        return low - eps <= x < high - eps
    return low - eps <= x <= high + eps


def _shift_range(kind: AxisKind, centered: bool, x: float, low: float, high: float, eps: float) -> range:
    """The integer shifts on one axis that can pass. An open axis takes the zero shift only (n = 0).
    The range is a superset of the passing shifts; _axis_passes decides."""
    if kind != "periodic":
        return range(0, 1)
    first = math.ceil(low - eps - x)
    last = math.ceil(high - eps - x) - 1 if centered else math.floor(high + eps - x)
    return range(first, last + 1)


def _zero_first(shift: Shift) -> tuple[bool, Shift]:
    """The order of the shifts: the zero triple first, then the rest lexicographically (§2)."""
    return (any(shift), shift)


def _shifts(fraction: Vec3, window: Window, eps: float, centered: bool) -> list[Shift]:
    ranges = [
        _shift_range(window.kinds[k], centered, fraction[k], window.low[k], window.high[k], eps) for k in range(3)
    ]
    for k, found in enumerate(ranges):
        if len(found) > lattice.MAX_IMAGES_PER_AXIS:
            axis = lattice.BOX_AXES[k]
            raise ValueError(
                f"box range {axis} gives {len(found)} images along {axis} for one site (more than "
                f"MAX_IMAGES_PER_AXIS = {lattice.MAX_IMAGES_PER_AXIS}); narrow the box range {axis}."
            )
    passing: list[Shift] = []
    for a in ranges[0]:
        for b in ranges[1]:
            for c in ranges[2]:
                shift = (a, b, c)
                if all(
                    _axis_passes(window.kinds[k], centered, fraction[k] + shift[k], window.low[k], window.high[k], eps)
                    for k in range(3)
                ):
                    passing.append(shift)
    return sorted(passing, key=_zero_first)


def atom_shifts(fraction: Vec3, window: Window, eps: float) -> list[Shift]:
    """The images of an atom placed alone at a fraction on one frame (§2, "Atoms placed alone"): the
    shifts whose position passes the inclusive test. The Cartesian limits are not applied here; they
    cut per frame (`image_within_limits`)."""
    return _shifts(fraction, window, eps, centered=False)


def center_shifts(center: Vec3, window: Window, eps: float) -> list[Shift]:
    """The images of a molecule or fragment center on one frame (§2, "Molecule and fragment centers"):
    half-open on periodic axes, so one copy per period. The center is neither snapped nor limited; its
    members are."""
    return _shifts(center, window, eps, centered=True)


def within_limits(point: Vec3, limits: CartesianLimits) -> bool:
    """Whether a Cartesian position lies inside the limits, inclusive, with no eps (§2, "Cartesian
    limits")."""
    return all(limits.low[k] <= point[k] <= limits.high[k] for k in range(3))


def limits_of(cartesian_limits: dict[str, tuple[float, float]] | None) -> CartesianLimits:
    """The config's cartesian limits as per-axis bounds. An axis the config leaves out is unlimited."""
    given = cartesian_limits or {}
    bounds = [given.get(axis, (-math.inf, math.inf)) for axis in lattice.AXES]
    return CartesianLimits(
        low=(bounds[0][0], bounds[1][0], bounds[2][0]),
        high=(bounds[0][1], bounds[1][1], bounds[2][1]),
    )


def image_within_limits(fraction: Vec3, shift: Shift, cell: np.ndarray, limits: CartesianLimits) -> bool:
    """Whether the image at shift n of a fraction lies inside the limits: its Cartesian position
    (p + n) · L, the row vector of fractions times the cell's rows. Cut on the frames it lies outside;
    a cut never resets the window tests (§2)."""
    position = (np.asarray(fraction, dtype=float) + np.asarray(shift, dtype=float)) @ cell
    return within_limits((float(position[0]), float(position[1]), float(position[2])), limits)


def window_bounds(window: Window, visible: list[Vec3]) -> tuple[Vec3, Vec3]:
    """The window's bounds per axis for the outline (§2, "Outlines"). An uncut open axis spans the
    extent of the visible atom images' fractions on that axis, and the window's own bounds when there
    are none. `visible` holds the fractions of the images with a visible sphere, at the effective
    sample: pulled hidden ligands and hidden atoms do not count."""
    low = list(window.low)
    high = list(window.high)
    if visible:
        for axis in range(3):
            if window.kinds[axis] != "uncut":
                continue
            along = [fraction[axis] for fraction in visible]
            low[axis] = min(along)
            high[axis] = max(along)
    return (low[0], low[1], low[2]), (high[0], high[1], high[2])


def display_box(window: Window, cell: np.ndarray, visible: list[Vec3]) -> lattice.CellBox:
    """The document's display box (§6.1): the window's box from window_bounds, as an origin and three
    edge vectors of the unit cell, all Cartesian."""
    low, high = window_bounds(window, visible)
    box = {axis: (low[k], high[k]) for k, axis in enumerate(lattice.BOX_AXES)}
    return lattice.cell_box(cell, box)
