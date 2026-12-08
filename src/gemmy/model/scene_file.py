"""The scene file: reading it inside Blender, and writing it from the outer process (phase-4 contract §6, step 4c.1).

`load_scene` checks the version and decodes the JSON with `from_dict`, with no validation: the outer process
validated the file before it was written. `save_scene` is the outer process's writer: it validates the document
with `validate_scene` first, so a file on disk is always a valid scene. Plain stdlib, importable inside Blender.
"""

from __future__ import annotations

import dataclasses
import json
from pathlib import Path
from typing import Any

from gemmy.model.scene import SCENE_SCHEMA_VERSION, Scene, validate_scene
from gemmy.model.wire import from_dict


def load_scene(path: str | Path) -> Scene:
    """The scene in `path`. Raises ValueError for another schema version, before the scene is decoded."""
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    version = data.get("schema_version")
    if version != SCENE_SCHEMA_VERSION:
        raise ValueError(
            f"This scene has schema_version {version}; this gemmy reads version {SCENE_SCHEMA_VERSION}. "
            "Recompile the scene from its config."
        )
    return from_dict(Scene, data)


def scene_to_dict(doc: Scene) -> dict[str, Any]:
    """The validated JSON form of `doc`. Raises ValueError with every validator message when it is not valid."""
    data = _encode(doc)
    errors = validate_scene(data)
    if errors:
        raise ValueError("The scene is not a valid scene:\n" + "\n".join(errors))
    return data


def save_scene(doc: Scene, path: str | Path) -> None:
    """Validate `doc` and write it as JSON, so a file on disk is always a valid scene."""
    Path(path).write_text(json.dumps(scene_to_dict(doc), indent=2), encoding="utf-8")


def _encode(value: Any) -> Any:
    """The JSON form of a document: dataclasses become objects, tuples become lists. A field with a default of None
    is an optional key (a point's label, a bond's material or materials) and is left out when it is None; a required
    nullable field (made_up_box) is written as null."""
    if dataclasses.is_dataclass(value) and not isinstance(value, type):
        return {
            field.name: _encode(getattr(value, field.name))
            for field in dataclasses.fields(value)
            if not (field.default is None and getattr(value, field.name) is None)
        }
    if isinstance(value, dict):
        return {key: _encode(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_encode(item) for item in value]
    return value
