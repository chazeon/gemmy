"""The ids and small tuples the data model shares (twin of web/src/core/model/ids.ts)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol

AtomId = int
FrameIndex = int
Int3 = tuple[int, int, int]
Bool3 = tuple[bool, bool, bool]
Rgba = tuple[float, float, float, float]


class Buffer(Protocol):
    """A flat numeric buffer (a read-only numpy array outside the model). Typed by protocol: no numpy import here."""

    def __len__(self) -> int: ...

    def __getitem__(self, key: Any) -> Any: ...


@dataclass(frozen=True, slots=True)
class Interval:
    """Twin of Interval (ids.ts): frames from start (inclusive) to end (exclusive)."""

    start: FrameIndex
    end: FrameIndex
