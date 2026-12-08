"""Compile entry points: structure + config -> the scene (Scene). The stages of README "Which atoms are shown" are
plain functions called in the order `compile_structure` (assemble_frame.py) writes out; this module adds the file IO
around it: displacement vectors, labels, the structure file and the JSON write.
"""

from __future__ import annotations

import warnings
from pathlib import Path

from ..config import SceneConfig, load_scene_config, resolved_periodic
from ..model.scene import Scene
from ..model.scene_file import save_scene
from ..model.wire import Vec3, from_dict
from ..readers import load_structure
from ..readers.record import Structure, partial_note
from .assemble_frame import compile_structure
from .bonds import bond_cutoff
from .displacements import DisplacementFileError, load_displacement_file
from .far_atoms import far_mask, far_note
from .labels import load_label_file, run_labeler
from .sites import unit_cell_atoms

# The element of a computed point (a cluster centroid, which no atom is). Mirrored in web/src/build/compile/pipeline.ts
# (COMPUTED_ELEMENT), and read by the viewer as an element with no atom.
COMPUTED_ELEMENT = "X"


def load_vectors(config: SceneConfig, base_dir: str | Path | None) -> dict[int, Vec3] | None:
    """The displacement vectors the config's data file names, or None when displacements are off."""
    if not config.displacements.enabled:
        return None
    data_file = config.displacements.data_file
    if not data_file:
        raise DisplacementFileError("displacements are enabled but displacements.data_file is not set")
    return load_displacement_file(_resolve(data_file, base_dir))


def load_labels(config: SceneConfig, structure: Structure, base_dir: str | Path | None) -> dict[int, str]:
    """Label overrides from the label file, then from the labeler (a labeler's entries win)."""
    labels: dict[int, str] = {}
    if config.labels.file:
        labels.update(load_label_file(_resolve(config.labels.file, base_dir)))
    if config.labels.labeler:
        labels.update(run_labeler(config.labels.labeler, structure, base_dir))
    return labels


def _resolve(file: str, base_dir: str | Path | None) -> Path:
    path = Path(file)
    return Path(base_dir) / path if not path.is_absolute() and base_dir is not None else path


def structure_path(config_path: str | Path, structure: str | Path | None = None) -> Path:
    """The structure file to compile: `structure` if given, else the config's `structure` key (relative to the
    config's folder). ValueError when neither names one."""
    if structure is not None:
        return Path(structure)
    name = load_scene_config(config_path).structure
    if not name:
        raise ValueError(f'{config_path} names no structure: add structure = "POSCAR" to it, or pass --poscar.')
    return Path(config_path).resolve().parent / name


def compile_scene(structure: Structure, config: SceneConfig, *, base_dir: str | Path | None = None) -> Scene:
    """Compile a structure to the scene (frame 1, no centering). Relative `displacements.data_file` resolves against
    `base_dir` (default: cwd). The far atoms' note is the caller's (R22), so it is raised here, before the stages'
    own warnings. The compile returns the dict it validates (R31.3); it is decoded once, here."""
    vectors = load_vectors(config, base_dir)
    labels = load_labels(config, structure, base_dir)
    far = far_mask(unit_cell_atoms(structure, resolved_periodic(config.cell, structure.pbc)), bond_cutoff(config))
    if len(far.atoms) > 0:
        warnings.warn(far_note(len(far.atoms)), UserWarning, stacklevel=2)
    return from_dict(Scene, compile_structure(structure, config, labels, vectors))


def compile_scene_from_files(config_path: str | Path, structure: str | Path | None = None) -> Scene:
    """Config (TOML or JSON) -> the scene. The structure comes from the config unless `structure` overrides it;
    relative file names in the config resolve against the config's folder."""
    config = load_scene_config(config_path)
    atoms = load_structure(structure_path(config_path, structure), config.types)
    note = partial_note(atoms.partial)
    if note is not None:
        warnings.warn(note, UserWarning, stacklevel=2)
    return compile_scene(atoms, config, base_dir=Path(config_path).resolve().parent)


def compile_to_json(
    config_path: str | Path, output_json_path: str | Path, structure: str | Path | None = None
) -> Scene:
    scene = compile_scene_from_files(config_path, structure)
    save_scene(scene, output_json_path)
    return scene
