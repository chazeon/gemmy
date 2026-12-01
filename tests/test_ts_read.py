"""The page's trajectory read (web/src/trajectory/read-job.ts), run in node through tests/ts_bundle.py: the messages a
read posts, each frame decoded once, a framing error that stops the slice reads, and a rebake's messages. The frames'
values are held to the reference read in test_ts_trajectory.py and test_ts_source.py. Skipped without node."""

from __future__ import annotations

import pytest

from trajectory_text import DUMP_OPTIONS, DUMP_SHUFFLED
from ts_bundle import available, run

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")

SMALL_BATCH = 90  # bytes: a batch of about one frame, so the batches, the window and the order are all exercised


def spy(text: str, options: dict, chunk: int = 1 << 20, batch: int = SMALL_BATCH, seekable: bool = True) -> dict:
    [result] = run([{"fn": "readSpy", "args": [text, options, chunk, batch, seekable]}])
    assert "ok" in result, result
    return result["ok"]


def test_a_read_posts_the_index_then_its_frames_then_done() -> None:
    result = spy(DUMP_SHUFFLED, DUMP_OPTIONS)
    assert result["kinds"][0] == "frames"  # frame 1 is in the first batch, which is posted before the index is final
    assert result["kinds"].count("index") == 1
    assert result["kinds"][-1] == "done"


def test_every_frame_is_decoded_once_however_the_file_is_cut() -> None:
    frames = len(DUMP_SHUFFLED.split("ITEM: TIMESTEP")) - 1
    for chunk, batch in [(1 << 20, 1 << 20), (7, SMALL_BATCH), (64, 1)]:
        result = spy(DUMP_SHUFFLED, DUMP_OPTIONS, chunk, batch)
        assert sorted(result["decoded"]) == list(range(1, frames + 1)), (chunk, batch, result["decoded"])


def test_a_framing_error_stops_the_slice_reads_at_once() -> None:
    # Frame 4 is cut short and frame 5 starts: the read stops at that line, and pulls no further slice.
    cut = "ITEM: TIMESTEP\n400\nITEM: NUMBER OF ATOMS\n3\n"
    text = DUMP_SHUFFLED + cut + "ITEM: TIMESTEP\n500\nITEM: NUMBER OF ATOMS\n3\n"
    result = spy(text, DUMP_OPTIONS, chunk=16, batch=SMALL_BATCH)
    assert result["error"] is not None and "frame 4 is cut short" in result["error"], result
    assert result["kinds"][-1] == "error"
    assert result["pulled"] == result["pulledAtError"]
    assert result["pulled"] < -(-len(text) // 16)


def test_a_read_that_fails_posts_one_error_and_no_done() -> None:
    result = spy(DUMP_SHUFFLED.replace("1 1 0.9 0.5 0.5", "1 1 0.9 0.5"), DUMP_OPTIONS)
    assert result["kinds"].count("error") == 1
    assert "done" not in result["kinds"]


def test_a_rebake_posts_no_frame_batch_and_no_index() -> None:
    [result] = run([{"fn": "postedKinds", "args": [DUMP_SHUFFLED, DUMP_OPTIONS, "rebake"]}])
    assert "ok" in result, result
    assert "frames" not in result["ok"] and "index" not in result["ok"]
    assert result["ok"][-1] == "done"


def _xdatcar(frames: int, header: str = "Fe\n") -> str:
    head = header + "1.0\n4.0 0.0 0.0\n0.0 4.0 0.0\n0.0 0.0 4.0\nFe\n1\n"
    return head + "".join(f"Direct configuration=     {k}\n0.{k} 0.5 0.5\n" for k in range(1, frames + 1))


@pytest.mark.parametrize("seekable", [True, False], ids=["plain", "gzip"])
def test_a_fixed_cell_xdatcar_reads_every_frame_plain_or_gzip(seekable: bool) -> None:
    # A gzip file is read once, through a window that the batches release: frame 1's header governs every later frame,
    # so its bytes must outlive the batches that release them.
    result = spy(_xdatcar(6), {"fileName": "XDATCAR"}, chunk=16, seekable=seekable)
    assert result["error"] is None, result
    assert sorted(result["decoded"]) == list(range(1, 7))


def test_a_gzip_xdatcar_whose_header_changes_reads_every_frame() -> None:
    # Frames 4 and 5 are governed by the second header (the latest header, R-g), frames 2 and 3 by the first.
    text = _xdatcar(3) + _xdatcar(2, header="Fe again\n").replace("=     1\n", "=     4\n").replace(
        "=     2\n", "=     5\n"
    )
    result = spy(text, {"fileName": "XDATCAR"}, chunk=16, seekable=False)
    assert result["error"] is None, result
    assert sorted(result["decoded"]) == list(range(1, 6))
