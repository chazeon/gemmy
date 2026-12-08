"""Unit tests of the frame scanner's modules (src/gemmy/readers/scan): the line rule, the number grammar and header
signature, the sniff, the three machines, the cut policy, the canonical text and the cursor. The whole-file behavior on
the reader-contract inputs is in test_scan_fixtures.py."""

from __future__ import annotations

from pathlib import Path

import pytest

from gemmy.readers.extxyz import first_frame
from gemmy.readers.scan.classify import Match, atom_count, dump_header, fields, is_integer, is_real, match_header
from gemmy.readers.scan.driver import create_scanner, first_complete_frame
from gemmy.readers.scan.extxyz import properties_names
from gemmy.readers.scan.frame_text import frame_text
from gemmy.readers.scan.lines import Lines
from gemmy.readers.scan.log import FrameError
from gemmy.readers.scan.sniff import sniff_row
from gemmy.readers.selection import READERS, problem
from scan_clipped import CLIPPED_TAILS

XDATCAR_HEADER = "Fe O\n1.0\n  4.0 0.0 0.0\n  0.0 4.0 0.0\n  0.0 0.0 4.0\nFe O\n1 1\n"


def _lines(data: bytes, final: bool = True) -> list[tuple[int, int, bytes]]:
    return [(line.start, line.end, line.body) for line in Lines(0, bom_checked=False).feed(data, final)]


def _whole(name: str, data: bytes) -> list:
    scanner = create_scanner(name)
    return scanner.push(data) + scanner.finish()


def _run(data: bytes, name: str = "f"):
    """The refs (number, start, end) and the end of one final push, or the error text."""
    scanner = create_scanner(name)
    try:
        refs = scanner.push(data) + scanner.finish()
    except FrameError as error:
        return error.frame, error.text
    return [(ref.number, ref.start, ref.end) for ref in refs], scanner.end


# The line rule


def test_lf_crlf_and_a_lone_cr_each_end_a_line() -> None:
    assert _lines(b"a\nb\r\nc\rd") == [(0, 2, b"a"), (2, 5, b"b"), (5, 7, b"c"), (7, 8, b"d")]


def test_a_cr_at_the_end_of_a_push_waits_for_the_next_byte() -> None:
    lines = Lines(0, bom_checked=True)
    assert list(lines.feed(b"ab\r", final=False)) == []
    assert [(line.start, line.end, line.body) for line in lines.feed(b"\ncd", final=False)] == [(0, 4, b"ab")]
    assert lines.offset == 4


def test_the_unterminated_last_line_counts_only_at_the_final_push() -> None:
    lines = Lines(0, bom_checked=True)
    assert list(lines.feed(b"ab", final=False)) == []
    assert [line.body for line in lines.feed(b"", final=True)] == [b"ab"]


def test_a_byte_order_mark_is_skipped_but_counted_in_offsets_across_pushes() -> None:
    lines = Lines(0, bom_checked=False)
    assert list(lines.feed(b"\xef", final=False)) == []
    assert [(line.start, line.body) for line in lines.feed(b"\xbb\xbfx\n", final=True)] == [(3, b"x")]


def test_no_splitlines_separators_are_content() -> None:
    # Vertical tab and form feed are not line ends (the line rule) and not separators (S5).
    assert _lines(b"a\x0bb\x0cc\n") == [(0, 6, b"a\x0bb\x0cc")]
    assert fields(b"a\x0bb\tc") == [b"a\x0bb", b"c"]


# The grammar (S3) and the header signature


@pytest.mark.parametrize("token", [b"0", b"12", b"1.", b".5", b"-1.5", b"+2e-3", b"1E+4"])
def test_a_real_is_the_s3_grammar(token: bytes) -> None:
    assert is_real(token)


@pytest.mark.parametrize("token", [b"inf", b"nan", b"1_0", b"0x1f", b"+", b".", b"1e", b"1,5", b"Infinity"])
def test_python_float_leniency_is_not_a_number(token: bytes) -> None:
    assert not is_real(token)


def test_an_integer_has_digits_only() -> None:
    assert is_integer(b"007") and not is_integer(b"-1") and not is_integer(b"1.0")
    assert atom_count(b"  12 \t") == 12 and atom_count(b"12 13") is None


def test_match_header_is_yes_for_a_vasp5_header_and_its_configuration_line() -> None:
    bodies = [b"Fe O", b"1.0", b"4 0 0", b"0 4 0", b"0 0 4", b"Fe O", b"1 1", b"Direct configuration=     1"]
    assert match_header(bodies, False) is Match.YES


def test_match_header_is_prefix_only_for_two_lines_or_more() -> None:
    assert match_header([b"Fe O"], True) is Match.NO
    assert match_header([b"Fe O", b"1.0"], True) is Match.PREFIX
    assert match_header([b"Fe O", b"1.0", b"4 0 0"], True) is Match.PREFIX


def test_a_cut_configuration_line_is_a_prefix_only_at_the_end_of_the_file() -> None:
    bodies = [b"", b"0", b"0 0 0", b"0 0 0", b"0 0 0", b"0 1", b"C"]
    assert match_header(bodies, True) is Match.PREFIX
    assert match_header(bodies, False) is Match.NO


def test_the_configuration_line_needs_its_equals_sign_and_a_known_word() -> None:
    bodies = [b"t", b"1.0", b"4 0 0", b"0 4 0", b"0 0 4", b"1", b"Direct configuration 1"]
    assert match_header(bodies, False) is Match.NO
    assert match_header(bodies[:6] + [b"  Cartesian configuration=2"], False) is Match.YES


def test_dump_header_matches_whole_words_and_keeps_indented_items() -> None:
    assert dump_header("  ITEM: TIMESTEP") == ("TIMESTEP", [])
    assert dump_header("ITEM: TIME 1") == ("TIME", ["1"])
    assert dump_header("ITEM: BOX\tBOUNDS\tpp pp pp") == ("BOX BOUNDS", ["pp", "pp", "pp"])
    assert dump_header("1 ITEM: X") is None


# Sniff


def test_sniff_reads_each_layout_by_its_first_line() -> None:
    assert sniff_row(b"ITEM: TIMESTEP\n0\n") == "lammps-dump"
    assert sniff_row(XDATCAR_HEADER.encode() + b"Direct configuration=     1\n0.1 0.1 0.1\n") == "xdatcar"
    assert sniff_row(b"\n\nFe O\n1.0\n4 0 0\n0 4 0\n0 0 4\nFe O\n1 1\nDirect configuration=     1\n") == "xdatcar"
    assert sniff_row(b"1\nc\nFe 0 0 0\n") == "extxyz"


def test_a_poscar_is_no_multi_frame_row_and_a_bare_count_is_none() -> None:
    poscar = b"2\n1.0\n4 0 0\n0 4 0\n0 0 4\nFe O\n1 1\nDirect\n0 0 0\n0.5 0.5 0.5\n"
    assert sniff_row(poscar) is None
    assert sniff_row(b"2\n") is None


def test_a_poscar_head_ending_in_a_terminated_direct_line_is_no_xdatcar() -> None:
    # Decided 28: the complete "Direct" line is the coordinate-mode line, not a cut configuration line.
    head = b"Fe O cell\n1.0\n4.0 0.0 0.0\n0.0 4.0 0.0\n0.0 0.0 4.0\nFe O\n2 2\nDirect\n"
    assert sniff_row(head) is None


# Machines and the cut policy


def test_extxyz_vec_lines_after_the_rows_belong_to_their_frame() -> None:
    data = b"1\nc\nFe 0 0 0\nVEC1 1 0 0\nVEC2 0 1 0\nVEC3 0 0 1\n1\nc\nO 1 1 1\n"
    refs, end = _run(data)
    assert refs == [(1, 0, 46), (2, 46, 58)]
    assert end.frames == 2 and not end.dropped_tail


def test_the_vec_count_restarts_in_each_frame() -> None:
    # Three VEC lines after the first frame do not use up the second frame's allowance of VEC lines.
    data = b"1\nc\nFe 0 0 0\nVEC1 1 0 0\nVEC2 0 1 0\nVEC3 0 0 1\n1\nc\nO 1 1 1\nVEC1 1 0 0\n"
    refs, end = _run(data)
    assert refs == [(1, 0, 46), (2, 46, 69)]
    assert end.frames == 2 and not end.dropped_tail


def test_a_fourth_vec_line_is_an_error_at_the_count_position() -> None:
    data = b"1\nc\nFe 0 0 0\nVEC1 1\nVEC2 1\nVEC3 1\nVEC1 1\n"
    assert _run(data) == (2, "frame 2 should start with an atom count")


def test_a_blank_line_ends_the_vec_lines_so_a_later_vec_is_an_error() -> None:
    data = b"1\nc\nFe 0 0 0\n\nVEC1 1\n"
    assert _run(data) == (2, "frame 2 should start with an atom count")


def test_an_extxyz_short_row_before_the_last_row_is_the_r_a_error() -> None:
    data = b"2\nc Properties=species:S:1:pos:R:3\nFe 0 0\nO 1 1 1\n"
    assert _run(data) == (1, "frame 1 has a row with 3 fields, but its comment line names 4 columns")


def test_a_cut_last_extxyz_frame_is_dropped_and_flagged() -> None:
    data = b"1\nc\nFe 0 0 0\n1\nc\nFe 0 0\n"
    refs, end = _run(data)
    assert refs == [(1, 0, 13)] and end.dropped_tail


def test_a_frame_cut_before_another_is_an_error_naming_it() -> None:
    data = b"2\nc\nFe 0 0 0\n1\nc\nO 1 1 1\n"
    assert _run(data) == (1, "frame 1 is cut short, but only the last frame may be")


def test_dump_fewer_fields_is_short_and_more_fields_is_the_error() -> None:
    head = (
        b"ITEM: TIMESTEP\n0\nITEM: NUMBER OF ATOMS\n2\nITEM: BOX BOUNDS pp pp pp\n0 4\n0 4\n0 4\nITEM: ATOMS id x y z\n"
    )
    # A short last row cuts the only frame, so no frame is complete.
    assert _run(head + b"1 1 1 1\n2 1 1\n") == (None, "no complete frame")
    assert _run(head + b"1 1 1 1 9\n2 1 1 1\n") == (
        1,
        "frame 1 has a row with 5 fields, but its ITEM: ATOMS names 4 columns",
    )


def test_dump_timestep_needs_an_unsigned_integer() -> None:
    assert _run(b"ITEM: TIMESTEP\n-1\n") == (1, "frame 1 has an ITEM: TIMESTEP block with no number")


def test_dump_frames_are_emitted_at_their_last_row_and_keep_their_timestep() -> None:
    frame = (
        b"ITEM: TIMESTEP\n7\nITEM: NUMBER OF ATOMS\n1\nITEM: BOX BOUNDS pp pp pp\n0 4\n0 4\n0 4\n"
        b"ITEM: ATOMS id x y z\n1 1 1 1\n"
    )
    scanner = create_scanner("d")
    [ref] = scanner.push(frame) + scanner.finish()
    assert ref.timestep == 7 and ref.end == len(frame)


def test_xdatcar_fixed_cell_frames_take_the_governing_header() -> None:
    data = (
        XDATCAR_HEADER
        + "Direct configuration=     1\n0.1 0.1 0.1\n0.3 0.3 0.3\n"
        + "Direct configuration=     2\n0.2 0.2 0.2\n0.4 0.4 0.4\n"
    ).encode()
    scanner = create_scanner("x")
    refs = scanner.push(data) + scanner.finish()
    assert [ref.number for ref in refs] == [1, 2]
    assert refs[1].header == refs[0].header
    assert refs[1].start == data.index(b"Direct configuration=     2")


def test_a_cut_xdatcar_tail_is_dropped() -> None:
    data = (XDATCAR_HEADER + "Direct configuration=     1\n0.1 0.1 0.1\n0.3 0.3 0.3\n" + XDATCAR_HEADER[:8]).encode()
    scanner = create_scanner("x")
    refs = scanner.push(data) + scanner.finish()
    assert len(refs) == 1 and scanner.end.dropped_tail


# Canonical text


def test_an_xdatcar_short_row_before_another_row_names_the_three_field_minimum() -> None:
    data = XDATCAR_HEADER.encode() + b"Direct configuration= 1\n0.5 0.5\n0.5 0.5 0.5\n"
    assert _run(data) == (1, "frame 1 has a row with 2 fields, but each row has 3 fields")


def test_a_blank_title_after_leading_blank_lines_is_the_header() -> None:
    data = b"\n\n\n1.0\n  4.0 0.0 0.0\n  0.0 4.0 0.0\n  0.0 0.0 4.0\nFe\n1\nDirect configuration=     1\n0.5 0.5 0.5\n"
    assert sniff_row(data) == "xdatcar"
    refs, end = _run(data)
    assert refs == [(1, 2, 94)] and not end.dropped_tail


@pytest.mark.parametrize(
    ("block", "data"),
    [
        (
            "ATOMS",
            b"ITEM: TIMESTEP\n0\nITEM: NUMBER OF ATOMS\n2\nITEM: BOX BOUNDS pp pp pp\n0 4\n0 4\n0 4\n"
            b"ITEM: ATOMS id type x y z\n0\nITEM: ATOMS id type x y z\n",
        ),
        (
            "NUMBER OF ATOMS",
            b"ITEM: TIMESTEP\n0\nITEM: NUMBER OF ATOMS\n2\nITEM: NUMBER OF ATOMS\n",
        ),
        (
            "BOX BOUNDS",
            b"ITEM: TIMESTEP\n0\nITEM: BOX BOUNDS pp pp pp\n0 4\n0 4\n0 4\nITEM: BOX BOUNDS pp pp pp\n",
        ),
    ],
)
def test_a_second_block_of_one_kind_in_a_frame_is_an_error_naming_it(block: str, data: bytes) -> None:
    assert _run(data) == (1, f"frame 1 has a second ITEM: {block} block")


def test_an_unreadable_extxyz_properties_on_the_last_line_is_a_cut_tail() -> None:
    data = b'1\nLattice="4 0 0 0 4 0 0 0 4" Properties=species:S:'
    assert _run(data) == (None, "no complete frame")


def test_an_unreadable_extxyz_properties_before_more_lines_is_an_error_naming_the_frame() -> None:
    data = b"1\nc\nFe 0 0 0\n1\nc Properties=species:S:\nO 1 1 1\n"
    assert _run(data) == (2, "frame 2's Properties cannot be read")


def test_invalid_utf8_in_a_title_is_read_as_the_replacement_character() -> None:
    body = (
        b"1.0\n  4.0 0.0 0.0\n  0.0 4.0 0.0\n  0.0 0.0 4.0\nFe O\n1 1\n"
        b"Direct configuration=     1\n0.5 0.5 0.5\n0.5 0.5 0.5\n"
    )
    assert first_complete_frame(b"\xef\n" + body, "f").text == "�\n" + body.decode()


def test_an_unterminated_vec_prefix_after_frame_one_keeps_frame_one_and_sets_the_drop() -> None:
    # Frame 1 is complete at its last row; the cut "V" is no part of it (README, Decided 24).
    data = b'1\nLattice="4 0 0 0 4 0 0 0 4" Properties=species:S:1:pos:R:3 pbc="T T T"\nFe 0 0 0\nV'
    refs, end = _run(data)
    assert refs == [(1, 0, 82)] and end.dropped_tail


def test_an_unterminated_line_after_a_dump_frame_begins_a_cut_frame_with_its_own_blocks() -> None:
    # "IT" may be the start of an ITEM line: it begins a frame, cut, and that frame's blocks are read from its start.
    data = (
        b"ITEM: TIMESTEP\n0\nITEM: NUMBER OF ATOMS\n1\nITEM: BOX BOUNDS pp pp pp\n0 4\n0 4\n0 4\n"
        b"ITEM: ATOMS id x y z\n1 0 0 0\nIT"
    )
    refs, end = _run(data)
    assert [ref[0] for ref in refs] == [1] and end.dropped_tail


def test_an_unterminated_configuration_line_in_row_position_is_the_cut_tail() -> None:
    # Frame 2 has one row of its two. The next configuration line runs to the end of the file: it is never an atom row,
    # and frame 2 is the cut tail (README, Decided 25).
    data = (
        b"t\n1.0\n4 0 0\n0 4 0\n0 0 4\nFe O\n0 2\nDirect configuration=     1\n0.5 0.5 0.5\n0.5 0.5 0.5\n"
        b"Direct configuration=     2\n0.5 0.5 0.5\nDirect configuration="
    )
    refs, end = _run(data)
    assert [ref[0] for ref in refs] == [1] and end.dropped_tail


def test_a_count_too_long_for_int_saturates_and_its_frame_never_completes() -> None:
    # Frame 2's counts line has 5000 digits: no int() of it, and no frame has that many rows (README, S3).
    frame = b"t\n1.0\n4 0 0\n0 4 0\n0 0 4\nFe O\n"
    data = (
        frame
        + b"1 1\nDirect configuration=     1\n0.5 0.5 0.5\n0.5 0.5 0.5\n"
        + frame
        + b"9" * 5000
        + b"\nDirect configuration=     2\n0.5 0.5 0.5\n"
    )
    refs, end = _run(data)
    assert [ref[0] for ref in refs] == [1] and end.dropped_tail


def test_a_header_range_runs_through_the_terminator_of_its_counts_line() -> None:
    data = b"t\n1.0\n4 0 0\n0 4 0\n0 0 4\nFe O\n1 1\nDirect configuration=     1\n0.5 0.5 0.5\n0.5 0.5 0.5\n"
    (ref,) = _whole("f", data)
    assert (ref.header.start, ref.header.end) == (0, data.index(b"Direct"))


@pytest.mark.parametrize("name, data", CLIPPED_TAILS, ids=[name for name, _ in CLIPPED_TAILS])
def test_a_clipped_line_raises_nothing_and_drops_the_tail(name: str, data: bytes) -> None:
    refs, end = _run(data)
    assert [ref[0] for ref in refs] == [1] and end.dropped_tail


def test_an_unterminated_blank_line_after_a_complete_xdatcar_frame_cuts_nothing() -> None:
    data = XDATCAR_HEADER.encode() + b"Direct configuration=     1\n0.5 0.5 0.5\n0.5 0.5 0.5\n" + b" "
    refs, end = _run(data)
    assert refs == [(1, 0, len(data) - 1)] and not end.dropped_tail


def test_the_dump_text_drops_blank_lines_and_keeps_content() -> None:
    data = (
        b"ITEM: TIMESTEP\n\n0\n  ITEM: NUMBER OF ATOMS\n1\nITEM: BOX BOUNDS pp pp pp\n0 4\n0 4\n0 4\n"
        b"ITEM: ATOMS id x y z\n1 1 1 1\n"
    )
    assert first_complete_frame(data, "d").text == data.replace(b"\n\n", b"\n").decode()


def test_the_extxyz_comment_line_is_kept_even_when_blank() -> None:
    data = b"1\n\nFe 0 0 0\n"
    assert first_complete_frame(data, "e").text == "1\n\nFe 0 0 0\n"


def test_the_xdatcar_title_is_kept_even_when_blank() -> None:
    data = (
        "\n"
        + XDATCAR_HEADER[XDATCAR_HEADER.index("\n") + 1 :]
        + "Direct configuration=     1\n0.1 0.1 0.1\n0.3 0.3 0.3\n"
    ).encode()
    assert first_complete_frame(data, "x").text.startswith("\n1.0\n")


# Cursor


def test_resuming_from_a_cursor_gives_the_refs_of_the_unbroken_read() -> None:
    data = b"1\nc\nFe 0 0 0\n1\nc\nO 1 1 1\n1\nc\nH 2 2 2\n"
    whole = _whole("e", data)
    first = create_scanner("e")
    head = first.push(data[:14])
    resumed = create_scanner("e", first.cursor)
    rest = resumed.push(data[first.cursor.offset :]) + resumed.finish()
    assert [r.number for r in head + rest] == [r.number for r in whole]
    assert [(r.start, r.end) for r in head + rest] == [(r.start, r.end) for r in whole]


def test_the_cursor_offset_is_the_first_line_not_yet_processed() -> None:
    scanner = create_scanner("e")
    # Nine lines decide the format (sniffing holds 8 lines after the first). extxyz has no lookahead, so each line that
    # is complete is processed as it arrives: the second frame is open and every line is processed.
    scanner.push(b"1\nc\nFe 0 0 0\n1\nc\n\n\n\n\n")
    assert scanner.cursor.row == "extxyz"
    assert scanner.cursor.offset == 21 and scanner.cursor.frames == 2


def test_frame_text_of_a_crlf_extxyz_frame_drops_the_terminators() -> None:
    data = b"1\r\nc\r\nFe 0 0 0\r\n"
    [ref] = _whole("e", data)
    assert frame_text("extxyz", data[ref.start : ref.end], ref, None) == "1\nc\nFe 0 0 0\n"


# An unterminated last line (T1): a cut line. The frame it belongs to is a cut tail, unless it is the file's only frame.

AUDIT_E = b'1\nLattice="4 0 0 0 4 0 0 0 4"\nFe 0 0 0\n'
AUDIT_V = b"Fe\n1.0\n4 0 0\n0 4 0\n0 0 4\nFe\n1\nDirect configuration=     1\n0.1 0.2 0.3\n"


def _dump_frame(atoms: int, timestep: int) -> bytes:
    return (
        f"ITEM: TIMESTEP\n{timestep}\nITEM: NUMBER OF ATOMS\n{atoms}\n"
        "ITEM: BOX BOUNDS pp pp pp\n0 4\n0 4\n0 4\nITEM: ATOMS id type x y z\n"
    ).encode()


def _dump_row(index: int) -> bytes:
    return f"{index} 1 0 0 0\n".encode()


@pytest.mark.parametrize(
    "data",
    [
        AUDIT_V + b"Direct config",
        AUDIT_V + b"Fe\n1.0\n4 0",
        _dump_frame(1, 0) + _dump_row(1) + b"ITEM: TIMEST",
        AUDIT_E + AUDIT_E.replace(b"Fe 0 0 0\n", b"Fe 0 0 -"),
        AUDIT_E + AUDIT_E[:-1],
    ],
)
def test_an_unterminated_last_line_cuts_its_frame_and_flags_the_tail(data: bytes) -> None:
    refs, end = _run(data)
    assert [ref[0] for ref in refs] == [1]
    assert end.frames == 1 and end.dropped_tail


@pytest.mark.parametrize(
    "data",
    [
        AUDIT_E[:-1],
        AUDIT_V[:-1],
        _dump_frame(1, 0) + _dump_row(1)[:-1],
    ],
)
def test_a_file_whose_only_frame_ends_unterminated_is_read(data: bytes) -> None:
    refs, end = _run(data)
    assert [ref[0] for ref in refs] == [1]
    assert end.frames == 1 and not end.dropped_tail


# The bounded window (T2): the driver holds a line only until its machine's window is there, also at the final push.


def _largest_held(monkeypatch: pytest.MonkeyPatch, scanner, data: bytes, final: bool) -> int:
    """The most lines the driver holds at once while it takes `data`."""
    largest = 0
    take = scanner._take

    def counting_take(line, *args) -> None:
        nonlocal largest
        take(line, *args)
        largest = max(largest, len(scanner._held))

    monkeypatch.setattr(scanner, "_take", counting_take)
    try:
        scanner.push(data)
        if final:
            scanner.finish()
    except FrameError:
        pass  # a file with no frame still has its window measured
    return largest


# While the format is undecided the sniff holds its tail of up to TAIL_LINES lines (9); a step then holds its window
# and one line more at most.
WINDOW_BOUND = 10


def test_a_final_push_holds_a_bounded_window_of_lines(monkeypatch: pytest.MonkeyPatch) -> None:
    data = b"1\nc\nFe 0 0 0\n" * 10_000
    assert _largest_held(monkeypatch, create_scanner("e"), data, final=True) <= WINDOW_BOUND


def test_leading_blank_lines_before_a_format_is_known_hold_one_line(monkeypatch: pytest.MonkeyPatch) -> None:
    assert _largest_held(monkeypatch, create_scanner("e"), b"\n" * 10_000, final=False) <= 1
    assert _largest_held(monkeypatch, create_scanner("e"), b"\n" * 10_000, final=True) <= 1


def test_a_saved_dump_cursor_still_resumes_after_the_scanner_finishes_the_frame() -> None:
    # T3: the cursor is a snapshot at its offset. Finishing the scanner must not change the rows it counted.
    data = _dump_frame(50, 0) + b"".join(_dump_row(index) for index in range(1, 51))
    through_row_46 = data.index(_dump_row(46)) + len(_dump_row(46))
    scanner = create_scanner("d")
    scanner.push(data[:through_row_46])
    saved = scanner.cursor
    whole = scanner.push(data[through_row_46:]) + scanner.finish()
    resumed = create_scanner("d", saved)
    rest = resumed.push(data[saved.offset :]) + resumed.finish()
    assert [(ref.start, ref.end) for ref in rest] == [(ref.start, ref.end) for ref in whole]
    assert resumed.end.frames == 1


def test_a_cut_middle_frame_is_an_error_as_soon_as_the_deciding_line_is_complete() -> None:
    # T4: the dump machine has no lookahead, so the complete line "ITEM: TIMESTEP" decides the error now, not at the
    # next line or at the final push.
    data = _dump_frame(3, 0) + _dump_row(1) + b"ITEM: TIMESTEP\n"
    with pytest.raises(FrameError, match="frame 1 is cut short, but only the last frame may be"):
        create_scanner("d").push(data)


# The extended XYZ comment (T6): Properties is a top-level key of one key=value tokenizer, shared by framing, the
# species lookup and the reader handoff.


@pytest.mark.parametrize(
    "comment",
    [
        b"Properties=species:S:1:pos:R:3",
        b"Properties='species:S:1:pos:R:3'",
        b'Properties="species:S:1:pos:R:3"',
    ],
)
def test_properties_may_be_bare_or_quoted_as_ase_writes_it(comment: bytes) -> None:
    assert properties_names(comment) == ["species", "S", "1", "pos", "R", "3"]


def test_a_properties_text_inside_another_value_is_not_the_properties_key() -> None:
    comment = b'note="seen Properties=old:R:99 in input" Properties=species:S:1:pos:R:3'
    assert properties_names(comment) == ["species", "S", "1", "pos", "R", "3"]


def test_an_escaped_quote_does_not_end_a_quoted_value() -> None:
    comment = b'note="say \\"hi\\" Properties=x:y:z" Properties=species:S:1:pos:R:3'
    assert properties_names(comment) == ["species", "S", "1", "pos", "R", "3"]


def test_a_comment_with_no_top_level_properties_has_none() -> None:
    assert properties_names(b'note="Properties=species:S:1:pos:R:3"') is None


def test_a_fake_properties_in_a_value_does_not_drop_the_next_frame() -> None:
    data = AUDIT_E + b'1\nnote="seen Properties=old:R:99 in input" Properties=species:S:1:pos:R:3\nFe 0 0 0\n'
    refs, end = _run(data)
    assert [ref[0] for ref in refs] == [1, 2] and not end.dropped_tail


def test_an_ase_quoted_properties_frames_its_rows() -> None:
    data = b"1\nProperties='species:S:1:pos:R:3'\nFe 0 0 0\n"
    refs, end = _run(data)
    assert refs == [(1, 0, len(data))] and end.frames == 1


# The VEC lines (S2, T7): matched after leading blanks, an incomplete one does not complete the frame, and the reader
# handoff keeps them, since they are the cell.

AUDIT_VEC = b"1\n\nFe 0 0 0\nVEC1 4 0 0\nVEC2 0 4 0\nVEC3 0 0 4\n"


def test_a_vec_line_indented_by_spaces_or_tabs_belongs_to_its_frame() -> None:
    data = b"1\n\nFe 0 0 0\n  VEC1 4 0 0\n\tVEC2 0 4 0\nVEC3 0 0 4\n"
    refs, end = _run(data)
    assert refs == [(1, 0, len(data))] and not end.dropped_tail


def test_a_vec_line_cut_before_its_last_number_extends_frame_one() -> None:
    # In frame 1 an unterminated VEC line extends the frame as usual, cut or not (README, Decided 24).
    data = b"1\n\nFe 0 0 0\nVEC1 4 0 0\nVEC2 0 4 0\nVEC3 0"
    refs, end = _run(data)
    assert refs == [(1, 0, len(data))] and not end.dropped_tail


def test_the_reader_handoff_keeps_the_vec_lines_as_the_cell() -> None:
    assert first_frame(AUDIT_VEC, "v") == AUDIT_VEC.decode()


@pytest.mark.parametrize("reader", ["ase", "fastatoms"])
def test_a_vec_cell_reaches_the_reader_backends(reader: str, tmp_path: Path) -> None:
    if problem(reader) is not None:
        pytest.skip(problem(reader))
    path = tmp_path / "vec.xyz"
    path.write_bytes(AUDIT_VEC)
    assert READERS[reader].read(path, {}).lattice == ((4.0, 0.0, 0.0), (0.0, 4.0, 0.0), (0.0, 0.0, 4.0))


def test_the_ase_reader_takes_a_fortran_d_exponent_in_an_xdatcar_scale_and_cell(tmp_path: Path) -> None:
    # T8: S3 reads 1.0D0 as the scale; the ASE adapter hands ASE the E form, so ASE reads the same frame.
    path = tmp_path / "XDATCAR"
    data = XDATCAR_HEADER.replace("1.0\n", "1.0D0\n") + "Direct configuration=     1\n0.5 0.5 0.5\n0.2 0.2 0.2\n"
    path.write_bytes(data.encode())
    assert READERS["ase"].read(path, {}).lattice == ((4.0, 0.0, 0.0), (0.0, 4.0, 0.0), (0.0, 0.0, 4.0))


def test_a_cut_line_after_three_vec_lines_is_at_the_count_position() -> None:
    # The frame's three VEC lines are used up, so a cut V is no VEC tail. At the count position it is a clipped line,
    # which decides nothing (README, Decided 24): frame 1 is read and the tail is dropped.
    data = b"1\n\nFe 0 0 0\nVEC1 1\nVEC2 1\nVEC3 1\nV"
    refs, end = _run(data)
    assert [ref[0] for ref in refs] == [1] and end.dropped_tail
