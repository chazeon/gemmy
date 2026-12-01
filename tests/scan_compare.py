"""Shared by the scanner tests: the Python scanner's reply in the shape of web/test/scan-cli.ts, and the comparison.

A reply is {frames, droppedTail} or {error: {frame, text}}. The differential test compares `comparable(reply)`: per
frame (number, complete, timestep, start, end, canonical), or (error class, frame number) (design §7.3). The fixture
tests compare whole replies, text included.

The Python scanner is Track B's, in src/gemmy/readers/scan/, mirroring the spec: `create_scanner(name)` and
`frame_text(span, ref, header)`. Until it exists, `scanner_missing()` names why the scanner tests skip. That skip is the
one that stays in strict mode (tests/scan_cli.py has the TS twin).
"""

from __future__ import annotations

from typing import Any

from scan_cli import ts_scanner_available


def scanner_missing() -> str | None:
    """None when both scanners can run; otherwise the skip reason. The Python one is Track B's, and it is not merged
    yet on the branch where these tests were written."""
    try:
        import gemmy.readers.scan.driver  # noqa: F401  (Track B: the Python scanner, a mirror of web/src/scan)
        import gemmy.readers.scan.frame_text  # noqa: F401
    except ImportError as exc:
        return f"the Python scanner is not in the tree yet (Track B, src/gemmy/readers/scan/): {exc}"
    return ts_scanner_available()


def cut_pieces(data: bytes, splits: list[int]) -> list[bytes]:
    """The pushes: the file cut at the split offsets, the last piece final (the same cut the TS driver makes)."""
    cuts = [0, *splits, len(data)]
    return [data[a:b] for a, b in zip(cuts, cuts[1:], strict=False)]


def py_reply(data: bytes, name: str, splits: list[int] | None = None) -> dict[str, Any]:
    """The Python scanner's reply for the file, built the way scan-cli.ts builds its own."""
    from gemmy.readers.scan.driver import create_scanner
    from gemmy.readers.scan.frame_text import frame_text

    pieces = cut_pieces(data, splits or [])
    scanner = create_scanner(name)
    refs = []
    try:
        for index, piece in enumerate(pieces):
            refs.extend(scanner.push(piece, index == len(pieces) - 1))
    except Exception as exc:  # the framing error; anything else is a bug and propagates through the reraise below
        if not (hasattr(exc, "frame") and hasattr(exc, "text")):
            raise
        return {"error": {"frame": exc.frame, "text": exc.text}}
    frames = []
    for ref in refs:
        header = None if ref.header is None else data[ref.header.start : ref.header.end]
        frames.append(
            {
                "number": ref.number,
                "timestep": ref.timestep,
                "start": ref.start,
                "end": ref.end,
                "canonical": frame_text(scanner.row, data[ref.start : ref.end], ref, header),
            }
        )
    return {"frames": frames, "droppedTail": scanner.end.dropped_tail}


def comparable(reply: dict[str, Any]) -> tuple:
    """What the differential compares: per frame (number, complete, timestep, start, end, canonical), or the error's
    class and frame number. Every frame in a reply is complete."""
    if "error" in reply:
        return ("FrameError", reply["error"]["frame"])
    frames = [(f["number"], True, f["timestep"], f["start"], f["end"], f["canonical"]) for f in reply["frames"]]
    return ("frames", frames, reply["droppedTail"])
