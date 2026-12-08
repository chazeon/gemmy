"""The extended XYZ machine (web/src/read/scan/README.md, Machine: extended XYZ). Lookahead 0. A frame is its count
line, its
comment line and n rows. After the last row, up to three lines starting VEC1, VEC2 or VEC3 belong to the frame (S2); the
frame is emitted at the first line after them, or at the final push."""

from __future__ import annotations

import re
from dataclasses import dataclass

from .classify import atom_count, fields, is_blank, is_integer
from .lines import Line
from .log import FrameLog
from .machine import ScanStep

LOOKAHEAD = 0
# One key=value pair of a comment line, as ASE reads it: the key is a word, the value a double- or single-quoted string
# (a backslash escapes the next character), a {...} or [...] group, or a bare word. A word with no `=` is a key alone.
COMMENT_PAIR = re.compile(r"""([^\s=]+)(?:=("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\{[^}]*\}|\[[^\]]*\]|\S+))?""")
DEFAULT_COLUMNS = 4
VECTOR_LINES = (b"VEC1", b"VEC2", b"VEC3")
# A VEC line is its word and three numbers.
VECTOR_WORDS = 4

COUNT = "count"
COMMENT = "comment"
ROWS = "rows"
TRAIL = "trail"
TAIL = "tail"
# A cut VEC line: the frame's VEC tail has begun and is incomplete, so the frame is not complete.
CUT = "cut"
# A comment line whose Properties cannot be read: an error if another line follows it, else a cut tail.
BROKEN = "broken"


def comment_values(comment: str) -> dict[str, str]:
    """The top-level key=value pairs of a comment line, the quotes of a value taken off and its escapes read."""
    values: dict[str, str] = {}
    for match in COMMENT_PAIR.finditer(comment):
        key, value = match.group(1), match.group(2)
        if value is not None and len(value) > 1 and value[0] == value[-1] and value[0] in "\"'":
            value = re.sub(r"\\(.)", r"\1", value[1:-1])
        values[key] = value
    return values


def properties_names(comment: bytes) -> list[str] | None:
    """The name:type:width parts of a comment's Properties value, or None when it has none."""
    value = comment_values(comment.decode("utf-8", errors="replace")).get("Properties")
    return None if value is None else value.split(":")


def columns_of(comment: bytes) -> int | None:
    """The row width: the sum of the Properties widths, or DEFAULT_COLUMNS without Properties. None when a width is
    not an integer."""
    names = properties_names(comment)
    if names is None:
        return DEFAULT_COLUMNS
    widths = names[2::3]
    if not all(is_integer(width.encode("utf-8")) for width in widths):
        return None
    return sum(int(width) for width in widths)


@dataclass(slots=True)
class State:
    mode: str = COUNT
    n: int = 0
    columns: int = 0
    rows: int = 0
    short: int | None = None
    vectors: int = 0
    pending_end: int = 0


def step(state: State, scan: ScanStep) -> int:
    """Processes the first line of the window; returns how many lines it consumed (always 1 here)."""
    line = scan.window[0]
    log = scan.log
    if state.mode == BROKEN:
        if not line.terminated:
            # T1 (Decided 24): a clipped line decides nothing; the frame stays cut.
            return 1
        number = log.frames
        raise log.error(number, f"frame {number}'s Properties cannot be read")
    if state.mode == TRAIL:
        if state.vectors < len(VECTOR_LINES) and _is_vector(line.body):
            state.vectors += 1
            # An unterminated VEC line that is cut short drops a later frame; in frame 1 it extends the frame as usual.
            if not line.terminated and len(fields(line.body)) < VECTOR_WORDS and log.frames > 1:
                state.mode = CUT
                return 1
            state.pending_end = line.end
            return 1
        if not line.terminated and state.vectors < len(VECTOR_LINES) and _is_vector_prefix(line.body):
            # The cut line is no part of the frame. Frame 1 is complete at its last row and is kept; a later frame is
            # cut (it stays open, and is dropped at the end).
            if log.frames == 1:
                log.complete(state.pending_end)
                log.cut_tail()
            state.mode = CUT
            return 1
        log.complete(state.pending_end)
        state.mode = COUNT
    if state.mode == COUNT:
        _count(state, line, log)
    elif state.mode == COMMENT:
        _comment(state, line)
    elif state.mode == ROWS:
        _row(state, line, log)
    else:
        _tail(line, log)
    return 1


def _is_vector(body: bytes) -> bool:
    """Whether a line is a VEC line: its first word after the leading blanks (S2) is VEC1, VEC2 or VEC3."""
    words = fields(body)
    return bool(words) and words[0].startswith(VECTOR_LINES)


def _is_vector_prefix(body: bytes) -> bool:
    """Whether a cut line is the start of a VEC word: `VEC`, `VE` and so on, after the leading blanks."""
    words = fields(body)
    return len(words) == 1 and any(word.startswith(words[0]) for word in VECTOR_LINES)


def eof(state: State, log: FrameLog) -> None:
    """The end of the file: a frame still waiting for its VEC lines is complete."""
    if state.mode == TRAIL:
        log.complete(state.pending_end)


def _count(state: State, line: Line, log: FrameLog) -> None:
    if is_blank(line.body):
        return
    count = atom_count(line.body)
    if count is None:
        if not line.terminated:
            # T1: an unterminated line that is no count decides nothing: the file ends inside a frame not begun.
            log.cut_tail()
            return
        number = log.frames + 1
        raise log.error(number, f"frame {number} should start with an atom count")
    log.begin(line.start)
    state.n = count
    state.vectors = 0
    state.mode = COMMENT


def _comment(state: State, line: Line) -> None:
    columns = columns_of(line.body)
    if columns is None:
        state.mode = BROKEN
        return
    state.columns = columns
    state.rows = 0
    state.short = None
    if state.n == 0:
        _finish_rows(state, line)
    else:
        state.mode = ROWS


def _finish_rows(state: State, line: Line) -> None:
    state.pending_end = line.end
    state.mode = TRAIL


def _row(state: State, line: Line, log: FrameLog) -> None:
    if is_blank(line.body):
        return
    if not line.terminated:
        _cut_row(state, line, log)
        return
    width = len(fields(line.body))
    if atom_count(line.body) is not None and width < state.columns:
        raise log.cut_middle()
    number = log.frames
    if state.short is not None:
        raise log.error(
            number,
            f"frame {number} has a row with {state.short} fields, but its comment line names {state.columns} columns",
        )
    state.rows += 1
    if width < state.columns:
        if state.rows == state.n:
            state.mode = TAIL
        else:
            state.short = width
        return
    if state.rows == state.n:
        _finish_rows(state, line)


def _cut_row(state: State, line: Line, log: FrameLog) -> None:
    """T1 (Decided 24): an unterminated row decides nothing. It is the frame's last declared row, with every column and
    no short row before it, when that completes the frame (the log keeps it only as the first frame); any other leaves
    the frame cut."""
    width = len(fields(line.body))
    if state.rows + 1 == state.n and state.short is None and width >= state.columns:
        state.rows += 1
        _finish_rows(state, line)
    else:
        state.mode = TAIL


def _tail(line: Line, log: FrameLog) -> None:
    if is_blank(line.body) or not line.terminated:
        return
    if atom_count(line.body) is not None:
        raise log.cut_middle()
    number = log.frames + 1
    raise log.error(number, f"frame {number} should start with an atom count")
