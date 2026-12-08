"""Everything the outer process validates with pydantic: the compile config (user-written, never enters Blender;
JSON aliases and RGB coercion) and, through TypeAdapter on the plain dataclasses, the render settings. JSON keys differ
from field names via aliases."""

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
    SerializerFunctionWrapHandler,
    StrictBool,
    TypeAdapter,
    ValidationInfo,
    field_validator,
    model_serializer,
    model_validator,
)

from .color_schemes import AUTO, scheme_ids
from .config_types import LammpsType, check_type_key, names_an_element
from .datafile import read_data
from .elements import element_symbol
from .model.wire import BondStyle, Color, MaterialStyle
from .settings import RenderSettings, add_alpha, check_settings

# A finite number. pydantic takes inf and nan as floats unless told not to, and an infinite box or limit would make the
# image loop of lattice.box_shifts run forever. The TypeScript schema (config.ts) gives the same messages.
Finite = Annotated[float, Field(allow_inf_nan=False)]
# A distance of a rule: finite and not negative. Bond, polyhedron and cluster windows all check it, and the neighbor
# search radius (bonds.bond_cutoff) is the largest of them, so it is finite too.
Distance = Annotated[float, Field(allow_inf_nan=False, ge=0)]
# A radius of an element or a bond: not negative (zero draws nothing, and is allowed). config.ts gives the same bound.
Radius = Annotated[float, Field(ge=0)]

_DEFAULTS_FILE = Path(__file__).resolve().parent / "defaults.json"
# Every default a config leaves out: one file, which the page bundles too (web/src/build/config/config-resolve.ts). The
# models below take their field defaults from it, so pydantic keeps what the author wrote in `model_fields_set`.
DEFAULTS: dict[str, Any] = json.loads(_DEFAULTS_FILE.read_text(encoding="utf-8"))

_SETTINGS = TypeAdapter(RenderSettings)


class Frozen(BaseModel):
    """Base of the config models: unknown keys are errors, instances are immutable."""

    model_config = ConfigDict(extra="forbid", frozen=True, populate_by_name=True)


def coerce_color(value: Any) -> Any:
    """Accept RGB (3 values) or RGBA (4 values); RGB gets alpha 1.0."""
    if isinstance(value, (list, tuple)) and len(value) == 3:
        return (*value, 1.0)
    return value


def _tuples(value: Any) -> Any:
    """A default from the file as the models hold it: lists become tuples (a color, a range)."""
    if isinstance(value, list):
        return tuple(_tuples(item) for item in value)
    if isinstance(value, dict):
        return {key: _tuples(item) for key, item in value.items()}
    return value


def _material(entry: dict[str, Any]) -> MaterialStyle:
    return MaterialStyle(**{key: _tuples(value) for key, value in entry.items()})


# The color and material of a polyhedron, and of a cluster (drawn as one).
POLYHEDRON_MATERIAL: str = DEFAULTS["polyhedron"]["material"]
# The color of a bond in the "white" scheme (a rule with its own color keeps it).
BOND_WHITE: Color = _tuples(DEFAULTS["bond_white"])
# The built-in materials, under the user's (a user material of the same name replaces the whole entry).
DEFAULT_MATERIALS: dict[str, MaterialStyle] = {name: _material(entry) for name, entry in DEFAULTS["materials"].items()}
# The color of a bond material (the gray of the "gray" bond scheme).
BOND_COLOR: Color = DEFAULT_MATERIALS["bond"].base_color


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


def _sorted_unique(names: list[str]) -> list[str]:
    return sorted(set(names))


# A set of names (a rule's atoms, its ligands, its `except`): at least one, and stored sorted and unique. The items are
# checked as strings before the sort, so a non-string is a field error.
NameList = Annotated[list[str], Field(min_length=1), AfterValidator(_sorted_unique)]


class _FileExceptKey(_Colored):
    """A rule's `excluded` dumps under the file's key `except` when it is set (a keyword cannot be the field name); the
    other fields keep their names, so a dump matches the resolved config (web/src/build/config/config.ts)."""

    @model_serializer(mode="wrap")
    def _except_key(self, handler: SerializerFunctionWrapHandler) -> dict[str, Any]:
        data = handler(self)
        if isinstance(data, dict) and "excluded" in data:
            excluded = data.pop("excluded")
            if excluded is not None:  # an unset `except` is not written, as the resolved config leaves it out
                data["except"] = excluded
        return data


class _PairWindow(_FileExceptKey):
    """A distance window that is optional as a pair (a bond or polyhedron rule): both bounds make a geometry rule,
    neither a style rule (docs/design/cascade.md, "Geometry rules" and "Style cascade"). The keys are `min` and `max`
    (or the field names), as _Window's."""

    min_distance: Distance | None = Field(
        default=None, validation_alias=AliasChoices("min", "min_distance"), serialization_alias="min"
    )
    max_distance: Distance | None = Field(
        default=None, validation_alias=AliasChoices("max", "max_distance"), serialization_alias="max"
    )

    @field_validator("max_distance")
    @classmethod
    def _ordered(cls, value: float | None, info: ValidationInfo) -> float | None:
        low = info.data.get("min_distance")
        if low is not None and value is not None and low > value:
            raise ValueError("min must be <= max.")
        return value

    @model_validator(mode="after")
    def _both_or_neither(self) -> _PairWindow:
        if (self.min_distance is None) != (self.max_distance is None):
            raise ValueError("min and max are both needed for a geometry rule; a rule with neither is a style rule.")
        return self


class BondRule(_PairWindow):
    # The field `excluded` is read from the file's key `except` only; `excluded` is an unknown key.
    model_config = ConfigDict(validate_by_name=False, validate_by_alias=True)
    a: str  # species labels, or element symbols with match "elements"; either orientation
    b: str
    match: RuleMatch = DEFAULTS["bond"]["match"]
    # The labels or element symbols the rule leaves out (CSS's :not). Names are read as the rule's match reads them.
    excluded: NameList | None = Field(
        default=None, validation_alias=AliasChoices("except"), serialization_alias="except"
    )
    radius: Radius = DEFAULTS["bond"]["radius"]
    # Left out, the bond follows the scheme (`scheme.bonds`): two halves in its atoms' colors, or the material's gray.
    color: Color | None = DEFAULTS["bond"]["color"]
    material: str = DEFAULTS["bond"]["material"]
    visible: bool = DEFAULTS["bond"]["visible"]
    style: BondStyle = DEFAULTS["bond"]["style"]  # dashed or dotted, e.g. for hydrogen bonds
    # none: add no atom for this bond. It is still drawn between two atoms that are shown.
    # ends: also show an end that falls outside the box (one hop).
    # polyhedra: ends, plus complete this bond for atoms pulled in as polyhedron ligands (one more hop).
    # Every mode draws the bond once both ends are shown (the bond-closing stage).
    complete: Literal["none", "ends", "polyhedra"] = DEFAULTS["bond"]["complete"]


class PolyhedronRule(_PairWindow):
    model_config = ConfigDict(
        validate_by_name=False, validate_by_alias=True
    )  # the file's key is `except`, as BondRule's
    center: str  # a species label, or an element symbol with match "elements"
    # Species labels, or element symbols with match "elements". A style rule may leave them out: it then styles every
    # hull of its center.
    ligands: frozenset[str] | None = Field(default=None, min_length=1)
    match: RuleMatch = DEFAULTS["polyhedron"]["match"]
    # The labels or element symbols the rule leaves out (CSS's :not). Names are read as the rule's match reads them.
    excluded: NameList | None = Field(
        default=None, validation_alias=AliasChoices("except"), serialization_alias="except"
    )
    min_coordination: int = DEFAULTS["polyhedron"]["min_coordination"]
    max_coordination: int | None = DEFAULTS["polyhedron"]["max_coordination"]
    visible: bool = DEFAULTS["polyhedron"]["visible"]
    # Left out, the polyhedron takes the resolved color of its center label.
    color: Color | None = DEFAULTS["polyhedron"]["color"]
    material: str = DEFAULTS["polyhedron"]["material"]
    name: str | None = DEFAULTS["polyhedron"]["name"]
    # In a trajectory a polyhedron keeps its faces while its ligand set holds; a changed set gives a new polyhedron,
    # with faces from the hull at that run's start (web/src/build/motion-compile/motion-polyhedra.ts). Both modes behave
    # the
    # same: only per_frame_topology differs ({"0": id} for locked, None for adaptive).
    topology_mode: str = DEFAULTS["polyhedron"]["topology_mode"]
    # Also build this polyhedron for centers that are boundary images (e.g. the 8 corner copies).
    image_centers: bool = DEFAULTS["polyhedron"]["image_centers"]
    # Hide the bonds between this polyhedron's center and its ligands, and the center itself, since the polyhedron draws
    # them. A key of the rule, not written into the bonds' own `visible`.
    hide_covered_bonds: bool = DEFAULTS["polyhedron"]["hide_covered_bonds"]

    @model_validator(mode="after")
    def _geometry_needs_ligands(self) -> PolyhedronRule:
        if self.min_distance is not None and self.ligands is None:
            raise ValueError("ligands are needed for a geometry rule.")
        return self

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


# A molecule is any bonded group of 4 or more atoms (a C60 cage is 60); a ring is 5 to 7 members (defaults.json).
CLUSTER_SIZES: dict[str, SizeWindow] = {
    kind: SizeWindow(**window) for kind, window in DEFAULTS["cluster_sizes"].items()
}


class ClusterRule(_Window, _FileExceptKey):
    model_config = ConfigDict(
        validate_by_name=False, validate_by_alias=True
    )  # the file's key is `except`, as BondRule's
    """A cluster: `molecule` is the hull of one bonded group of matching atoms (a C60 cage), `ring` is each
    smallest ring of them, drawn as a fan from its centroid. `atoms` are species labels, or element symbols with
    match "elements". The centroid is a computed point, not an atom."""

    kind: Literal["molecule", "ring"]
    atoms: NameList
    match: RuleMatch = DEFAULTS["cluster"]["match"]
    # The labels or element symbols the cluster leaves out. Names are read as the rule's match reads them.
    excluded: NameList | None = Field(
        default=None, validation_alias=AliasChoices("except"), serialization_alias="except"
    )
    min_size: Annotated[int, Field(ge=3)]  # kind default when left out (CLUSTER_SIZES)
    max_size: Annotated[int, Field(ge=3)] | None  # kind default when left out (CLUSTER_SIZES)
    # A ring only: keep a ring only when every atom lies within RING_FLAT_TOLERANCE of its plane (compile/clusters.py).
    flat: StrictBool = DEFAULTS["cluster"][
        "flat"
    ]  # strict, as the TypeScript schema (z.boolean()) is: 1 and "yes" are refused
    visible: bool = DEFAULTS["cluster"]["visible"]
    # Left out, the cluster takes the resolved color of its first atom label.
    color: Color | None = DEFAULTS["cluster"]["color"]
    material: str = DEFAULTS["cluster"]["material"]
    name: str | None = DEFAULTS["cluster"]["name"]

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
    TS twin is resolvedPeriodic in web/src/build/config/config.ts; both sides take the same rule."""
    return pbc if cell.periodic is None else cell.periodic


def is_molecule(pbc: tuple[bool, bool, bool]) -> bool:
    """The structure's kind by the owner's rule: a molecule when its file makes no axis periodic, else a crystal. The TS
    twin is structureKindOf (web/src/build/schemes/structure-kind.ts), which also calls a structure with residues a
    molecule
    even with a periodic box; the Python readers give no residues (the page's reads are its own), so here the pbc is the
    whole rule."""
    return not any(pbc)


def resolved_whole_molecules(cell: CellConfig, pbc: tuple[bool, bool, bool]) -> bool:
    """Whether molecules are kept whole: cells.whole_molecules when the config sets it, else on for a molecule and off
    for a crystal. The TS twin is wholeMoleculesOf."""
    return is_molecule(pbc) if cell.whole_molecules is None else cell.whole_molecules


class CellConfig(Frozen):
    # The axes the cell repeats along. Left out (null), the structure file's pbc decides (resolved_periodic, R25).
    periodic: tuple[bool, bool, bool] | None = DEFAULTS["cells"]["periodic"]
    cartesian_limits: dict[str, tuple[Finite, Finite]] | None = Field(
        default=_tuples(DEFAULTS["cells"]["limits"]),
        validation_alias=AliasChoices("limits", "cartesian_limits"),
        serialization_alias="limits",
    )

    @field_validator("cartesian_limits")
    @classmethod
    def _axes(cls, value: dict[str, tuple[Finite, Finite]] | None) -> dict[str, tuple[Finite, Finite]] | None:
        bad = sorted(set(value or {}) - {"x", "y", "z"})
        if bad:
            raise ValueError(f"limits axes must be x, y or z; got {bad}.")
        return value

    # Tolerance (fractional units) for wrapping (0.99999 -> 0) and for the inclusive display box.
    eps: float = Field(default=DEFAULTS["cells"]["eps"], ge=0, lt=0.5, allow_inf_nan=False)
    # The window: a range in fractions of the unit cell per axis, which may go below 0 or past 1 on a periodic axis; an
    # axis left out is [0, 1].
    # Atoms on a box face, edge or corner are shown on every equivalent boundary (2, 4 or 8 copies).
    box: dict[str, tuple[Finite, Finite]] = Field(default=_tuples(DEFAULTS["cells"]["box"]))
    # Place each molecule by its center, so it shows whole on the side its center is on (compile/molecules.py). A
    # molecule is a residue when the file gives residues, else a group of atoms joined by the bonds, else one atom. Left
    # out (null), the structure's kind decides: on for a molecule, off for a crystal (resolved_whole_molecules).
    whole_molecules: bool | None = DEFAULTS["cells"]["whole_molecules"]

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
    enabled: bool = DEFAULTS["displacements"]["enabled"]
    style: str = DEFAULTS["displacements"]["style"]
    scale: float = DEFAULTS["displacements"]["scale"]
    data_file: str | None = DEFAULTS["displacements"]["data_file"]
    # Draw arrows on hidden atoms too, e.g. O hidden behind polyhedron corners.
    include_hidden: bool = DEFAULTS["displacements"]["include_hidden"]
    # Only the corners of these polyhedra, e.g. one FeO6: a unit-cell atom index, "5+1_0_0" for the periodic
    # image of atom 5 shifted by +1 along a, or a list of them. Default: highlight.shell_of.
    shell_of: int | str | list[int | str] | None = DEFAULTS["displacements"]["shell_of"]

    def refs(self) -> list[int | str]:
        return _as_refs(self.shell_of)

    # With shell_of: arrows pointing into the polyhedron are drawn outside, head touching the corner.
    inward: Literal["outside", "inside"] = DEFAULTS["displacements"]["inward"]

    @field_validator("data_file", mode="before")
    @classmethod
    def _empty_is_none(cls, value: Any) -> Any:
        return value or None


class LabelsConfig(Frozen):
    """Where site labels come from besides the POSCAR species line (compile side only)."""

    file: str | None = DEFAULTS["labels"][
        "file"
    ]  # .json or .toml mapping source-structure index -> label (compile/labels.py)
    labeler: str | None = DEFAULTS["labels"][
        "labeler"
    ]  # "path/to/file.py:func"; func(structure) -> dict[int, str] | list[str]
    # label -> element symbol (any case). A label with an entry takes that element, over the file's element column and
    # the guess from the atom name (compile/labels.py apply_label_elements).
    elements: dict[str, Annotated[str, AfterValidator(element_symbol)]] = Field(default=DEFAULTS["labels"]["elements"])


class SelectConfig(Frozen):
    """Restrict which atoms are shown. Empty means everything. Bonds/polyhedra only add what they need."""

    labels: list[str] = Field(default=DEFAULTS["select"]["labels"])
    indices: list[int] = Field(default=DEFAULTS["select"]["indices"])  # unit-cell atom indices
    shell_of: int | str | None = DEFAULTS["select"][
        "shell_of"
    ]  # this atom plus its polyhedron ligands: index, or "5+1_0_0" for an image

    def is_active(self) -> bool:
        return bool(self.labels or self.indices or self.shell_of is not None)


def _as_refs(value: int | str | list[int | str] | None) -> list[int | str]:
    if value is None:
        return []
    return list(value) if isinstance(value, list) else [value]


class HighlightConfig(Frozen):
    """Mark polyhedra: they stay solid and every other polyhedron is drawn as a ghost (tinted glass)."""

    # Center atom(s): index, or "5+1_0_0" for an image, or a list of them; also marks displacements.
    shell_of: int | str | list[int | str] | None = DEFAULTS["highlight"]["shell_of"]
    ghost_opacity: float = Field(default=DEFAULTS["highlight"]["ghost_opacity"], ge=0.0, le=1.0)  # alpha of the others
    ghost_saturation: float = Field(
        default=DEFAULTS["highlight"]["ghost_saturation"], ge=0.0, le=1.0
    )  # their saturation
    ghost_value: float = Field(
        default=DEFAULTS["highlight"]["ghost_value"], ge=0.0, le=1.0
    )  # their color's brightness (HSV value)

    def refs(self) -> list[int | str]:
        return _as_refs(self.shell_of)


class MotionConfig(Frozen):
    """How bonds and polyhedra form and break in a trajectory (the viewer's bake; docs/plans/motion.md §4)."""

    # A distance in the hold band inherits the last decision within the window.
    hysteresis: float = Field(default=DEFAULTS["motion"]["hysteresis"], ge=0.0, le=1.0)
    # A form or a break that reverses within this many frames is ignored.
    debounce: int = Field(default=DEFAULTS["motion"]["debounce"], ge=0)
    window: int = Field(default=DEFAULTS["motion"]["window"], ge=1)
    # Each frame is moved so that the main molecule's center of mass sits at the display box's center (the viewer's
    # player; docs/ui.md, "Motion"). Left out (null): on for a molecule, off for a crystal.
    keep_centered: bool | None = DEFAULTS["motion"]["keep_centered"]


class InputConfig(Frozen):
    """How a structure's positions are read (R30): for a format that cannot say whether its positions are wrapped."""

    # "unwrapped": the positions are exact anchors. "wrapped" or left out: the format decides (extended XYZ is wrapped).
    convention: Literal["wrapped", "unwrapped"] | None = DEFAULTS["input"]["convention"]


class SchemeConfig(Frozen):
    """The color schemes: what the atoms take their color and radius from, and how bonds are colored."""

    # "auto" (VESTA for a crystal, Jmol for a molecule) or a scheme id (color_schemes.scheme_ids).
    atoms: str = DEFAULTS["scheme"]["atoms"]
    # "atoms": each bond is two halves, each in its end atom's color. "gray": the bond material's gray. "white": white.
    bonds: Literal["atoms", "gray", "white"] = DEFAULTS["scheme"]["bonds"]

    @field_validator("atoms")
    @classmethod
    def _known(cls, value: str) -> str:
        if value != AUTO and value not in scheme_ids():
            raise ValueError(f"scheme.atoms must be auto or one of {', '.join(scheme_ids())}.")
        return value


class DetectionConfig(Frozen):
    """How bonds are detected from a structure's covalent radii (the page's Detect action)."""

    # A fraction of the covalent-radius sum added to a window's upper end.
    tolerance: float = Field(default=DEFAULTS["detection"]["tolerance"], ge=0.0, le=0.5)
    # Give metal-metal pairs a window too (off by default: their contacts are metallic).
    metal_pairs: bool = DEFAULTS["detection"]["metal_pairs"]


class SceneConfig(Frozen):
    # The structure file (POSCAR), relative to the config file. `--poscar` overrides it.
    structure: str | None = DEFAULTS["scene"]["structure"]
    # LAMMPS type number -> species label, for LAMMPS data and dump files (structure.load_structure). Each label names
    # the element, as a POSCAR species label does.
    types: dict[LammpsType, Annotated[str, AfterValidator(names_an_element)]] = Field(
        default=DEFAULTS["scene"]["types"]
    )
    # A label's own style, keyed by species label; "default" is the last layer under every label.
    elements: dict[str, ElementStyle] = Field(default=DEFAULTS["scene"]["elements"])
    # The style of every label whose element is the key (an element symbol), under the label's own style: a field a
    # label sets itself wins, a field it leaves out is the scheme's (compile/materials.py resolve_style).
    element_styles: dict[Annotated[str, AfterValidator(_canonical_symbol)], ElementStyle] = Field(
        default=DEFAULTS["scene"]["element_styles"]
    )
    scheme: SchemeConfig = Field(default_factory=SchemeConfig)
    materials: dict[str, MaterialStyle] = Field(default_factory=dict)
    cell: CellConfig = Field(
        default_factory=CellConfig, validation_alias=AliasChoices("cells", "cell"), serialization_alias="cells"
    )
    # The geometry rules (both bounds): what the compile reads. The window-less rules are in the style lists below.
    bonds: list[BondRule] = Field(default=DEFAULTS["scene"]["bonds"])
    bond_styles: list[BondRule] = Field(default_factory=list)
    polyhedra: list[PolyhedronRule] = Field(default=DEFAULTS["scene"]["polyhedra"])
    polyhedron_styles: list[PolyhedronRule] = Field(default_factory=list)
    clusters: list[ClusterRule] = Field(default=DEFAULTS["scene"]["clusters"])
    displacements: DisplacementConfig = Field(default_factory=DisplacementConfig)
    labels: LabelsConfig = Field(default_factory=LabelsConfig)
    select: SelectConfig = Field(default_factory=SelectConfig)
    highlight: HighlightConfig = Field(default_factory=HighlightConfig)
    motion: MotionConfig = Field(default_factory=MotionConfig)
    input: InputConfig = Field(default_factory=InputConfig)
    detection: DetectionConfig = Field(default_factory=DetectionConfig)

    @model_validator(mode="before")
    @classmethod
    def _no_style_keys(cls, data: Any) -> Any:
        """The style lists are the window-less rules of `bonds` and `polyhedra`, split after validation: not keys of
        their own."""
        if isinstance(data, dict):
            for key in ("bond_styles", "polyhedron_styles"):
                if key in data:
                    raise ValueError(f"{key}: Extra inputs are not permitted")
        return data

    @model_validator(mode="after")
    def _split_styles(self) -> SceneConfig:
        """Rules with no window are style rules (docs/design/cascade.md, "Style cascade"): each family keeps its
        geometry rules in `bonds` and `polyhedra`, and its style rules in `bond_styles` and `polyhedron_styles`, each in
        its own order."""
        return self.model_copy(
            update={
                "bonds": [rule for rule in self.bonds if rule.min_distance is not None],
                "bond_styles": [rule for rule in self.bonds if rule.min_distance is None],
                "polyhedra": [rule for rule in self.polyhedra if rule.min_distance is not None],
                "polyhedron_styles": [rule for rule in self.polyhedra if rule.min_distance is None],
            }
        )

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
        """Accept RGB or RGBA `base_color` in user materials."""
        if not isinstance(value, dict):
            return value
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
    # A built-in material (DEFAULT_MATERIALS) that leaves its base_color out takes its own built-in color, not the
    # generic gray. The user's other fields replace the built-in entry whole.
    written = data.get("materials") if isinstance(data.get("materials"), dict) else {}
    own: dict[str, MaterialStyle] = {
        name: dataclasses.replace(style, base_color=DEFAULT_MATERIALS[name].base_color)
        if name in DEFAULT_MATERIALS and "base_color" not in written.get(name, {})
        else style
        for name, style in cfg.materials.items()
    }
    return cfg.model_copy(update={"materials": {**DEFAULT_MATERIALS, **own}})


def load_scene_config(path: str | Path) -> SceneConfig:
    """A config file, JSON or TOML (by extension)."""
    raw = read_data(path)
    if not isinstance(raw, dict):
        raise ValueError(f"config file {path} must contain an object (a JSON object or a TOML table).")
    return scene_config_from_dict(raw)


def validate_settings(raw: dict[str, Any]) -> RenderSettings:
    """Render settings JSON (file merged with flags) -> RenderSettings; ValueError names the offending key."""
    settings = _SETTINGS.validate_python(add_alpha(raw))
    check_settings(settings)
    return settings
