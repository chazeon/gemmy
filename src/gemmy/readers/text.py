"""The text the readers read, in one place: the decoder (UTF-8, a leading byte order mark dropped) and the line splitter
(CR LF, a lone CR or a lone LF, as the page splits; str.splitlines also breaks at form feeds, U+2028 and others)."""

from __future__ import annotations

import re

# A line ends at CR LF, a lone CR or a lone LF: the page's rule (web/src/read/scan/lines.ts).
LINE_BREAK = re.compile(r"\r\n|\r|\n")


def decode(raw: bytes) -> str:
    """The text of UTF-8 bytes, without a leading byte order mark. Raises UnicodeDecodeError when they are not UTF-8."""
    return raw.decode("utf-8-sig")


def split_lines(text: str) -> list[str]:
    """The lines of a text. A final line break ends the last line and starts no new one."""
    lines = LINE_BREAK.split(text)
    if lines[-1] == "":
        lines.pop()
    return lines


def is_number(token: str) -> bool:
    """Whether a token reads as a number in Python's float syntax."""
    try:
        float(token)
    except ValueError:
        return False
    return True
