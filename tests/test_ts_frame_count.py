"""The streaming frame count (web/src/motion/frame-count.ts): the count a trajectory shows while its file is read. The
numbers are worked out beside each case. The byte share runs ahead of the parsing, so the share alone would move; the
bytes per frame do not.
"""

from __future__ import annotations

import pytest

from viewer_bundle import available, node_json

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")


def estimate(arrived: int, consumed: int | None, file_size: int, share: float) -> int:
    script = (
        "const result = estimateFrameCount({"
        f" arrived: {arrived}, consumed: {'null' if consumed is None else consumed},"
        f" fileSize: {file_size}, share: {share} }});"
    )
    return node_json(script)


def test_steady_when_the_byte_share_runs_ahead_of_the_frames() -> None:
    # A 1000-byte file of 10-byte frames. The read has taken 900 bytes (share 0.9), but the frames parsed so far end at
    # byte 500: 50 frames. Bytes per frame are 10, so the file holds 1000 / 10 = 100 frames. The share alone would say
    # 50 / 0.9, about 56.
    assert estimate(arrived=50, consumed=500, file_size=1000, share=0.9) == 100


def test_the_same_bytes_per_frame_later_gives_the_same_count() -> None:
    # 80 frames parsed, ending at byte 800: still 1000 / 10 = 100, with the share at 0.95.
    assert estimate(arrived=80, consumed=800, file_size=1000, share=0.95) == 100


def test_the_count_is_never_below_the_frames_here() -> None:
    # Inconsistent numbers (the parsed bytes say 6 frames for a 100-byte file that already gave 30): the frames here
    # stand.
    assert estimate(arrived=30, consumed=500, file_size=100, share=1.0) == 30


def test_a_gzip_file_uses_the_share_of_the_file_read() -> None:
    # No byte count to compare with the file's size: 50 frames at a share of 0.5 give 100.
    assert estimate(arrived=50, consumed=None, file_size=1000, share=0.5) == 100


def test_no_frames_gives_no_count() -> None:
    assert estimate(arrived=0, consumed=0, file_size=1000, share=0.0) == 0
