"""The TypeScript frame scanner (web/src/scan): the machines on the three hand-written examples
(tests/fixtures/reader-contract/*/scan.expect.json), the split properties on every reader-contract input, and the
line rule, the classifiers and the cut policy on small synthetic texts. Run in node through tests/viewer_bundle.py."""

from __future__ import annotations

import base64
import json
from pathlib import Path

import pytest

from scan_clipped import CLIPPED_TAILS
from viewer_bundle import available, node_json

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")

FIXTURES = Path(__file__).parent / "fixtures" / "reader-contract"
NOT_INPUTS = {"expected.json", "scan.expect.json", "README.md", "SCAN-FORMAT.md"}


def _inputs() -> list[Path]:
    return sorted(p for case in FIXTURES.iterdir() if case.is_dir() for p in case.iterdir() if p.name not in NOT_INPUTS)


INPUTS = _inputs()


def _job(name: str, data: bytes, **extra: object) -> dict[str, object]:
    return {"name": name, "base64": base64.b64encode(data).decode(), **extra}


def _scan_all(jobs: list[dict[str, object]]) -> list[dict[str, object]]:
    return node_json("const result = args[0].map((job) => viewer.scanJob(job));", jobs)


def _scan(name: str, data: bytes, **extra: object) -> dict[str, object]:
    return _scan_all([_job(name, data, **extra)])[0]


def _frames(result: dict[str, object]) -> list[dict[str, object]]:
    assert "frames" in result, result
    return result["frames"]  # type: ignore[return-value]


# ---- The three hand-written examples (scan.expect.json) ----


@pytest.mark.parametrize(
    "case",
    ["R3-dump-frames-vary", "R19-xdatcar-variable-cell", "R24-extxyz-cut-last-row"],
)
def test_the_hand_written_examples_match_their_expectation(case: str) -> None:
    folder = FIXTURES / case
    expect = json.loads((folder / "scan.expect.json").read_text(encoding="utf-8"))
    (data_file,) = [p for p in folder.iterdir() if p.name not in NOT_INPUTS]
    result = _scan(data_file.name, data_file.read_bytes())
    assert result["droppedTail"] == expect["droppedTail"]
    got = [{k: f[k] for k in ("number", "timestep", "start", "end", "canonical")} for f in _frames(result)]
    assert got == expect["frames"]


# ---- The split properties on every reader-contract input ----


@pytest.mark.parametrize("path", INPUTS, ids=lambda p: f"{p.parent.name}/{p.name}")
def test_every_two_part_split_gives_the_same_frames(path: Path) -> None:
    data = path.read_bytes()
    whole = _scan(path.name, data)
    jobs = [_job(path.name, data, splits=[k]) for k in range(1, len(data))]
    for split in _scan_all(jobs):
        assert split == whole


@pytest.mark.parametrize("path", INPUTS, ids=lambda p: f"{p.parent.name}/{p.name}")
def test_one_byte_pushes_give_the_same_frames(path: Path) -> None:
    data = path.read_bytes()
    whole = _scan(path.name, data)
    assert _scan(path.name, data, splits=list(range(1, len(data)))) == whole


@pytest.mark.parametrize("path", INPUTS, ids=lambda p: f"{p.parent.name}/{p.name}")
def test_a_resumed_scanner_gives_the_rest_of_the_frames(path: Path) -> None:
    data = path.read_bytes()
    whole = _scan(path.name, data)
    jobs = [_job(path.name, data, resume=k) for k in range(len(data) + 1)]
    for resumed in _scan_all(jobs):
        resumed.pop("cursorOffset", None)
        assert resumed == whole


# ---- The line rule ----


def _lines(text: bytes, final: bool = True) -> list[list[int]]:
    jobs = [{"text": base64.b64encode(text).decode(), "final": final}]
    return node_json(
        "const result = args[0].map((job) => viewer.splitLines("
        "new Uint8Array(Buffer.from(job.text, 'base64')), 0, job.final)"
        ".map((line) => [line.start, line.end, line.next]));",
        jobs,
    )[0]


def test_lf_crlf_and_lone_cr_end_lines() -> None:
    assert _lines(b"ab\ncd\r\nef\rgh") == [[0, 2, 3], [3, 5, 7], [7, 9, 10], [10, 12, 12]]


def test_a_cr_at_the_end_waits_unless_final() -> None:
    assert _lines(b"ab\r", final=False) == []
    assert _lines(b"ab\r", final=True) == [[0, 2, 3]]


def test_an_unterminated_last_line_counts_only_at_final() -> None:
    assert _lines(b"ab\ncd", final=False) == [[0, 2, 3]]
    assert _lines(b"ab\ncd", final=True) == [[0, 2, 3], [3, 5, 5]]


# ---- Classifiers ----


def test_fields_split_on_space_and_tab_only() -> None:
    # \v is not a separator (S5): a, b, c, the vertical tab and d. A blank line (terminated: an unterminated blank last
    # line is no line, Decided 27) has none.
    result = node_json(
        "const result = args[0].map((t) => viewer.fieldCount("
        "viewer.splitLines(new Uint8Array(Buffer.from(t, 'base64')), 0, true)[0]));",
        [base64.b64encode(b" a\tb  c \x0b d").decode(), base64.b64encode(b"   \n").decode()],
    )
    assert result == [5, 0]


def test_a_dump_block_is_matched_on_whole_tokens() -> None:
    text = "ITEM: TIME\n"
    result = node_json(
        "const line = viewer.splitLines(new Uint8Array(Buffer.from(args[0], 'base64')), 0, true)[0];"
        "const result = viewer.dumpHeader(line);",
        base64.b64encode(text.encode()).decode(),
    )
    assert result == {"block": "TIME", "columns": []}


# ---- The cut policy and the errors ----

LEAD = b"ITEM: TIME\n5\nITEM: UNITS\nmetal\n"


def _dump(step: int, rows: list[str], atoms: int) -> bytes:
    body = "".join(f"{row}\n" for row in rows)
    return (
        f"ITEM: TIMESTEP\n{step}\nITEM: NUMBER OF ATOMS\n{atoms}\nITEM: BOX BOUNDS pp pp pp\n0 4\n0 4\n0 4\n"
        f"ITEM: ATOMS id type x y z\n{body}"
    ).encode()


def test_a_cut_middle_dump_frame_names_its_frame() -> None:
    data = _dump(0, ["1 1 1 1 1"], 2) + _dump(1, ["1 1 1 1 1"], 1)
    assert _scan("d.dump", data) == {
        "error": {"frame": 1, "text": "frame 1 is cut short, but only the last frame may be"}
    }


def test_a_dump_row_with_more_fields_is_the_row_error_even_as_the_last_row() -> None:
    data = _dump(0, ["1 1 1 1 1 9"], 1)
    assert _scan("d.dump", data) == {
        "error": {"frame": 1, "text": "frame 1 has a row with 6 fields, but its ITEM: ATOMS names 5 columns"}
    }


def test_a_dump_row_with_fewer_fields_as_the_last_row_is_cut() -> None:
    data = _dump(0, ["1 1 1 1 1"], 1) + _dump(1, ["1 1 1 1"], 1)
    assert _scan("d.dump", data)["droppedTail"] is True


HEAD = "ITEM: TIMESTEP\n0\nITEM: NUMBER OF ATOMS\n2\nITEM: BOX BOUNDS pp pp pp\n0 4\n0 4\n0 4\n"


@pytest.mark.parametrize(
    ("text", "block"),
    [
        (HEAD + "ITEM: NUMBER OF ATOMS\n2\n", "NUMBER OF ATOMS"),
        (HEAD + "ITEM: BOX BOUNDS pp pp pp\n0 4\n0 4\n0 4\n", "BOX BOUNDS"),
        (HEAD + "ITEM: ATOMS id x y z\n1 0 0 0\nITEM: ATOMS id x y z\n", "ATOMS"),
    ],
)
def test_a_repeated_dump_block_in_one_frame_is_an_error(text: str, block: str) -> None:
    # g: NUMBER OF ATOMS, BOX BOUNDS and ATOMS are held once per frame; the repeat names its block.
    result = _scan("d.dump", text.encode())
    assert result == {"error": {"frame": 1, "text": f"frame 1 has a second ITEM: {block} block"}}


def test_an_unreadable_extxyz_properties_is_an_error_unless_it_ends_the_bytes() -> None:
    # h: a Properties width that is not an integer. A line after its comment decides it: an error; at the end of the
    # bytes the frame is a cut tail.
    bad = b'Lattice="4 0 0 0 4 0 0 0 4" Properties=species:S:1:pos:R:x'
    frame = b"1\nc\nFe 1 2 2\n"
    error = {"error": {"frame": 1, "text": "frame 1's Properties cannot be read"}}
    assert _scan("s.xyz", b"1\n" + bad + b"\nFe 1 2 2\n") == error
    cut = _scan("s.xyz", frame + b"1\n" + bad)
    assert cut["droppedTail"] is True
    assert [f["end"] for f in _frames(cut)] == [len(frame)]


def test_an_extxyz_vec_line_after_the_rows_belongs_to_the_frame() -> None:
    text = b'1\nLattice="4 0 0 0 4 0 0 0 4" Properties=species:S:1:pos:R:3\nFe 1 2 2\nVEC1 1 0 0\n2\nc\nO 2 2 2\n'
    result = _scan("s.xyz", text)
    frames = _frames(result)
    # The frame ends after its VEC1 line; the second frame (2 atoms declared, one row) is cut and dropped.
    assert len(frames) == 1
    assert frames[0]["end"] == text.index(b"2\nc")
    assert (
        frames[0]["canonical"]
        == '1\nLattice="4 0 0 0 4 0 0 0 4" Properties=species:S:1:pos:R:3\nFe 1 2 2\nVEC1 1 0 0\n'
    )
    assert result["droppedTail"] is True


def test_an_extxyz_fourth_vec_line_is_an_error() -> None:
    text = b"1\nc\nFe 1 2 2\nVEC1\nVEC2\nVEC3\nVEC1\n"
    result = _scan("s.xyz", text)
    assert result == {"error": {"frame": 2, "text": "frame 2 should start with an atom count"}}


def test_a_file_with_no_complete_frame_is_an_error() -> None:
    data = b"2\nc\nFe 1 2 2\n"
    assert _scan("s.xyz", data) == {"error": {"frame": None, "text": "no complete frame"}}


def test_a_xdatcar_configuration_line_needs_its_equals_sign() -> None:
    header = b"Fe O\n1.0\n4 0 0\n0 4 0\n0 0 4\nFe O\n1 1\n"
    # Not a header, so the text is not a multi-frame row: no complete frame (README, Decided 9).
    no_frame = {"error": {"frame": None, "text": "no complete frame"}}
    assert _scan("X", header + b"Direct configuration 1\n0 0 0\n0 0 0\n") == no_frame
    assert _scan("X", header + b"Direct configuration= 1\n0 0 0\n0 0 0\n")["droppedTail"] is False


def test_a_bom_inside_the_file_is_kept_in_its_line() -> None:
    # Only the file's first bytes can be a BOM (the driver skips it); a BOM at the start of a later line is text (T9).
    data = b"1\n\xef\xbb\xbfnote\nFe 0 0 0\n"
    assert _frames(_scan("b.xyz", data))[0]["canonical"] == "1\n﻿note\nFe 0 0 0\n"


def test_a_push_keeps_no_view_of_the_callers_bytes() -> None:
    # T2: a consumed or inactive line record holds no view of the bytes the caller pushed (only the carried copy of the
    # unprocessed bytes, which is empty after a complete final push).
    data = _dump(0, ["1 1 1 1 1", "2 1 1 1 1"], 2)
    slots = node_json(
        "const bytes = new Uint8Array(Buffer.from(args[0], 'base64'));"
        "const scanner = viewer.createScanner('d.dump');"
        "scanner.push(bytes, true);"
        "const result = scanner.ring.map((slot) => slot.data.length);",
        base64.b64encode(data).decode(),
    )
    assert slots == [0] * len(slots)


def test_a_complete_line_that_decides_an_error_is_decided_at_once() -> None:
    # T4: a dump machine has no lookahead, so the cut-middle error of the TIMESTEP line is raised by the push that holds
    # the line, not by a later line (the extra-line wait is for decisions that need lookahead).
    data = _dump(0, ["1 1 1 1 1"], 2) + b"ITEM: TIMESTEP\n"
    thrown = node_json(
        "const bytes = new Uint8Array(Buffer.from(args[0], 'base64'));"
        "const scanner = viewer.createScanner('d.dump');"
        "let text = null;"
        "try { scanner.push(bytes, false); } catch (error) { text = error.text; }"
        "const result = text;",
        base64.b64encode(data).decode(),
    )
    assert thrown == "frame 1 is cut short, but only the last frame may be"


def test_the_row_skip_path_consumes_the_rows_of_ordinary_pushes() -> None:
    # T5: the dump's row-skip path takes the plain rows of a whole push, and of the second push of a split scan.
    # Sniffing queues the first row with the header, so the line path decides row 1; the skip then takes rows 2 to 49
    # (row 50, the last declared row, is the line path's).
    data = _dump(0, [f"{i} 1 0 0 0" for i in range(1, 51)], 50)
    cut = len(data) // 2
    skipped = node_json(
        "const machine = viewer.dumpMachine; const plain = machine.rows; let rows = 0;"
        "machine.rows = (state, bytes, at, final) => {"
        "  const run = plain(state, bytes, at, final);"
        "  if (state.kind === 'ATOMS') rows += run.state.frame.atoms.rows - state.frame.atoms.rows;"
        "  return run;"
        "};"
        "const bytes = new Uint8Array(Buffer.from(args[0], 'base64'));"
        "viewer.createScanner('d.dump').push(bytes, true);"
        "const whole = rows; rows = 0;"
        "const scanner = viewer.createScanner('d.dump');"
        "scanner.push(bytes.subarray(0, args[1]), false);"
        "scanner.push(bytes.subarray(args[1]), true);"
        "const result = [whole, rows];",
        base64.b64encode(data).decode(),
        cut,
    )
    whole, split = skipped
    assert whole == 48
    assert split > 0


@pytest.mark.parametrize(
    ("comment", "value"),
    [
        ('Lattice="4 0 0" Properties=species:S:1:pos:R:3', "species:S:1:pos:R:3"),
        ("note='Properties=x' Properties='a:S:1'", "a:S:1"),
        ("{q y} Properties=z", "z"),
        ("x=[1 Properties=no] Properties=b", "b"),
        ('x="a\\"Properties=no" Properties=c', "c"),
        ("myProperties=no", None),
        ("Properties", None),
    ],
)
def test_the_comment_key_value_pairs_are_read_at_top_level(comment: str, value: str | None) -> None:
    # T6: one tokenizer for the comment: top-level keys only; quoted, bracketed and bare values.
    result = node_json(
        "const result = args[0].map((text) => viewer.commentValue(text, 'Properties'));",
        [comment],
    )
    assert result == [value]


def test_a_header_range_runs_through_the_terminator_of_its_counts_line() -> None:
    # The header is the title through its counts line, the counts line's terminator included (README, XDATCAR).
    data = b"t\n1.0\n4 0 0\n0 4 0\n0 0 4\nFe O\n1 1\nDirect configuration=     1\n0.5 0.5 0.5\n0.5 0.5 0.5\n"
    (frame,) = _frames(_scan("XDATCAR", data))
    assert frame["header"] == [0, data.index(b"Direct")]


@pytest.mark.parametrize("name, data", CLIPPED_TAILS, ids=[name for name, _ in CLIPPED_TAILS])
def test_a_clipped_line_raises_nothing_and_drops_the_tail(name: str, data: bytes) -> None:
    result = _scan(name, data)
    assert [frame["number"] for frame in _frames(result)] == [1] and result["droppedTail"]
