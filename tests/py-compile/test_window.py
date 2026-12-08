"""The window and the images of one frame (compile/window.py, phase-4 contract §2) on hand-worked cases.

Ported from web/test/engine/window.test.ts: the cases that need one frame only. The band beyond eps (the hold
test), the image runs and their debounce belong to the run (4d) and are not here. Each expected value is worked
out in the comment beside it."""

from __future__ import annotations

import numpy as np
import pytest

from gemmy.compile.window import (
    AxisKind,
    CartesianLimits,
    Window,
    atom_shifts,
    center_shifts,
    display_box,
    image_within_limits,
    limits_of,
    snap_fraction,
    window_bounds,
    window_for,
    within_limits,
)

EPS = 1e-4
CUBE = np.eye(3)
PERIODIC: tuple[AxisKind, AxisKind, AxisKind] = ("periodic", "periodic", "periodic")


def window_of(low, high, kinds=PERIODIC) -> Window:
    return Window(low=low, high=high, kinds=kinds)


def unlimited() -> CartesianLimits:
    return limits_of(None)


def test_snap_pulls_a_coordinate_within_eps_onto_its_integer() -> None:
    assert snap_fraction(0.99999, EPS) == 1.0
    assert snap_fraction(0.00005, EPS) == 0.0
    assert snap_fraction(0.5, EPS) == 0.5


# Atoms placed alone (§2, inclusive)


def test_atom_at_zero_in_a_window_of_two_has_the_images_0_1_2() -> None:
    # n runs from ceil(0 - eps - 0) = 0 to floor(2 + eps - 0) = 2 on axis 0; the other axes admit only 0.
    shifts = atom_shifts((0.0, 0.5, 0.5), window_of((0, 0, 0), (2, 1, 1)), EPS)
    assert shifts == [(0, 0, 0), (1, 0, 0), (2, 0, 0)]


def test_a_corner_of_the_unit_cube_at_zero_has_eight_images_zero_first() -> None:
    shifts = atom_shifts((0.0, 0.0, 0.0), window_of((0, 0, 0), (1, 1, 1)), EPS)
    assert len(shifts) == 8
    assert shifts[0] == (0, 0, 0)
    assert (1, 1, 1) in shifts


def test_an_atom_at_0_99996_keeps_its_own_image_and_the_one_at_minus_0_00004() -> None:
    shifts = atom_shifts((0.99996, 0.5, 0.5), window_of((0, 0, 0), (1, 1, 1)), EPS)
    assert shifts == [(0, 0, 0), (-1, 0, 0)]


def test_an_atom_5e_4_outside_the_face_keeps_only_the_shifted_copy() -> None:
    # f = 1.0005 in [0, 1]: n = 0 is 0.0005 above the face, past 1 + eps; n = -1 is 0.0005 inside.
    shifts = atom_shifts((1.0005, 0.5, 0.5), window_of((0, 0, 0), (1, 1, 1)), EPS)
    assert shifts == [(-1, 0, 0)]


def test_a_zero_width_window_keeps_the_images_its_bounds_give() -> None:
    shifts = atom_shifts((0.5, 0.5, 0.5), window_of((0.5, 0, 0), (0.5, 1, 1)), EPS)
    assert shifts == [(0, 0, 0)]


def test_a_cartesian_limit_cuts_the_image_on_the_frame_it_lies_outside() -> None:
    # Window [-1, 1] on x; the atom at 0.5 has the images 0.5 (n = 0) and -0.5 (n = -1). Limit x <= 0.4 cuts 0.5.
    limits = limits_of({"x": (-np.inf, 0.4)})
    shifts = atom_shifts((0.5, 0.5, 0.5), window_of((-1, 0, 0), (1, 1, 1)), EPS)
    assert shifts == [(0, 0, 0), (-1, 0, 0)]
    kept = [s for s in shifts if image_within_limits((0.5, 0.5, 0.5), s, CUBE, limits)]
    assert kept == [(-1, 0, 0)]


def test_an_uncut_open_axis_admits_always_a_cut_open_axis_is_tested_a_periodic_axis_takes_shifts() -> None:
    kinds: tuple[AxisKind, AxisKind, AxisKind] = ("cut", "uncut", "periodic")
    window = window_of((0, 0, 0), (1, 1, 1), kinds)
    assert atom_shifts((0.5, 5.0, 0.5), window, EPS) == [(0, 0, 0)]
    assert atom_shifts((1.5, 5.0, 0.5), window, EPS) == []


# Molecule and fragment centers (§2, half-open)


def test_a_center_at_0_99996_in_zero_to_one_keeps_minus_0_00004() -> None:
    shifts = center_shifts((0.99996, 0.5, 0.5), window_of((0, 0, 0), (1, 1, 1)), EPS)
    assert shifts == [(-1, 0, 0)]
    assert 0.99996 + shifts[0][0] == pytest.approx(-0.00004)


def test_a_center_at_0_24996_in_minus_0_75_to_0_25_keeps_minus_0_75004() -> None:
    # The admitted interval is [-0.7501, 0.2499): n = 0 (0.24996) is above it, n = -1 (-0.75004) is inside.
    shifts = center_shifts((0.24996, 0.5, 0.5), window_of((-0.75, 0, 0), (0.25, 1, 1)), EPS)
    assert shifts == [(-1, 0, 0)]


def test_a_zero_width_window_and_a_window_below_eps_admit_no_center() -> None:
    # [0.5, 0.5): the admitted interval is [0.4999, 0.4999): empty.
    assert center_shifts((0.5, 0.5, 0.5), window_of((0.5, 0, 0), (0.5, 1, 1)), EPS) == []
    # [0.5, 0.50005): the admitted interval is [0.4999, 0.49995): 0.5 is above it.
    assert center_shifts((0.5, 0.5, 0.5), window_of((0.5, 0, 0), (0.50005, 1, 1)), EPS) == []


def test_a_center_past_the_high_face_leaves_and_the_low_side_copy_keeps() -> None:
    # c = 1.0001 in [0, 1): the interval is [-1e-4, 0.9999). n = 0 (1.0001) is above it; n = -1 (0.0001) is inside.
    shifts = center_shifts((1.0001, 0.5, 0.5), window_of((0, 0, 0), (1, 1, 1)), EPS)
    assert shifts == [(-1, 0, 0)]


def test_a_center_on_an_open_axis_takes_the_inclusive_test() -> None:
    # Cut axis 0 on [0, 1]: a center at exactly 1.0 is inside (inclusive), where a periodic one would leave.
    kinds: tuple[AxisKind, AxisKind, AxisKind] = ("cut", "uncut", "uncut")
    assert center_shifts((1.0, 0.5, 0.5), window_of((0, 0, 0), (1, 1, 1), kinds), EPS) == [(0, 0, 0)]


# Limits and the window kinds


def test_a_position_on_the_limit_is_inside_one_past_it_is_outside() -> None:
    limits = limits_of({"x": (-np.inf, 0.4)})
    assert within_limits((0.4, 0.0, 0.0), limits)
    assert not within_limits((0.40001, 0.0, 0.0), limits)


def test_window_for_marks_a_periodic_axis_periodic_a_named_open_axis_cut_and_an_unnamed_one_uncut() -> None:
    assert window_for({}, (False, False, True)).kinds == ("uncut", "uncut", "periodic")
    assert window_for({"b": (0.0, 0.5)}, (False, False, True)).kinds == ("uncut", "cut", "periodic")
    window = window_for({"b": (0.0, 0.5)}, (False, False, True))
    assert window.low == (0.0, 0.0, 0.0)
    assert window.high == (1.0, 0.5, 1.0)


# Outlines and the display box (§2, §6.1)


def test_an_uncut_open_y_axis_spans_the_visible_images_extent() -> None:
    window = window_of((0, 0, 0), (1, 1, 1), ("periodic", "uncut", "periodic"))
    visible = [(0.2, -1.0, 0.3), (0.6, 2.0, 0.4)]
    low, high = window_bounds(window, visible)
    assert low[1] == pytest.approx(-1.0)
    assert high[1] == pytest.approx(2.0)
    assert low[0] == 0.0 and high[0] == 1.0


def test_with_no_visible_image_the_uncut_y_axis_spans_the_window_s_own_bounds() -> None:
    window = window_of((0, 0, 0), (1, 1, 1), ("periodic", "uncut", "periodic"))
    low, high = window_bounds(window, [])
    assert (low[1], high[1]) == (0.0, 1.0)


def test_the_display_box_of_an_uncut_y_axis_is_the_extent_as_origin_and_edges() -> None:
    window = window_of((0, 0, 0), (1, 1, 1), ("periodic", "uncut", "periodic"))
    box = display_box(window, CUBE, [(0.2, -1.0, 0.3), (0.6, 2.0, 0.4)])
    assert np.allclose(box.origin, (0.0, -1.0, 0.0))
    assert np.allclose(box.vectors, [(1, 0, 0), (0, 3, 0), (0, 0, 1)])
