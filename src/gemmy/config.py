"""Everything the outer process validates with pydantic: the compile config (user-written, never enters
Blender; JSON aliases and RGB coercion) and, through TypeAdapter on the plain dataclasses, the scene
document and the render settings. JSON keys differ from field names via aliases."""

from __future__ import annotations

import dataclasses
import json
from pathlib import Path
from typing import Annotated, Any, Literal, NamedTuple

from pydantic import (
    AfterValidator,
    AliasChoices,
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    TypeAdapter,
    ValidationInfo,
    field_validator,
    model_validator,
)

from .color_schemes import AUTO, scheme_ids
from .config_types import LammpsType, check_type_key, names_an_element
from .datafile import read_data
from .elements import element_symbol
from .scene import BondStyle, Color, MaterialStyle, SceneDocument, check_references, check_version
from .settings import RenderSettings, add_alpha, check_settings

# A finite number. pydantic takes inf and nan as floats unless told not to, and an infinite box or limit would make the
# image loop of lattice.box_shifts run forever. The TypeScript schema (config.ts) gives the same messages.
Finite = Annotated[float, Field(allow_inf_nan=False)]
# A distance of a rule: finite and not negative. Bond, polyhedron and cluster windows all check it, and the neighbor
# search radius (pipeline.bond_cutoff) is the largest of them, so it is finite too.
Distance = Annotated[float, Field(allow_inf_nan=False, ge=0)]
# A radius of an element or a bond: not negative (zero draws nothing, and is allowed). config.ts gives the same bound.
Radius = Annotated[float, Field(ge=0)]

_SCENE = TypeAdapter(SceneDocument)
_SETTINGS = TypeAdapter(RenderSettings)


class Frozen(BaseModel):
    """Base of the config models: unknown keys are errors, instances are immutable."""

    model_config = ConfigDict(extra="forbid", frozen=True, populate_by_name=True)


def coerce_color(value: Any) -> Any:
    """Accept RGB (3 values) or RGBA (4 values); RGB gets alpha 1.0."""
    if isinstance(value, (list, tuple)) and len(value) == 3:
        return (*value, 1.0)
    return value


# The color and material of a polyhedron, and of a cluster (drawn as one). config.ts writes the same values.
POLYHEDRON_COLOR = (0.2, 0.6, 1.0, 1.0)
POLYHEDRON_MATERIAL = "polyhedron"
# The color of a bond material (the gray of the "gray" bond scheme). web/src/compile/config.ts writes the same value.
BOND_COLOR = (0.85, 0.85, 0.85, 1.0)
# The color of a bond in the "white" scheme (a rule with its own color keeps it). config.ts writes the same values.
BOND_WHITE = (1.0, 1.0, 1.0, 1.0)

DEFAULT_MATERIALS: dict[str, MaterialStyle] = {
    "matte": MaterialStyle(roughness=0.6),
    "bond": MaterialStyle(base_color=BOND_COLOR),
    "polyhedron": MaterialStyle(base_color=POLYHEDRON_COLOR, roughness=0.2, alpha=1.0),
    "metal": MaterialStyle(roughness=0.15, metallic=0.9),
    "glass": MaterialStyle(roughness=0.05, alpha=0.2),
}


def _canonical_symbol(key: str) -> str:
    """The key itself, when it is an element symbol as written (`H`, `Ca`), as the `element_styles` keys are."""
    if element_symbol(key) != key:
        raise ValueError("the key is an element symbol as written, such as `H` or `Ca`")
    return key


class _Colored(Frozen):
    @field_validator("color", mode="before", check_fields=False)
    @classmethod
    def _rgb(cls, value: Any) -> Any:
        return coerce_color(value)


class ElementStyle(_Colored):
    """The style fields a table entry sets (a label's own entry in `elements`, an element's in `element_styles`).
    A field it leaves out is taken from the next layer (compile/materials.py resolve_style), then the built-in style."""

    visible: bool | None = None
    representation: str | None = None
    radius: Radius | None = None
    color: Color | None = None
    material: str | None = None


class _Window(_Colored):
    """A distance window, inclusive on both ends: the atom-atom distances a rule matches. Finite, not negative, and
    min <= max. The keys are `min` and `max` (or the field names)."""

    min_distance: Distance = Field(validation_alias=AliasChoices("min", "min_distance"), serialization_alias="min")
    max_distance: Distance = Field(validation_alias=AliasChoices("max", "max_distance"), serialization_alias="max")

    @field_validator("max_distance")
    @classmethod
    def _ordered(cls, value: float, info: ValidationInfo) -> float:
        low = info.data.get("min_distance")
        if low is not None and low > value:
            raise ValueError("min must be <= max.")
        return value


# What a rule's names are: species labels (exact, C matches C, not C_dna) or element symbols (every label of the
# element). For one pair a matching label rule wins over a matching element rule; within a kind the first rule wins.
RuleMatch = Literal["labels", "elements"]


class BondRule(_Window):
    a: str  # species labels, or element symbols with match "elements"; either orientation
    b: str
    match: RuleMatch = "labels"
    radius: Radius = 0.08
    # Left out, the bond follows the scheme (`scheme.bonds`): two halves in its atoms' colors, or the material's gray.
    color: Color | None = None
    material: str = "bond"
    visible: bool = True
    style: BondStyle = "solid"  # dashed or dotted, e.g. for hydrogen bonds
    # none: add no atom for this bond. It is still drawn between two atoms that are shown.
    # ends: also show an end that falls outside the box (one hop).
    # polyhedra: ends, plus complete this bond for atoms pulled in as polyhedron ligands (one more hop).
    # Every mode draws the bond once both ends are shown (the bond-closing stage).
    complete: Literal["none", "ends", "polyhedra"] = "ends"


class PolyhedronRule(_Window):
    center: str  # a species label, or an element symbol with match "elements"
    ligands: frozenset[str] = Field(min_length=1)  # species labels, or element symbols with match "elements"
    match: RuleMatch = "labels"
    min_coordination: int = 4
    max_coordination: int | None = None
    visible: bool = True
    # Left out, the polyhedron takes the resolved color of its center label.
    color: Color | None = None
    material: str = POLYHEDRON_MATERIAL
    name: str | None = None
    # In a trajectory a polyhedron keeps its faces while its ligand set holds; a changed set gives a new polyhedron,
    # with faces from the hull at that run's start (web/src/compile/motion-polyhedra.ts). Both modes behave the same:
    # only per_frame_topology differs ({"0": id} for locked, None for adaptive).
    topology_mode: str = "topology_locked"
    # Also build this polyhedron for centers that are boundary images (e.g. the 8 corner copies).
    image_centers: bool = False

    @field_validator("topology_mode", mode="before")
    @classmethod
    def _mode(cls, value: Any) -> Any:
        mode = str(value).lower()
        if mode not in {"topology_locked", "topology_adaptive"}:
            raise ValueError("topology_mode must be topology_locked or topology_adaptive.")
        return mode


# The most members a ring may have. A bigger ring is a macrocycle, better drawn as a molecule: its fan from the centroid
# stops reading as a polygon, and the shortest-ring search (clusters.py) grows with the bound. 12 covers the rings of
# molecules and crystal motifs (benzene has 6, 12-crown-4 has 12). The same value as MAX_RING_SIZE in config.ts.
MAX_RING_SIZE = 12


class SizeWindow(NamedTuple):
    """The member counts of a cluster kind, used when its rule leaves them out. max_size None: no upper limit."""

    min_size: int
    max_size: int | None


# A molecule is any bonded group of 4 or more atoms (a C60 cage is 60); a ring is 5 to 7 members. The same values as
# CLUSTER_SIZES in config.ts.
CLUSTER_SIZES: dict[str, SizeWindow] = {
    "molecule": SizeWindow(min_size=4, max_size=None),
    "ring": SizeWindow(min_size=5, max_size=7),
}


def _sorted_unique(names: list[str]) -> list[str]:
    return sorted(set(names))


# A set of names (a cluster's atoms): at least one, and stored sorted and unique. The items are checked as strings
# before the sort, so a non-string is a field error.
NameList = Annotated[list[str], Field(min_length=1), AfterValidator(_sorted_unique)]


class ClusterRule(_Window):
    """A cluster: `molecule` is the hull of one bonded group of matching atoms (a C60 cage), `ring` is each
    smallest ring of them, drawn as a fan from its centroid. `atoms` are species labels, or element symbols with
    match "elements". The centroid is a computed point, not an atom."""

    kind: Literal["molecule", "ring"]
    atoms: NameList
    match: RuleMatch = "labels"
    min_size: Annotated[int, Field(ge=3)]  # kind default when left out (CLUSTER_SIZES)
    max_size: Annotated[int, Field(ge=3)] | None  # kind default when left out (CLUSTER_SIZES)
    # A ring only: keep a ring only when every atom lies within RING_FLAT_TOLERANCE of its plane (compile/clusters.py).
    flat: StrictBool = False  # strict, as the TypeScript schema (z.boolean()) is: 1 and "yes" are refused
    visible: bool = True
    # Left out, the cluster takes the resolved color of its first atom label.
    color: Color | None = None
    material: str = POLYHEDRON_MATERIAL
    name: str | None = None

    @model_validator(mode="before")
    @classmethod
    def _kind_sizes(cls, data: Any) -> Any:
        kind = data.get("kind") if isinstance(data, dict) else None
        if not isinstance(kind, str) or kind not in CLUSTER_SIZES:
            return data
        window = CLUSTER_SIZES[kind]
        return {"min_size": window.min_size, "max_size": window.max_size, **data}

    @field_validator("max_size")
    @classmethod
    def _sizes(cls, value: int | None, info: ValidationInfo) -> int | None:
        """A ring's max_size is from 3 to MAX_RING_SIZE (null is refused); max_size is at least min_size."""
        if info.data.get("kind") == "ring" and (value is None or value > MAX_RING_SIZE):
            raise ValueError(
                f"a ring's max_size is a number from 3 to {MAX_RING_SIZE}: null (no upper limit) and bigger rings are "
                "refused, since a macrocycle is better drawn as a molecule."
            )
        low = info.data.get("min_size")
        if value is not None and low is not None and low > value:
            raise ValueError("min_size must be <= max_size.")
        return value

    @field_validator("flat")
    @classmethod
    def _flat_is_for_rings(cls, value: StrictBool, info: ValidationInfo) -> StrictBool:
        if value and info.data.get("kind") != "ring":
            raise ValueError("flat applies to a ring only.")
        return value


def resolved_periodic(cell: CellConfig, pbc: tuple[bool, bool, bool]) -> tuple[bool, bool, bool]:
    """The axes the cell repeats along: cell.periodic when the config sets it, else the structure file's pbc (R25). The
    TS twin is resolvedPeriodic in web/src/compile/config.ts; both sides take the same rule."""
    return pbc if cell.periodic is None else cell.periodic


class CellConfig(Frozen):
    # The axes the cell repeats along. Left out (null), the structure file's pbc decides (resolved_periodic, R25).
    periodic: tuple[bool, bool, bool] | None = None
    cartesian_limits: dict[str, tuple[Finite, Finite]] | None = Field(
        default=None, validation_alias=AliasChoices("limits", "cartesian_limits"), serialization_alias="limits"
    )

    @field_validator("cartesian_limits")
    @classmethod
    def _axes(cls, value: dict[str, tuple[Finite, Finite]] | None) -> dict[str, tuple[Finite, Finite]] | None:
        bad = sorted(set(value or {}) - {"x", "y", "z"})
        if bad:
            raise ValueError(f"limits axes must be x, y or z; got {bad}.")
        return value

    # Tolerance (fractional units) for wrapping (0.99999 -> 0) and for the inclusive display box.
    eps: float = Field(default=1e-4, ge=0, lt=0.5, allow_inf_nan=False)
    # The window: a range in fractions of the unit cell per axis, which may go below 0 or past 1 on a periodic axis; an
    # axis left out is [0, 1].
    # Atoms on a box face, edge or corner are shown on every equivalent boundary (2, 4 or 8 copies).
    box: dict[str, tuple[Finite, Finite]] = Field(default_factory=dict)
    # Place each molecule by its center, so it shows whole on the side its center is on (compile/molecules.py). A
    # molecule is a residue when the file gives residues, else a group of atoms joined by the bonds, else one atom.
    whole_molecules: bool = False

    @field_validator("box")
    @classmethod
    def _box_axes(cls, value: dict[str, tuple[Finite, Finite]]) -> dict[str, tuple[Finite, Finite]]:
        bad = sorted(set(value) - {"a", "b", "c"})
        if bad:
            raise ValueError(f"box axes must be a, b or c; got {bad}.")
        if any(lo > hi for lo, hi in value.values()):
            raise ValueError("box ranges must be [low, high] with low <= high.")
        return value


class DisplacementConfig(Frozen):
    enabled: bool = False
    style: str = "arrow"
    scale: float = 1.0
    data_file: str | None = None
    # Draw arrows on hidden atoms too, e.g. O hidden behind polyhedron corners.
    include_hidden: bool = False
    # Only the corners of these polyhedra, e.g. one FeO6: a unit-cell atom index, "5+1_0_0" for the periodic
    # image of atom 5 shifted by +1 along a, or a list of them. Default: highlight.shell_of.
    shell_of: int | str | list[int | str] | None = None

    def refs(self) -> list[int | str]:
        return _as_refs(self.shell_of)

    # With shell_of: arrows pointing into the polyhedron are drawn outside, head touching the corner.
    inward: Literal["outside", "inside"] = "outside"

    @field_validator("data_file", mode="before")
    @classmethod
    def _empty_is_none(cls, value: Any) -> Any:
        return value or None


class LabelsConfig(Frozen):
    """Where site labels come from besides the POSCAR species line (compile side only)."""

    file: str | None = None  # .json or .toml mapping source-structure index -> label (compile/labels.py)
    labeler: str | None = None  # "path/to/file.py:func"; func(structure) -> dict[int, str] | list[str]
    # label -> element symbol (any case). A label with an entry takes that element, over the file's element column and
    # the guess from the atom name (compile/labels.py apply_label_elements).
    elements: dict[str, Annotated[str, AfterValidator(element_symbol)]] = Field(default_factory=dict)


class SelectConfig(Frozen):
    """Restrict which atoms are shown. Empty means everything. Bonds/polyhedra only add what they need."""

    labels: list[str] = Field(default_factory=list)
    indices: list[int] = Field(default_factory=list)  # unit-cell atom indices
    shell_of: int | str | None = None  # this atom plus its polyhedron ligands: index, or "5+1_0_0" for an image

    def is_active(self) -> bool:
        return bool(self.labels or self.indices or self.shell_of is not None)


def _as_refs(value: int | str | list[int | str] | None) -> list[int | str]:
    if value is None:
        return []
    return list(value) if isinstance(value, list) else [value]


class HighlightConfig(Frozen):
    """Mark polyhedra: they stay solid and every other polyhedron is drawn as a ghost (tinted glass)."""

    # Center atom(s): index, or "5+1_0_0" for an image, or a list of them; also marks displacements.
    shell_of: int | str | list[int | str] | None = None
    ghost_opacity: float = Field(default=0.35, ge=0.0, le=1.0)  # alpha of the other polyhedra
    ghost_saturation: float = Field(default=0.3, ge=0.0, le=1.0)  # their color's saturation, as a fraction
    ghost_value: float = Field(default=0.95, ge=0.0, le=1.0)  # their color's brightness (HSV value)

    def refs(self) -> list[int | str]:
        return _as_refs(self.shell_of)


class MotionConfig(Frozen):
    """How bonds and polyhedra form and break in a trajectory (the viewer's bake; docs/plans/motion.md §4)."""

    # A bond forms below its rule's max distance and breaks only above max × (1 + hysteresis).
    hysteresis: float = Field(default=0.05, ge=0.0, le=1.0)
    # A form or a break that reverses within this many frames is ignored.
    debounce: int = Field(default=3, ge=0)


class SchemeConfig(Frozen):
    """The color schemes: what the atoms take their color and radius from, and how bonds are colored."""

    # "auto" (VESTA for a crystal, Jmol for a molecule) or a scheme id (color_schemes.scheme_ids).
    atoms: str = AUTO
    # "atoms": each bond is two halves, each in its end atom's color. "gray": the bond material's gray. "white": white.
    bonds: Literal["atoms", "gray", "white"] = "atoms"

    @field_validator("atoms")
    @classmethod
    def _known(cls, value: str) -> str:
        if value != AUTO and value not in scheme_ids():
            raise ValueError(f"scheme.atoms must be auto or one of {', '.join(scheme_ids())}.")
        return value


class SceneConfig(Frozen):
    # The structure file (POSCAR), relative to the config file. `--poscar` overrides it.
    structure: str | None = None
    # LAMMPS type number -> species label, for LAMMPS data and dump files (structure.load_structure). Each label names
    # the element, as a POSCAR species label does.
    types: dict[LammpsType, Annotated[str, AfterValidator(names_an_element)]] = Field(default_factory=dict)
    # A label's own style, keyed by species label; "default" is the last layer under every label.
    elements: dict[str, ElementStyle] = Field(default_factory=dict)
    # The style of every label whose element is the key (an element symbol), under the label's own style: a field a
    # label sets itself wins, a field it leaves out is the scheme's (compile/materials.py resolve_style).
    element_styles: dict[Annotated[str, AfterValidator(_canonical_symbol)], ElementStyle] = Field(default_factory=dict)
    scheme: SchemeConfig = Field(default_factory=SchemeConfig)
    materials: dict[str, MaterialStyle] = Field(default_factory=dict)
    cell: CellConfig = Field(
        default_factory=CellConfig, validation_alias=AliasChoices("cells", "cell"), serialization_alias="cells"
    )
    bonds: list[BondRule] = Field(default_factory=list)
    polyhedra: list[PolyhedronRule] = Field(default_factory=list)
    clusters: list[ClusterRule] = Field(default_factory=list)
    displacements: DisplacementConfig = Field(default_factory=DisplacementConfig)
    labels: LabelsConfig = Field(default_factory=LabelsConfig)
    select: SelectConfig = Field(default_factory=SelectConfig)
    highlight: HighlightConfig = Field(default_factory=HighlightConfig)
    motion: MotionConfig = Field(default_factory=MotionConfig)

    @field_validator("types", mode="before")
    @classmethod
    def _canonical_type_keys(cls, types: Any) -> Any:
        if isinstance(types, dict):
            for key in types:
                if isinstance(key, str):
                    check_type_key(key)
        return types

    @field_validator("materials", mode="before")
    @classmethod
    def _rgba(cls, value: Any) -> Any:
        """Accept RGB or RGBA `base_color` in user materials. A built-in material (DEFAULT_MATERIALS) that leaves its
        base_color out takes its own built-in color, not the generic gray."""
        if not isinstance(value, dict):
            return value
        value = {
            name: {**raw, "base_color": DEFAULT_MATERIALS[name].base_color}
            if isinstance(raw, dict) and "base_color" not in raw and name in DEFAULT_MATERIALS
            else raw
            for name, raw in value.items()
        }
        return {
            name: {**raw, "base_color": coerce_color(raw["base_color"])}
            if isinstance(raw, dict) and "base_color" in raw
            else raw
            for name, raw in value.items()
        }


def referenced_files(raw: Any, *, structure: bool = True) -> list[str]:
    """The file names a compile config names, as written (relative to the config's folder): its structure (unless
    `structure` is False, when another structure file is given), its label file and its displacement file. Works on
    the raw config, before validation, so a config that does not validate still names what it names."""
    if not isinstance(raw, dict):
        return []
    sections = [(raw, "structure")] if structure else []
    sections += [(raw.get("labels"), "file"), (raw.get("displacements"), "data_file")]
    names = [section.get(key) for section, key in sections if isinstance(section, dict)]
    return [name for name in names if isinstance(name, str) and name]


def scene_config_from_dict(data: dict[str, Any]) -> SceneConfig:
    """Validate a config dict (raises ``pydantic.ValidationError``, a ValueError, with key paths)."""
    cfg = SceneConfig.model_validate(data)
    materials: dict[str, MaterialStyle] = {**DEFAULT_MATERIALS, **cfg.materials}
    return cfg.model_copy(update={"materials": materials})


def load_scene_config(path: str | Path) -> SceneConfig:
    """A config file, JSON or TOML (by extension)."""
    raw = read_data(path)
    if not isinstance(raw, dict):
        raise ValueError(f"config file {path} must contain an object (a JSON object or a TOML table).")
    return scene_config_from_dict(raw)


def validate_scene(data: dict[str, Any]) -> SceneDocument:
    """Scene JSON -> SceneDocument; ValueError names the offending key or id."""
    if "schema_version" not in data:
        raise ValueError("Missing required field: schema_version.")
    check_version(data["schema_version"])
    scene = _SCENE.validate_python(data)
    check_references(scene)
    return scene


def scene_to_dict(scene: SceneDocument) -> dict[str, Any]:
    """The validated JSON form of a scene (re-validated: the lists in a frozen scene can still be mutated)."""
    return dataclasses.asdict(validate_scene(dataclasses.asdict(scene)))


def save_scene(scene: SceneDocument, path: str | Path) -> None:
    Path(path).write_text(json.dumps(scene_to_dict(scene), indent=2), encoding="utf-8")


def validate_settings(raw: dict[str, Any]) -> RenderSettings:
    """Render settings JSON (file merged with flags) -> RenderSettings; ValueError names the offending key."""
    settings = _SETTINGS.validate_python(add_alpha(raw))
    check_settings(settings)
    return settings
