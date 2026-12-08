"""The canonical text of one frame (the rules of FrameTextOf in web/src/read/scan/types.ts): each kept line is its
content
and one LF. Blank lines are dropped, except the extxyz comment line and the XDATCAR title line, which may be blank. An
XDATCAR frame is its governing header followed by its body; a variable-cell frame's header lies in its span."""

from __future__ import annotations

from collections.abc import Callable, Sequence

from .classify import is_blank
from .lines import Lines
from .log import FrameRef
from .sniff import DUMP, EXTXYZ

EXTXYZ_COMMENT = 1


def _span_bodies(data: bytes) -> list[bytes]:
    """The content of each line of a span that ends on a line boundary (the BOM was skipped before the span)."""
    return [line.body for line in Lines(0, bom_checked=True).feed(data, final=True)]


def _kept(bodies: Sequence[bytes], keep: Callable[[int, bytes], bool]) -> str:
    return "".join(
        body.decode("utf-8", errors="replace") + "\n" for index, body in enumerate(bodies) if keep(index, body)
    )


def frame_text(row: str, span: bytes, ref: FrameRef, header: bytes | None) -> str:
    """The canonical text of frame `ref`, whose bytes are `span` (file bytes [ref.start, ref.end)). `header` holds the
    bytes of ref.header for an XDATCAR frame, and is None for the other formats."""
    if row == EXTXYZ:
        return _kept(_span_bodies(span), lambda index, body: index == EXTXYZ_COMMENT or not is_blank(body))
    if row == DUMP:
        return _kept(_span_bodies(span), lambda index, body: not is_blank(body))
    return _xdatcar_text(span, ref, header)


def _xdatcar_text(span: bytes, ref: FrameRef, header: bytes) -> str:
    """The governing header (its title kept even when blank), then the body: after the header when the header is in the
    span, else the whole span (a fixed-cell frame starts at its configuration line)."""
    title = _kept(_span_bodies(header), lambda index, body: index == 0 or not is_blank(body))
    body_start = ref.header.end - ref.start if ref.header.start == ref.start else 0
    body = _kept(_span_bodies(span[body_start:]), lambda index, body: not is_blank(body))
    return title + body
