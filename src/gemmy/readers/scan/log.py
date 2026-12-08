"""The frame log: the one place the cut policy lives (web/src/read/scan/README.md, Cut policy). A frame is opened, then
completed or left cut. Only the last frame may be cut; at the final push an open, incomplete frame is dropped."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class ByteRange:
    start: int
    end: int


@dataclass(frozen=True, slots=True)
class FrameRef:
    """One complete frame, in file order. `header` is set for XDATCAR only (the governing header), `timestep` for
    dumps."""

    number: int
    start: int
    end: int
    timestep: int | None
    header: ByteRange | None


@dataclass(frozen=True, slots=True)
class ScanEnd:
    frames: int
    dropped_tail: bool


class FrameError(ValueError):
    """A framing error, raised at the line that decides it. `message` is `name: text`."""

    def __init__(self, name: str, frame: int | None, text: str) -> None:
        super().__init__(f"{name}: {text}")
        self.frame = frame
        self.text = text


@dataclass(slots=True)
class OpenFrame:
    number: int
    start: int
    header: ByteRange | None


class FrameLog:
    def __init__(self, name: str, frames: int = 0, completed: int = 0, open_frame: OpenFrame | None = None) -> None:
        self.name = name
        self.frames = frames
        self.completed = completed
        self.open = open_frame
        self.emitted: list[FrameRef] = []
        # Whether a complete frame was dropped as cut at the end of the file.
        self.cut = False
        # The end of the last frame completed (rule A: a cut last line that ends no frame sets droppedTail).
        self.kept: int | None = None

    def begin(self, start: int, header: ByteRange | None = None) -> None:
        """Opens the next frame. The previous one must not be open: an open frame is cut, and only the last may be."""
        if self.open is not None:
            raise self.cut_middle()
        self.frames += 1
        self.open = OpenFrame(self.frames, start, header)

    def complete(self, end: int, timestep: int | None = None) -> None:
        """Emits the open frame, which ends after byte `end`."""
        frame = self.open
        self.emitted.append(FrameRef(frame.number, frame.start, end, timestep, frame.header))
        self.completed += 1
        self.open = None
        self.kept = end

    def cut_middle(self) -> FrameError:
        """The error for a frame that is cut and followed by another."""
        return self.error(self.frames, f"frame {self.frames} is cut short, but only the last frame may be")

    def error(self, frame: int | None, text: str) -> FrameError:
        return FrameError(self.name, frame, text)

    def drop_cut(self, end: int) -> None:
        """A frame that ends on the unterminated last line (at byte `end`) is cut, so it is dropped, unless it is the
        only complete frame of the file: a single structure may lack its final newline."""
        if self.emitted and self.emitted[-1].end == end and self.completed > 1:
            self.emitted.pop()
            self.completed -= 1
            self.cut = True

    def cut_tail(self) -> None:
        """The file ends in an unterminated line that is no part of a kept frame: the frames stay, droppedTail set."""
        self.cut = True

    def finish(self) -> ScanEnd:
        """The end of the file: the open frame, if any, is dropped; a file with no complete frame is an error."""
        dropped = self.open is not None or self.cut
        if self.completed == 0:
            raise self.error(None, "no complete frame")
        return ScanEnd(frames=self.completed, dropped_tail=dropped)
