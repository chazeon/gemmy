"""The page's byte source (web/src/bytes/source.ts): a gzip file is read the same way on every path, and a truncated one
fails with one message. A plain file is sliced. Run in node through tests/ts_bundle.py; skipped without node."""

from __future__ import annotations

import base64
import gzip

import pytest

from ts_bundle import available, run

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")

TEXT = "".join(f"line {k} with some words in it\n" for k in range(400))
GZIP_FAILED = "The gzip data could not be read"


def encoded(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def truncated(data: bytes) -> bytes:
    # The gzip stream cut before its trailer: the decompressor fails at the cut.
    return data[: len(data) - 20]


def test_a_gzip_file_reads_to_its_text_on_every_path() -> None:
    raw = encoded(gzip.compress(TEXT.encode()))
    [whole, head, shape] = run(
        [
            {"fn": "gzipWholeText", "args": [raw]},
            {"fn": "gzipHeadText", "args": [raw, len(TEXT) * 2]},
            {"fn": "sourceShape", "args": [raw]},
        ]
    )
    assert whole["ok"] == TEXT
    assert head["ok"] == TEXT
    assert shape["ok"] == {"seekable": False, "streamed": len(TEXT.encode())}


def test_a_truncated_gzip_file_fails_the_same_way_on_every_path() -> None:
    raw = encoded(truncated(gzip.compress(TEXT.encode())))
    [whole, head, shape] = run(
        [
            {"fn": "gzipWholeText", "args": [raw]},
            {"fn": "gzipHeadText", "args": [raw, len(TEXT) * 2]},
            {"fn": "sourceShape", "args": [raw]},
        ]
    )
    for result in (whole, head, shape):
        assert result["error"].startswith(GZIP_FAILED), result


def test_a_plain_file_is_seekable_and_streams_its_own_bytes() -> None:
    raw = encoded(TEXT.encode())
    [shape] = run([{"fn": "sourceShape", "args": [raw]}])
    assert shape["ok"] == {"seekable": True, "streamed": len(TEXT.encode())}
