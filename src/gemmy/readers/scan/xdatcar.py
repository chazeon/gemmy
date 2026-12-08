"""The XDATCAR machine (web/src/read/scan/README.md, Machine: XDATCAR). Lookahead 7: a header is recognized from the
line
that starts it and the seven lines after it. A step consumes a whole header with its configuration line, so the
machine returns how many lines it used."""

from __future__ import annotations

from dataclasses import dataclass

from .classify import (
    Match,
    count_value,
    fields,
    is_blank,
    is_configuration,
    is_configuration_prefix,
    is_integer,
    match_header,
)
from .lines import Line
from .log import ByteRange, FrameLog
from .machine import ScanStep

LOOKAHEAD = 7
MIN_ROW_FIELDS = 3
VASP4_HEADER_LENGTH = 6
VASP5_HEADER_LENGTH = 7
START = "start"
ROWS = "rows"
AFTER = "after"
TAIL = "tail"


@dataclass(slots=True)
class State:
    mode: str = START
    i: int = 0
    n: int = 0
    short: int | None = None
    governing: ByteRange | None = None
    governing_n: int = 0


def step(state: State, scan: ScanStep) -> int:
    """Processes the first line of the window; returns how many lines it consumed. `scan.end`: the window's last line is
    the last line of the input (README, Lookahead)."""
    bodies = [item.body for item in scan.window]
    if state.mode == START:
        return _start(state, scan, bodies)
    if state.mode == ROWS:
        _rows(state, scan, bodies)
        return 1
    if state.mode == AFTER:
        return _after(state, scan, bodies)
    return 1


def _start(state: State, scan: ScanStep, bodies: list[bytes]) -> int:
    window = scan.window
    verdict = match_header(bodies, scan.end, cut=not window[-1].terminated)
    if verdict is Match.YES:
        return _begin_header(state, window, scan.log)
    if verdict is Match.PREFIX:
        state.mode = TAIL
    return 1


def _rows(state: State, scan: ScanStep, bodies: list[bytes]) -> None:
    window, at_end, log = scan.window, scan.end, scan.log
    line = window[0]
    if not line.terminated and (is_configuration(line.body) or is_configuration_prefix(line.body)):
        # Decided 25: a configuration line where rows are expected is never an atom row. Unterminated, whole or cut
        # short, it runs to the end of the file, so the incomplete frame is the cut tail.
        state.mode = TAIL
        return
    if is_configuration(line.body):
        # A whole configuration line opens the next frame: the incomplete frame is cut in the middle of the file.
        raise log.cut_middle()
    # A lone cut line is a row, not a header prefix: a header prefix is two lines or more (R-i).
    verdict = match_header(bodies, at_end, cut=not window[-1].terminated and len(bodies) > 1)
    if verdict is Match.YES:
        # A whole header opens the next frame: the incomplete frame is cut in the middle of the file.
        raise log.cut_middle()
    if verdict is Match.PREFIX:
        # A header prefix runs to the end of the file (Decided 25): the incomplete frame is the cut tail.
        state.mode = TAIL
        return
    if is_blank(line.body):
        return
    if not line.terminated:
        _cut_row(state, line, log)
        return
    number = log.frames
    width = len(fields(line.body))
    if state.short is not None:
        raise log.error(
            number,
            f"frame {number} has a row with {state.short} fields, but each row has {MIN_ROW_FIELDS} fields",
        )
    if width < MIN_ROW_FIELDS:
        state.short = width
        return
    state.i += 1
    if state.i == state.n:
        log.complete(line.end)
        state.mode = AFTER


def _cut_row(state: State, line: Line, log: FrameLog) -> None:
    """T1 (Decided 24): an unterminated row decides nothing. It is the frame's last row, with three fields and no short
    row before it, when that completes the frame (the log keeps it only as the first frame); any other leaves it cut."""
    width = len(fields(line.body))
    if state.i + 1 == state.n and state.short is None and width >= MIN_ROW_FIELDS:
        state.i += 1
        log.complete(line.end)
        state.mode = AFTER
    else:
        state.mode = TAIL


def _after(state: State, scan: ScanStep, bodies: list[bytes]) -> int:
    window, at_end, log = scan.window, scan.end, scan.log
    line = window[0]
    verdict = match_header(bodies, at_end, cut=not window[-1].terminated)
    if verdict is Match.YES:
        return _begin_header(state, window, log)
    if is_configuration(line.body):
        log.begin(line.start, state.governing)
        return _begin_rows(state, line, state.governing_n, log)
    if verdict is Match.PREFIX or (not line.terminated and not is_blank(line.body)):
        # A header cut short, or a cut line that is no header, configuration line or blank: a frame begun and cut.
        log.begin(line.start)
        state.mode = TAIL
        return 1
    if is_blank(line.body):
        return 1
    if at_end and len(window) == 1:
        # The file's last line after a complete frame may be the start of a header cut short (Decided 26): a cut tail.
        log.begin(line.start)
        state.mode = TAIL
        return 1
    number = log.frames
    raise log.error(number, f"frame {number} has more atom rows than its counts line gives ({state.governing_n})")


def _begin_header(state: State, window: list[Line], log: FrameLog) -> int:
    """A header that starts a frame: its own governing header, then its configuration line."""
    length = VASP4_HEADER_LENGTH if _is_counts(window[VASP4_HEADER_LENGTH - 1].body) else VASP5_HEADER_LENGTH
    counts = window[length - 1]
    count = sum(count_value(word) for word in fields(counts.body))
    state.governing = ByteRange(window[0].start, counts.end)
    state.governing_n = count
    log.begin(window[0].start, state.governing)
    _begin_rows(state, window[length], count, log)
    return length + 1


def _is_counts(body: bytes) -> bool:
    """Whether the line holds integers only: a VASP 4 header's counts line, in its sixth place."""
    words = fields(body)
    return bool(words) and all(is_integer(word) for word in words)


def _begin_rows(state: State, config: Line, count: int, log: FrameLog) -> int:
    """The frame's configuration line is taken; its rows follow. A frame with no atoms is complete here."""
    state.i = 0
    state.n = count
    state.short = None
    if count == 0:
        log.complete(config.end)
        state.mode = AFTER
    else:
        state.mode = ROWS
    return 1
