"""The page's trajectory reader (web/src/structure/trajectory.ts, R15 to R18) on tiny synthetic files written inline.
Each expected value is worked out by hand in the comment beside it. The reader runs in node (tests/ts_bundle.py), and
the bundle's export gives the frames' coordinates as plain lists. The stream and the worker's loop are in
test_ts_worker_loop.py, the heads in test_ts_frame_heads.py, and the texts they share are in trajectory_text.py."""

from __future__ import annotations

from typing import Any

import pytest

from trajectory_text import (
    DUMP_BOX,
    DUMP_OPTIONS,
    DUMP_SHUFFLED,
    EXTXYZ_CROSSING,
    EXTXYZ_OPTIONS,
    LATTICE_4A,
    LATTICE_5A,
    dump_frame,
    extxyz_cartesian,
    read_error,
    read_ok,
)
from ts_bundle import available

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")

DUMP_OPTIONS_THREE_TYPES = {"fileName": "traj.dump", "configTypes": {"1": "Fe1", "2": "O1", "3": "O2"}}
UNITS_AND_TIME = "ITEM: UNITS\nmetal\nITEM: TIME\n{time}\n"


def _fractional_x(trajectory: dict[str, Any]) -> list[float]:
    """The x fractional coordinate of each frame's first atom."""
    return [frame["fractional"][0] for frame in trajectory["frames"]]


def test_extxyz_atom_crossing_a_face_is_unwrapped() -> None:
    trajectory = read_ok(EXTXYZ_CROSSING, EXTXYZ_OPTIONS)
    assert trajectory["note"] is None
    assert _fractional_x(trajectory) == pytest.approx([0.95, 1.05, 1.10], abs=1e-9)
    # Frame 0 is the structure as read (the first row is Fe at 0.95).
    assert [atom["element"] for atom in trajectory["structure"]["atoms"]] == ["Fe", "O"]
    assert trajectory["structure"]["atoms"][0]["fractional"] == pytest.approx([0.95, 0.5, 0.5], abs=1e-9)
    for frame in trajectory["frames"]:
        assert frame["timestep"] is None
        assert frame["lattice"] == [[4.0, 0.0, 0.0], [0.0, 4.0, 0.0], [0.0, 0.0, 4.0]]
        assert frame["fractional"][3:] == pytest.approx([0.5, 0.5, 0.5], abs=1e-9)


def test_frame_zero_fractional_equals_the_structure_for_every_atom() -> None:
    trajectory = read_ok(DUMP_SHUFFLED, DUMP_OPTIONS)
    fractional = trajectory["frames"][0]["fractional"]
    for k, atom in enumerate(trajectory["structure"]["atoms"]):
        assert fractional[3 * k : 3 * k + 3] == pytest.approx(atom["fractional"], abs=1e-9)


def test_extxyz_crlf_line_endings_read_the_same() -> None:
    trajectory = read_ok(EXTXYZ_CROSSING.replace("\n", "\r\n"), EXTXYZ_OPTIONS)
    assert _fractional_x(trajectory) == pytest.approx([0.95, 1.05, 1.10], abs=1e-9)


def test_extxyz_non_periodic_axis_is_as_read() -> None:
    # z is not periodic: Fe's z goes 0.95 -> 0.05 and is kept as read (no unwrapping on that axis). x is periodic and
    # crosses the face as before: 0.95 -> 1.05.
    text = extxyz_cartesian(LATTICE_4A, "T T F", [("Fe", 3.8, 2.0, 3.8)]) + extxyz_cartesian(
        LATTICE_4A, "T T F", [("Fe", 0.2, 2.0, 0.2)]
    )
    trajectory = read_ok(text, EXTXYZ_OPTIONS)
    assert trajectory["frames"][0]["fractional"] == pytest.approx([0.95, 0.5, 0.95], abs=1e-9)
    assert trajectory["frames"][1]["fractional"] == pytest.approx([1.05, 0.5, 0.05], abs=1e-9)


def test_extxyz_changing_cell_unwraps_in_fractions() -> None:
    # Frame 1: cell 4 Å, Fe at x = 3.8 Å, fractional 0.95. Frame 2: cell 5 Å, Fe at x = 0.5 Å, fractional 0.1.
    # The step is 0.1 - 0.95 = -0.85, whose minimum image is +0.15, so the unwrapped x is 1.10. Frame 2 keeps its cell.
    text = extxyz_cartesian(LATTICE_4A, "T T T", [("Fe", 3.8, 2.0, 2.0)]) + extxyz_cartesian(
        LATTICE_5A, "T T T", [("Fe", 0.5, 2.5, 2.5)]
    )
    trajectory = read_ok(text, EXTXYZ_OPTIONS)
    assert _fractional_x(trajectory) == pytest.approx([0.95, 1.10], abs=1e-9)
    assert trajectory["frames"][1]["lattice"] == [[5.0, 0.0, 0.0], [0.0, 5.0, 0.0], [0.0, 0.0, 5.0]]


def test_extxyz_element_change_names_frame_and_atom() -> None:
    text = (
        extxyz_cartesian(LATTICE_4A, "T T T", [("Fe", 3.8, 2.0, 2.0), ("O", 2.0, 2.0, 2.0)])
        + extxyz_cartesian(LATTICE_4A, "T T T", [("Fe", 0.2, 2.0, 2.0), ("O", 2.0, 2.0, 2.0)])
        + extxyz_cartesian(LATTICE_4A, "T T T", [("Fe", 0.4, 2.0, 2.0), ("N", 2.0, 2.0, 2.0)])
    )
    message = read_error(text, EXTXYZ_OPTIONS)
    assert "frame 3 differs from frame 1 at atom 2: O (O) in frame 1, N (N) in frame 3" in message


def test_extxyz_atom_count_change_names_frame() -> None:
    text = extxyz_cartesian(LATTICE_4A, "T T T", [("Fe", 3.8, 2.0, 2.0), ("O", 2.0, 2.0, 2.0)]) + extxyz_cartesian(
        LATTICE_4A, "T T T", [("Fe", 0.2, 2.0, 2.0), ("O", 2.0, 2.0, 2.0), ("O", 1.0, 1.0, 1.0)]
    )
    assert "frame 2 has 3 atoms, but frame 1 has 2" in read_error(text, EXTXYZ_OPTIONS)


def test_extxyz_periodic_axes_change_names_frame() -> None:
    text = extxyz_cartesian(LATTICE_4A, "T T T", [("Fe", 3.8, 2.0, 2.0)]) + extxyz_cartesian(
        LATTICE_4A, "T T F", [("Fe", 0.2, 2.0, 2.0)]
    )
    assert "frame 2 has periodic axes [T T F], but frame 1 has [T T T]" in read_error(text, EXTXYZ_OPTIONS)


def test_extxyz_unreadable_species_names_the_frame() -> None:
    text = extxyz_cartesian(LATTICE_4A, "T T T", [("Fe", 3.8, 2.0, 2.0)]) + extxyz_cartesian(
        LATTICE_4A, "T T T", [("Qq", 0.2, 2.0, 2.0)]
    )
    message = read_error(text, EXTXYZ_OPTIONS)
    assert "frame 2" in message and "Qq" in message


def test_extxyz_cut_last_frame_is_dropped_with_a_note() -> None:
    # The last frame declares 2 atoms and has one row: it is cut short, so the two complete frames are kept.
    two = extxyz_cartesian(LATTICE_4A, "T T T", [("Fe", 3.8, 2.0, 2.0), ("O", 2.0, 2.0, 2.0)]) + extxyz_cartesian(
        LATTICE_4A, "T T T", [("Fe", 0.2, 2.0, 2.0), ("O", 2.0, 2.0, 2.0)]
    )
    cut = f'2\nLattice={LATTICE_4A} Properties=species:S:1:pos:R:3 pbc="T T T"\nFe 0.4 2.0 2.0\n'
    trajectory = read_ok(two + cut, EXTXYZ_OPTIONS)
    assert len(trajectory["frames"]) == 2
    assert (
        trajectory["note"] is not None and "cut short" in trajectory["note"] and "2 frames kept" in trajectory["note"]
    )


def test_extxyz_bare_count_where_a_row_belongs_ends_the_frame_as_cut() -> None:
    # Frame 2 declares 4 atoms and has one row: frame 3's count line (1) comes where a row belongs. Frame 2 is cut in
    # the middle of the file, so the read names it (R15), and frame 3 is not swallowed into frame 2.
    one = extxyz_cartesian(LATTICE_4A, "T T T", [("Fe", 3.8, 2.0, 2.0)])
    cut = f'4\nLattice={LATTICE_4A} Properties=species:S:1:pos:R:3 pbc="T T T"\nFe 0.4 2.0 2.0\n'
    assert "frame 2 is cut short, but only the last frame may be" in read_error(one + cut + one, EXTXYZ_OPTIONS)


# Atom ids in an extended XYZ (id:I:1). Frame 2 lists its rows the other way round and moves Fe (id 1) from x = 0.4
# to 0.8 (fraction 0.1 to 0.2 on the 4 Å cube); O (id 2) stays at 0.5. The atoms are in id order, so Fe is atom 1 in
# both frames.
EXTXYZ_IDS_SWAPPED = (
    f'2\nLattice={LATTICE_4A} Properties=species:S:1:pos:R:3:id:I:1 pbc="T T T"\nFe 0.4 2.0 2.0 1\nO 2.0 2.0 2.0 2\n'
    f'2\nLattice={LATTICE_4A} Properties=species:S:1:pos:R:3:id:I:1 pbc="T T T"\nO 2.0 2.0 2.0 2\nFe 0.8 2.0 2.0 1\n'
)


def test_extxyz_ids_in_swapped_rows_keep_each_atom_motion() -> None:
    trajectory = read_ok(EXTXYZ_IDS_SWAPPED, EXTXYZ_OPTIONS)
    assert [atom["element"] for atom in trajectory["structure"]["atoms"]] == ["Fe", "O"]
    want = [[0.1, 0.5, 0.5, 0.5, 0.5, 0.5], [0.2, 0.5, 0.5, 0.5, 0.5, 0.5]]
    for frame, expected in zip(trajectory["frames"], want, strict=True):
        assert frame["fractional"] == pytest.approx(expected, abs=1e-9)


# Per frame, the atoms in id order (1, 2, 3), each as x, y, z.
DUMP_EXPECTED = [
    [0.9, 0.5, 0.5, 0.25, 0.25, 0.25, 0.75, 0.75, 0.75],
    [1.05, 0.5, 0.5, 0.25, 0.25, 0.25, 0.8, 0.75, 0.75],
    [1.10, 0.5, 0.5, 0.25, 0.25, 0.25, 0.85, 0.75, 0.75],
]


def test_dump_shuffled_ids_keep_each_atom_and_unwrap() -> None:
    trajectory = read_ok(DUMP_SHUFFLED, DUMP_OPTIONS)
    assert trajectory["note"] is None
    assert [frame["timestep"] for frame in trajectory["frames"]] == [100, 200, 300]
    assert [atom["element"] for atom in trajectory["structure"]["atoms"]] == ["Fe", "O", "O"]
    assert [atom["styleKey"] for atom in trajectory["structure"]["atoms"]] == ["Fe1", "O1", "O1"]
    for frame, want in zip(trajectory["frames"], DUMP_EXPECTED, strict=True):
        assert frame["fractional"] == pytest.approx(want, abs=1e-9)


def test_dump_ids_that_change_between_frames_are_an_error_naming_the_frame() -> None:
    # Frame 1 has ids 1 and 2, frame 2 has ids 2 and 3: the same two O atoms by element and key, but not the same atoms.
    text = dump_frame(100, [(1, 2, 0.25, 0.25, 0.25), (2, 2, 0.75, 0.75, 0.75)]) + dump_frame(
        200, [(2, 2, 0.75, 0.75, 0.75), (3, 2, 0.5, 0.5, 0.5)]
    )
    assert "frame 2 has atom ids that differ from frame 1" in read_error(text, DUMP_OPTIONS)


def test_dump_units_and_time_blocks_belong_to_their_frame() -> None:
    # dump_modify units yes time yes: the ITEM: UNITS and ITEM: TIME blocks come before each TIMESTEP block.
    text = "".join(
        UNITS_AND_TIME.format(time=k) + "ITEM: TIMESTEP\n" + frame
        for k, frame in enumerate(DUMP_SHUFFLED.split("ITEM: TIMESTEP\n")[1:])
    )
    trajectory = read_ok(text, DUMP_OPTIONS)
    assert [frame["timestep"] for frame in trajectory["frames"]] == [100, 200, 300]
    for frame, want in zip(trajectory["frames"], DUMP_EXPECTED, strict=True):
        assert frame["fractional"] == pytest.approx(want, abs=1e-9)


def test_dump_crlf_line_endings_read_the_same() -> None:
    trajectory = read_ok(DUMP_SHUFFLED.replace("\n", "\r\n"), DUMP_OPTIONS)
    assert [frame["timestep"] for frame in trajectory["frames"]] == [100, 200, 300]
    for frame, want in zip(trajectory["frames"], DUMP_EXPECTED, strict=True):
        assert frame["fractional"] == pytest.approx(want, abs=1e-9)


def test_dump_cut_last_frame_is_dropped_with_a_note() -> None:
    # The third frame has its header and one of its three rows: it is dropped, so two frames are kept.
    cut = f"ITEM: TIMESTEP\n300\nITEM: NUMBER OF ATOMS\n3\nITEM: BOX BOUNDS pp pp pp\n{DUMP_BOX}\n"
    cut += "ITEM: ATOMS id type xs ys zs\n1 1 0.1 0.5 0.5\n"
    trajectory = read_ok(DUMP_SHUFFLED[: DUMP_SHUFFLED.index("ITEM: TIMESTEP\n300")] + cut, DUMP_OPTIONS)
    assert [frame["timestep"] for frame in trajectory["frames"]] == [100, 200]
    assert trajectory["note"] is not None and "2 frames kept" in trajectory["note"]


def test_dump_one_kept_frame_is_singular_in_the_note() -> None:
    cut = f"ITEM: TIMESTEP\n200\nITEM: NUMBER OF ATOMS\n3\nITEM: BOX BOUNDS pp pp pp\n{DUMP_BOX}\n"
    cut += "ITEM: ATOMS id type xs ys zs\n1 1 0.1 0.5 0.5\n"
    trajectory = read_ok(
        dump_frame(100, [(1, 1, 0.9, 0.5, 0.5), (2, 2, 0.25, 0.25, 0.25), (3, 2, 0.75, 0.75, 0.75)]) + cut,
        DUMP_OPTIONS,
    )
    assert len(trajectory["frames"]) == 1
    assert trajectory["note"] is not None and "1 frame kept" in trajectory["note"]


def test_dump_cut_frame_in_the_middle_is_an_error() -> None:
    cut = f"ITEM: TIMESTEP\n200\nITEM: NUMBER OF ATOMS\n3\nITEM: BOX BOUNDS pp pp pp\n{DUMP_BOX}\n"
    cut += "ITEM: ATOMS id type xs ys zs\n1 1 0.1 0.5 0.5\n"
    text = dump_frame(100, [(1, 1, 0.9, 0.5, 0.5), (2, 2, 0.25, 0.25, 0.25), (3, 2, 0.75, 0.75, 0.75)]) + cut
    text += dump_frame(300, [(1, 1, 0.1, 0.5, 0.5), (2, 2, 0.25, 0.25, 0.25), (3, 2, 0.85, 0.75, 0.75)])
    assert "frame 2 is cut short, but only the last frame may be" in read_error(text, DUMP_OPTIONS)


def test_dump_no_complete_frame_is_an_error() -> None:
    cut = f"ITEM: TIMESTEP\n100\nITEM: NUMBER OF ATOMS\n3\nITEM: BOX BOUNDS pp pp pp\n{DUMP_BOX}\n"
    cut += "ITEM: ATOMS id type xs ys zs\n1 1 0.1 0.5 0.5\n"
    assert "no complete frame" in read_error(cut, DUMP_OPTIONS)


def test_dump_single_frame_file_is_a_trajectory_of_one() -> None:
    text = dump_frame(100, [(1, 1, 0.9, 0.5, 0.5), (2, 2, 0.25, 0.25, 0.25), (3, 2, 0.75, 0.75, 0.75)])
    trajectory = read_ok(text, DUMP_OPTIONS)
    assert trajectory["note"] is None
    assert [frame["timestep"] for frame in trajectory["frames"]] == [100]
    assert trajectory["frames"][0]["fractional"] == pytest.approx(DUMP_EXPECTED[0], abs=1e-9)


def test_dump_bad_timestep_names_the_frame() -> None:
    text = DUMP_SHUFFLED.replace("ITEM: TIMESTEP\n200", "ITEM: TIMESTEP\nabc")
    message = read_error(text, DUMP_OPTIONS)
    assert "frame 2" in message and "TIMESTEP" in message


def test_dump_style_key_change_names_frame_and_atom() -> None:
    # Frame 2's second atom (id 2) takes type 3, labeled O2 by the map: the same element, a different style key.
    text = dump_frame(100, [(1, 1, 0.9, 0.5, 0.5), (2, 2, 0.25, 0.25, 0.25), (3, 2, 0.75, 0.75, 0.75)]) + dump_frame(
        200, [(1, 1, 0.05, 0.5, 0.5), (2, 3, 0.25, 0.25, 0.25), (3, 2, 0.8, 0.75, 0.75)]
    )
    message = read_error(text, DUMP_OPTIONS_THREE_TYPES)
    assert "frame 2 differs from frame 1 at atom 2: O (O1) in frame 1, O (O2) in frame 2" in message


def test_dump_read_error_from_readstructure_names_the_frame() -> None:
    # Frame 2's third atom is type 3, which DUMP_OPTIONS does not name: readStructure refuses it, and the
    # error names frame 2.
    text = DUMP_SHUFFLED.replace("3 2 0.8 0.75 0.75", "3 3 0.8 0.75 0.75")
    message = read_error(text, DUMP_OPTIONS)
    assert "frame 2" in message and "[3]" in message


# ---- R16 for a batch: the batch reader compares what the exact reader reads (audit item 1) ----
# An extended XYZ atom's element and style key come from its species column, whatever a `type` column holds. Frame 2
# changes atom 1 from Fe to O with the same id and the same type; the exact read refuses it, so the batch must too.
def _typed_extxyz(species: str) -> str:
    return (
        f'2\nLattice={LATTICE_4A} Properties=species:S:1:pos:R:3:id:I:1:type:I:1 pbc="T T T"\n'
        f"{species} 1.0 2.0 2.0 1 1\nO 2.0 2.0 2.0 2 2\n"
    )


def test_extxyz_batch_frame_with_a_changed_species_and_the_same_type_column_is_refused() -> None:
    text = _typed_extxyz("Fe") + _typed_extxyz("O") + _typed_extxyz("Fe")
    message = read_error(text, EXTXYZ_OPTIONS)
    assert "frame 2 differs from frame 1 at atom 1: Fe (Fe) in frame 1, O (O) in frame 2" in message


# A LAMMPS dump with no type map: frame 2 adds an element column that names other elements for the same types. The
# element decides the atom's identity, so the frame is refused, as the exact read refuses it.
def test_dump_batch_frame_that_adds_an_element_column_is_refused() -> None:
    frame_two = (
        f"ITEM: TIMESTEP\n200\nITEM: NUMBER OF ATOMS\n2\nITEM: BOX BOUNDS pp pp pp\n{DUMP_BOX}\n"
        "ITEM: ATOMS id type xs ys zs element\n1 1 0.05 0.5 0.5 Ni\n2 2 0.25 0.25 0.25 Co\n"
    )
    text = (
        dump_frame(100, [(1, 1, 0.9, 0.5, 0.5), (2, 2, 0.25, 0.25, 0.25)])
        + frame_two
        + dump_frame(300, [(1, 1, 0.1, 0.5, 0.5), (2, 2, 0.25, 0.25, 0.25)])
    )
    message = read_error(text, {"fileName": "traj.dump"})
    assert "frame 2 differs from frame 1" in message


# Audit 3 item 1: an indented ITEM: ATOMS line (the framer and the parser accept indentation) still names its element
# column, so a frame that changes an atom's element with the same id and type is refused, indented or not.
def _element_dump(indent: str, elements: tuple[str, str], timestep: int) -> str:
    return (
        f"ITEM: TIMESTEP\n{timestep}\nITEM: NUMBER OF ATOMS\n2\nITEM: BOX BOUNDS pp pp pp\n{DUMP_BOX}\n"
        f"{indent}ITEM: ATOMS id type xs ys zs element\n"
        f"1 1 0.25 0.5 0.5 {elements[0]}\n2 2 0.75 0.5 0.5 {elements[1]}\n"
    )


@pytest.mark.parametrize("indent", ["", "  "], ids=["unindented", "indented"])
def test_dump_batch_element_change_with_the_same_type_is_refused(indent: str) -> None:
    text = (
        _element_dump(indent, ("Fe", "O"), 100)
        + _element_dump(indent, ("O", "O"), 200)
        + _element_dump(indent, ("Fe", "O"), 300)
    )
    message = read_error(text, {"fileName": "traj.dump"})
    assert "frame 2 differs from frame 1 at atom 1" in message


# ---- ids above 2**31 (audit item 7) ----
# Ids are kept exactly: 1 and 4294967297 are different atoms. Frame 2 lists them the other way round, so the atom sorted
# first in frame 2 is id 1 (it moves 0.95 -> 1.05 across the face), not the one that comes first in the file.
def test_ids_above_two_to_the_31_keep_their_order_and_positions() -> None:
    header = f'Lattice={LATTICE_4A} Properties=species:S:1:pos:R:3:id:I:1 pbc="T T T"\n'
    frame_one = f"2\n{header}Fe 3.8 2.0 2.0 1\nFe 2.0 2.0 2.0 4294967297\n"
    frame_two = f"2\n{header}Fe 2.0 2.0 2.0 4294967297\nFe 0.2 2.0 2.0 1\n"
    trajectory = read_ok(frame_one + frame_two, EXTXYZ_OPTIONS)
    assert _fractional_x(trajectory) == pytest.approx([0.95, 1.05], abs=1e-9)
    assert trajectory["frames"][1]["fractional"][3] == pytest.approx(0.5, abs=1e-9)


# ---- R15 with the declared columns (audit item 4): a row cut after its positions is not whole ----
# The comment line declares seven columns (species, positions, forces), so a row with four fields is cut short even
# though it has species and positions. The last frame is then dropped, and the note says two frames were kept.
FORCES_HEADER = f'Lattice={LATTICE_4A} Properties=species:S:1:pos:R:3:forces:R:3 pbc="T T T"\n'
FORCES_TWO_FRAMES = (
    f"2\n{FORCES_HEADER}Fe 1 2 2 0 0 0\nO 2 2 2 0 0 0\n" + f"2\n{FORCES_HEADER}Fe 1.1 2 2 0 0 0\nO 2 2 2 0 0 0\n"
)


def test_extxyz_last_frame_cut_after_its_positions_is_dropped_with_a_note() -> None:
    trajectory = read_ok(FORCES_TWO_FRAMES + f"2\n{FORCES_HEADER}Fe 1.2 2 2 0 0 0\nO 2 2 2", EXTXYZ_OPTIONS)
    assert len(trajectory["frames"]) == 2
    assert (
        trajectory["note"] is not None and "cut short" in trajectory["note"] and "2 frames kept" in trajectory["note"]
    )


def test_extxyz_last_row_short_with_a_line_break_is_dropped_with_a_note() -> None:
    trajectory = read_ok(FORCES_TWO_FRAMES + f"2\n{FORCES_HEADER}Fe 1.2 2 2 0 0 0\nO 2 2 2 0\n", EXTXYZ_OPTIONS)
    assert len(trajectory["frames"]) == 2
    assert trajectory["note"] is not None and "2 frames kept" in trajectory["note"]


# A short row before a frame's last row is not a cut frame (only the frame's end can be cut, R15): the frame is
# whole, and the parser refuses its short row, naming the frame. The last frame is not dropped silently.
def test_a_short_middle_row_of_the_last_frame_is_a_parser_error_naming_it() -> None:
    text = FORCES_TWO_FRAMES + f"2\n{FORCES_HEADER}Fe 1.2 2 2\nO 2 2 2 0 0 0\n"
    message = read_error(text, EXTXYZ_OPTIONS)
    assert "frame 3" in message


# Audit 2 item 4: quoted Properties (`Properties="species:S:1:Z:I:1:pos:R:3"`) hide the species column, so a change of
# label between frames (Fe_one to Fe_two, both Z 26) was read as Fe to Fe and accepted. Frame 2 must be refused (R16).
def _quoted_extxyz_frame(label: str, x: float) -> str:
    props = '"species:S:1:Z:I:1:pos:R:3"'
    return f'1\nLattice={LATTICE_4A} Properties={props} pbc="T T T"\n{label} 26 {x} 2.0 2.0\n'


def test_quoted_properties_species_change_between_frames_is_refused_naming_frame_two() -> None:
    text = _quoted_extxyz_frame("Fe_one", 1.0) + _quoted_extxyz_frame("Fe_two", 1.1)
    error = read_error(text, EXTXYZ_OPTIONS)
    assert "frame 2 differs from frame 1 at atom 1: Fe (Fe_one) in frame 1, Fe (Fe_two) in frame 2" in error


# A UTF-8 byte order mark is dropped whatever the pieces it comes in (trajectory.ts dropBom): cut at any point, the
# stream gives what the whole file gives. A first byte 0xEF that is not the mark's start is text, split or not, so it
# gives the same outcome split or whole.
def _dump_bytes() -> list[int]:
    return list((dump_frame(0, [(1, 1, 0.9, 0.5, 0.5)]) + dump_frame(1, [(1, 1, 0.1, 0.5, 0.5)])).encode())


@pytest.mark.parametrize("cuts", [[1], [2], [1, 2], [3], [1, 3], [0, 1, 2]])
@pytest.mark.parametrize("cut", [1, 2])
def _mixed_breaks(text: str) -> str:
    separators = ["\n", "\r\n", "\r"]
    lines = text.split("\n")
    return "".join(line + (separators[k % 3] if k < len(lines) - 1 else "") for k, line in enumerate(lines))


def test_a_timestep_with_no_number_is_an_error_even_in_a_cut_last_frame() -> None:
    first = dump_frame(0, [(1, 1, 0.9, 0.5, 0.5)])
    bad = "ITEM: TIMESTEP\nabc\nITEM: NUMBER OF ATOMS\n2\nITEM: BOX BOUNDS pp pp pp\n" + DUMP_BOX
    bad += "\nITEM: ATOMS id type xs ys zs\n1 1 0.1 0.5 0.5\n"
    assert "frame 2 has an ITEM: TIMESTEP block with no number" in read_error(first + bad, DUMP_OPTIONS)


def test_a_timestep_line_the_file_ends_on_is_a_cut_frame_not_an_error() -> None:
    first = dump_frame(0, [(1, 1, 0.9, 0.5, 0.5)])
    trajectory = read_ok(first + "ITEM: TIMESTEP\n", DUMP_OPTIONS)
    assert len(trajectory["frames"]) == 1
    assert trajectory["note"] is not None


def test_extxyz_with_no_lattice_is_read_in_frame_ones_made_up_box() -> None:
    # Frame 1's atoms span x 0 to 1 and y, z 0: the box is 5 x 4 x 4 Å from (-2, -2, -2), periodic on no axis. Frame 2
    # moves the first atom by 3 Å in x, and has no cell either: it is read in the same box, with nothing unwrapped.
    text = "2\ncomment\nFe 0 0 0\nO 1 0 0\n2\ncomment\nFe 3 0 0\nO 1 0 0\n"
    trajectory = read_ok(text, {"fileName": "free.xyz"})
    assert trajectory["structure"]["pbc"] == [False, False, False]
    assert trajectory["structure"]["lattice"] == [[5, 0, 0], [0, 4, 0], [0, 0, 4]]
    assert _fractional_x(trajectory) == pytest.approx([0.4, 1.0], abs=1e-9)
    for frame in trajectory["frames"]:
        assert frame["lattice"] == [[5, 0, 0], [0, 4, 0], [0, 0, 4]]


# ---- R16 compares what the reads resolve, not the raw columns (audit A3.2) ----
def test_extxyz_species_that_stay_while_the_z_column_changes_are_the_same_atoms() -> None:
    # R11: the species column is the element, and Z is not used with it. Frame 2 changes Z from 1 to 26 under Fe.
    header = f'Lattice={LATTICE_4A} Properties=species:S:1:pos:R:3:Z:I:1 pbc="T T T"'
    text = f"1\n{header}\nFe 1.0 2.0 2.0 1\n1\n{header}\nFe 1.1 2.0 2.0 26\n"
    trajectory = read_ok(text, EXTXYZ_OPTIONS)
    assert [frame["fractional"][0] for frame in trajectory["frames"]] == pytest.approx([0.25, 0.275], abs=1e-9)


def test_dump_types_mapped_to_one_element_and_style_key_are_the_same_atoms() -> None:
    # The atom changes from type 1 to type 2, and the config maps both to Fe: the same element and style key (R8, R16).
    text = dump_frame(100, [(1, 1, 0.25, 0.5, 0.5)]) + dump_frame(200, [(1, 2, 0.3, 0.5, 0.5)])
    trajectory = read_ok(text, {"fileName": "traj.dump", "configTypes": {"1": "Fe", "2": "Fe"}})
    assert [frame["fractional"][0] for frame in trajectory["frames"]] == pytest.approx([0.25, 0.3], abs=1e-9)


def test_dump_type_change_under_an_element_column_that_stays_is_the_same_atoms() -> None:
    # With an element column and no map, the element is the identity (R13): the type number is not.
    text = _element_dump("", ("Fe", "O"), 100) + _element_dump("", ("Fe", "O"), 200).replace("2 2 0.75", "2 3 0.75")
    assert len(read_ok(text, {"fileName": "traj.dump"})["frames"]) == 2


def test_dump_types_mapped_to_other_elements_name_the_frame_and_the_atom() -> None:
    text = dump_frame(100, [(1, 1, 0.25, 0.5, 0.5)]) + dump_frame(200, [(1, 2, 0.3, 0.5, 0.5)])
    message = read_error(text, {"fileName": "traj.dump", "configTypes": {"1": "Fe", "2": "O"}})
    assert "frame 2 differs from frame 1 at atom 1: Fe (Fe) in frame 1, O (O) in frame 2" in message
