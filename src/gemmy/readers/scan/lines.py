"""The line rule (web/src/read/scan/README.md, Shared rules). LF, CRLF or a lone CR ends a line. A CR that is the last
byte
of a push waits for the next byte unless the push is final. The unterminated last line counts only at the final push,
and there it is a cut line.
A UTF-8 byte order mark is skipped and still counted in offsets. Nothing here uses str.splitlines."""

from __future__ import annotations

import re
from collections.abc import Iterator
from dataclasses import dataclass

BOM = b"\xef\xbb\xbf"
LINE_END = re.compile(rb"\r\n|\r|\n")


@dataclass(frozen=True, slots=True)
class Line:
    """One line of the file: its first byte, the byte after its terminator, its content without the terminator, and
    whether it has a terminator. Only the last line of a final push can lack one: it is a cut line (the frame rules)."""

    start: int
    end: int
    body: bytes
    terminated: bool


class Lines:
    """Splits pushed bytes into lines. `offset` is the file offset of the first byte not yet made into a line."""

    def __init__(self, offset: int, bom_checked: bool) -> None:
        self.offset = offset
        self._pending = b""
        self._bom_checked = bom_checked

    def feed(self, chunk: bytes, final: bool) -> Iterator[Line]:
        """The complete lines that the chunk (with any pending bytes) makes, in order."""
        data = self._pending + chunk
        base = self.offset
        start = 0
        if not self._bom_checked:
            if not final and len(data) < len(BOM) and BOM.startswith(data):
                self._pending = data
                return
            self._bom_checked = True
            if data.startswith(BOM):
                start = len(BOM)
        for match in LINE_END.finditer(data, start):
            if match.end() == len(data) and match.group() == b"\r" and not final:
                break
            yield Line(base + start, base + match.end(), data[start : match.start()], terminated=True)
            start = match.end()
        if final and start < len(data):
            # A blank unterminated last line is no line: the file ends before it (Decided 24C, 27).
            if data[start:].strip(b" \t"):
                yield Line(base + start, base + len(data), data[start:], terminated=False)
            start = len(data)
        self._pending = data[start:]
        self.offset = base + start
