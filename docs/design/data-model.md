# Data model

The data model is the plain data that crosses a boundary in gemmy: the atoms of a read, its frames, the trajectory the
read publishes, the scene document the renderers draw, and the config that steers the compile. It has no behavior, so
the page, the CLI and Blender read the same thing.

The model has two homes. [`web/src/core/model/`](../../web/src/core/model) is the TypeScript source (layer 0 in [architecture.md](../architecture.md)); a
file there imports only other files of [`core/model/`](../../web/src/core/model). [`src/gemmy/model/`](../../src/gemmy/model) holds the Python twins, plain frozen stdlib
dataclasses, importable inside Blender (never pydantic, numpy or ase). The model has only small pure helpers: `trajectoryFrame` and `copyFrame` (`frames.ts`), `validateScene` (`scene.ts`), and element helpers (`elements.ts`) on the TypeScript side, plus `Strict`, `from_dict` (`wire.py`), `validate_scene` (`scene.py`), and `load_scene`, `scene_to_dict`, `save_scene` (`scene_file.py`) on the Python side.

## Type graph

```mermaid
classDiagram
    class AtomTable {
        +count number
        +sourceId string[]
        +label string[]
        +element string[]
        +residue Int32Array
        +residues ResidueRecord[]
        +type Int32Array
    }
    class FarMask {
        +cutoff number
        +atoms Int32Array
    }
    class Frame {
        +index FrameIndex
        +cell Cell
        +rawPbc Bool3
        +timestep number
        +positions FramePositions
    }
    class FramePositions {
        +fractions Float32Array
        +imageFlags Int32Array
    }
    class DecodedFrames {
        +count number
        +coords Float64Array
        +ids TextColumn
        +failure ReadFailure
    }
    class TextColumn {
        +bytes Uint8Array
        +start Uint32Array
        +end Uint32Array
    }
    class IdIndex {
        +map Map
        +ids string[]
        +column TextColumn
    }
    class Scene {
        +schema_version number
        +cell CellBox
        +origin Vec3
        +display_box CellBox
        +made_up_box CellBox or null
        +source_comment string
        +rules Rules
        +materials map
        +points Point[]
        +topologies Topology[]
        +atoms Atom[]
        +bonds Bond[]
        +polyhedra Polyhedron[]
        +clusters Cluster[]
        +arrows Arrow[]
    }
    Frame --> FramePositions
    AtomTable ..> FarMask : masked by
    DecodedFrames --> TextColumn : ids
    IdIndex --> TextColumn : column
    Scene --> AtomTable : atoms drawn from
```

The last arrow is by id, not by reference: an atom point carries a `ref` that names a file index (computed points leave `ref` empty), and the scene has no pointer to the table.

```mermaid
flowchart LR
    F[file bytes] --> D[decoder]
    D -->|DecodedRun| N[normalizer]
    N -->|Frame, AtomTable| R[Structure and frames]
    R --> E[run driver + range compile]
    E -->|DrawingPacket, RunRange| S[DecodedCoordinates + ExactStore]
    R --> C[compile]
    CFG[config + defaults.json] --> C
    CFG --> E
    C -->|Scene| P[presenter]
    C -->|Scene| B[Blender renderer]
    S --> P
```

The decoder gives flat arrays with no policy applied; the normalizer applies the read's rules and produces the
frames and the atom table; the compile turns a structure and a config into a scene; the presenter (the viewer) and the
Blender renderer only draw it. Details: [read.md](read.md), [cascade.md](cascade.md), the [engine README](../../web/src/build/engine/README.md),
[presenter.md](presenter.md).

## Identity

Defined in `ids.ts`, `ids.py`.

| Name | Type | Meaning |
|---|---|---|
| `AtomId` | number | An atom's place in the atom table: 0-based, equal to its row in frame 1 in file order (R0). |
| `FrameIndex` | number | 0-based frame number; the file's frame number is `FrameIndex + 1`. |
| `Int3`, `Bool3`, `Rgba` | tuples | Three integers, three flags (periodic axes), a color. |
| `Vec3`, `Color` | tuples | The scene document's two general aliases (`Color` is four numbers). |
| `Interval` | `{start, end}` | Frames `start` up to, not including, `end`. |

The source id is not an `AtomId`. A file may give each atom its own id (a dump's `id` column, a PDB serial); the model keeps it
as `AtomTable.sourceId`, a string as written. The atom's identity is its place in the table, and the source id is only how
later frames find that place (see Invariants).

## Atoms

Defined in `atoms.ts`.

`AtomTable`: one row per atom, in canonical order. It does not change from frame to frame.

| Field | Type | Meaning |
|---|---|---|
| `count` | number | Number of atoms. |
| `sourceId` | `string[]` or null | The file's ids as written, in frame 1's file order; null when the file has none. |
| `label` | `string[]` | The style key per atom (a species label such as `Fe1`). |
| `element` | `string[]` | Element symbol per atom, or `"X"` for an unknown one. |
| `residue` | `Int32Array` or null | Index into `residues` per atom, -1 for none. |
| `residues` | `ResidueRecord[]` | `{name, firstAtom}` per residue. |
| `type` | `Int32Array` or null | LAMMPS type per atom. |

`Name` is a label and its element, the pair a style is keyed by. The candidate search (`web/src/build/engine/batch-candidates.ts`) keys atom kinds with `JSON.stringify([atom.element, atom.label])`, because a label may hold any character.

`FarMask`: the atoms a neighbor search leaves out at one cutoff.

| Field | Type | Meaning |
|---|---|---|
| `cutoff` | number | The search's cutoff, in Å. |
| `atoms` | `Int32Array` | File indices of the atoms too far from the origin for the search to hold, sorted. |

Only an open axis or a missing cell can make an atom far. The atom stays in the table and in every frame; it has no
pairs. `NeighborSource.far(cutoff)` makes the mask, and `buildSites` takes it.

## Frames

Defined in `frames.ts`.

| Type | Field | Type | Meaning |
|---|---|---|---|
| `Cell` | `lattice` | `Float64Array` (9) | Rows a, b, c in Å. On an open axis, the file's or the made-up box's. |
| | `origin` | `Float64Array` (3) | The cell's corner, in Å. Each frame has its own. |
| `FramePositions` | `fractions` | `Float32Array` (3 per atom) | Fractions of `cell.lattice` from `cell.origin`: in [0, 1) on periodic axes, unwrapped on open axes. |
| | `imageFlags` | `Int32Array` (3 per atom) | Whole cells on periodic axes; 0 on open axes. |
| `Frame` | `index` | `FrameIndex` | The frame's place in the file. |
| | `cell` | `Cell` | This frame's cell. |
| | `rawPbc` | `Bool3` | The periodic flags as the file says them. |
| | `timestep` | number or null | The dump's `ITEM: TIMESTEP` value, null for a frame with none. |
| | `positions` | `FramePositions` | As above. |

`CellKind` is `"file"` or `"made-up"`: a made-up box is a cell the file did not give (R27). Every frame has a row for every atom, in atom-table order.

The parse pool and motion worker pass native `Frame` batches (`NativeBatch` in [`web/src/core/model/frames.ts`](../../web/src/core/model/frames.ts); `copyFrame` copies a frame for transfer). `RunDriver` ([`web/src/build/motion/run-driver.ts`](../../web/src/build/motion/run-driver.ts)) packs drawing coordinates into `DrawingPacket`s ([`web/src/build/trajectory/drawing-frames.ts`](../../web/src/build/trajectory/drawing-frames.ts): 16-bit fractions plus sparse whole-cell image events) for `DecodedCoordinates` ([`web/src/view/draw-data/decoded-coordinates.ts`](../../web/src/view/draw-data/decoded-coordinates.ts)), which decodes recent `Frame`s on demand. Per-frame Keep centered translations travel in each range delta and live in `ExactStore.metadata.translation` ([`web/src/view/draw-data/exact-store.ts`](../../web/src/view/draw-data/exact-store.ts)). Legacy projection types `TrajectoryFrame` (`trajectoryFrame`) and `PageFrame` (`store.ts`) still exist in the files but are unused by the live pipeline.

## Trajectory

Defined in `trajectory.ts`.

The read publishes no single revision type. A structure's read gives a `Structure` ([`read/structure/structure.ts`](../../web/src/read/structure/structure.ts): the atoms, the cell and frame 1). A trajectory read streams native `Frame`s into `RunDriver` ([`build/motion/run-driver.ts`](../../web/src/build/motion/run-driver.ts)), which posts packed `DrawingPacket`s to `DecodedCoordinates` ([`view/draw-data/decoded-coordinates.ts`](../../web/src/view/draw-data/decoded-coordinates.ts)) and exact range blocks to `ExactStore` ([`view/draw-data/exact-store.ts`](../../web/src/view/draw-data/exact-store.ts)), while `FrameStore` ([`build/trajectory/store.ts`](../../web/src/build/trajectory/store.ts)) tracks frame counts, timesteps, arrivals, and reading status. The read's failure is a `ReadFailure`: `{frame, stage: "scan" | "decode" | "normalize", text}`.

`ReadNote` records what the read did that the user should know, as one of four kinds:

| Kind | Fields | Meaning |
|---|---|---|
| `dropped-tail` | `kept` | An incomplete last frame was dropped; `kept` frames remain. |
| `half-cell` | `frame`, `atoms` | An atom's link to its parent changed by at least a quarter cell along a periodic axis after minimum-image reduction. |
| `cell-ignored` | `frame` | A cell appeared after frame 1 had none; it is ignored. |
| `far-atom` | `frame`, `atom` | An atom became too far for the neighbor search on this frame (see FarMask). |

Also in the file, with no Python twin because they are the page's side of the read: `TypeMap`, `TypeSignature`,
`TypeCensus`, `TypePreset`, `FormatName`. The read's question (`NeedsInput`) is in [`app/tab/read-input.ts`](../../web/src/app/tab/read-input.ts),
and the cards' answers are `Answers` in [`core/model/session.ts`](../../web/src/core/model/session.ts) (they replace `UserInputs`). [`core/model/config.ts`](../../web/src/core/model/config.ts) holds `InputConvention` (`"wrapped" | "unwrapped"`, the `input.convention` key, R30).

## Scene document

Defined in `scene.ts`, `scene-shapes.ts`, `scene.py`, `wire.py`, `scene_file.py`.

`Scene` (same name in TypeScript and Python) is the JSON geometry input that `scene_to_dict` writes for Blender. Geometry refers to points, topologies, and materials by string key; nothing is copied.

| Field | Type | Meaning |
|---|---|---|
| `schema_version` | number | `SCENE_SCHEMA_VERSION` (6 today, from `src/gemmy/scene_version.json`); a reader of another version refuses the file. |
| `cell` | `CellBox` | The unit cell: `{origin, vectors}`. |
| `origin` | `Vec3` | The structure's source origin. |
| `display_box` | `CellBox` | The window (`cells.box`), set even when it is the unit cell. |
| `made_up_box` | `CellBox` or null | The made-up box when the file had no cell; null otherwise. |
| `source_comment` | string | The structure's comment line. |
| `rules` | `Rules` | `{bonds, polyhedra, clusters}`: rule names in config order (null for an unnamed polyhedron or cluster rule). |
| `materials` | key to `Material` | `{type, base_color, roughness, metallic, alpha}` (Python `MaterialStyle`). |
| `points` | `Point[]` | `{key, element, label?, position, fractional, ref}`. `key` is `"<atom>@<n0>,<n1>,<n2>"` for an atom image or `"c:<cluster key>"` for a computed point. `ref` is the atom reference users type (`"5"` or `"5+1_0_0"`), or `""` for a computed point. |
| `topologies` | `Topology[]` | `{key, kind, points, faces}`: `kind` is `"hull"` or `"ring"`, `key` is `"t:<owner key>"`, and `faces` are index triples into `points`. |
| `atoms`, `bonds`, `polyhedra`, `clusters`, `arrows` | lists | The top-level primitives (below). |

| Primitive | Fields |
|---|---|
| `Atom` | `key, point, radius, material` (`key` equals `point`) |
| `Bond` | `key, entity, points` (`[string, string]`), `rule` (index into `rules.bonds`), `radius, line_style` (`solid`, `dashed`, `dotted`), plus either `material` (whole bond) or `materials` (`[string, string]`, one per endpoint) |
| `Polyhedron` | `key, entity, name, center, ligands, rule, topology, mode` (`topology_locked` or `topology_adaptive`), `material` |
| `Cluster` | `key, entity, members, centroid, rule, topology, material` |
| `Arrow` | `key, entity, point, vector, mode` (`arrow` or `line`), `anchor` (`tail` or `tip`), `radius, material` |

`Constants` (the numbers `gemmy.view` puts in the page) and `Projection` live in `web/src/core/model/page-constants.ts` and are not part of the document. Both twins run the same checks in `validateScene` (`scene.ts`) and `validate_scene` (`scene.py`): key shape, schema version, duplicate keys, key grammar, point/topology/material references, topology ownership, rule indices, face indices, bond materials, atom keys, and enum values. In Python `Strict` (`wire.py`) sets `extra="forbid"`, `from_dict` (`wire.py`) decodes JSON into dataclasses inside Blender, and `load_scene`, `scene_to_dict`, and `save_scene` live in `scene_file.py`.

## Config

Defined in [`build/config/config.ts`](../../web/src/build/config/config.ts), `config.py`, `defaults.json`.

The config is not in [`core/model/`](../../web/src/core/model) (it needs zod and pydantic to validate), but its shape is part of the contract. [`core/model/config.ts`](../../web/src/core/model/config.ts)
holds only `InputConvention`.

| Stage | TypeScript | Python |
|---|---|---|
| Written by the user | `ParsedConfig`: only the keys the user set; absent is undefined, `null` stays null | the TOML or JSON dict |
| Validated | `sceneConfig` (zod strict object) | `SceneConfig` (pydantic, `extra="forbid"`) |
| Resolved | `resolveConfig(parsed)` fills the rest from `defaults.json`; typed `SceneConfig`, then `ResolvedConfig` (periodic flags and Auto scheme resolved against the structure by `withPbc`) | defaults are field defaults read from `DEFAULTS` |

[`src/gemmy/defaults.json`](../../src/gemmy/defaults.json) is the one defaults file, read by both sides. `scene` holds the defaults of the top-level keys
(`structure`, `types`, `elements`, `element_styles`, `bonds`, `polyhedra`, `clusters`); the other tables give a section its
defaults (`bond`, `polyhedron`, `cluster`, `cluster_sizes`, `cells`, `displacements`, `labels`, `select`, `highlight`,
`motion`, `input`, `scheme`, `detection`, `materials`, `material`, `bond_white`, `element_style`, `element_entry`).
The config's top-level keys are `structure`, `types`, `elements`, `element_styles`, `scheme`, `materials`, `cell` (serialized as `cells` by both exporters; the readers accept `cells` and `cell`), `bonds`, `polyhedra`, `clusters`, `displacements`, `labels`, `select`, `highlight`, `motion`,
`input`, `detection`.

Style rules are split after validation ([cascade.md](cascade.md#style-cascade)). A bond or polyhedron rule with both bounds is a
geometry rule and stays in `bonds` or `polyhedra`; one with neither bound is a style rule and moves to `bond_styles` or
`polyhedron_styles`, each in its own order. `bond_styles` and `polyhedron_styles` are not keys a user can write. One bound
alone is an error. The types are `BondRule`, `PolyhedronRule`, `ClusterRule`, `BondStyleRule`, `PolyhedronStyleRule`,
`ElementStyle`, `MaterialStyle` (config's, not the scene's), `CellConfig`, `DisplacementConfig`, `LabelsConfig`,
`SelectConfig`, `HighlightConfig`, `MotionConfig`, `SchemeConfig`.

## Session

Defined in [`core/model/session.ts`](../../web/src/core/model/session.ts) (layer 0, types only); the pure functions over them are in
[`session/`](../../web/src/build/session). Page only: the CLI has no session, so these types have no Python twin.

A tab's session is data: what the user chose for the tab and where its jobs stand. The tab runtime
([`app/tab/tab-runtime.ts`](../../web/src/app/tab/tab-runtime.ts), layer 9) holds that value and the things that run against it
(the tab's read, paused question, trajectory session and graph); the runtime is not data and is not part of the
model. [session.md](session.md) gives the ownership and what an edit runs again.

| Type | Holds | Meaning |
|---|---|---|
| `Source` (`SceneSource`, `PageFile`, `PageStructureSource`, `PageNames`) | where the tab's data came from | A dropped file, a URL, a gist, a gallery example, the served page; a source with an address can be written into the page address. |
| `InputNeed` | `"types" \| "format" \| "label-elements"` | Which question a paused read waits on (`NeedsInput` in `app/tab/read-input.ts` carries the card data). |
| `Answers` | `types`, `format`, `labelElements`, `autoMatch` | What the cards answered; an input of the tab's read graph, beside the source. |
| `EditClass`, `RunEditClass` | `none`, `paint`, `tuning`, `topology`, `normalization`; run: `none`, `paint`, `assembly`, `tuning`, `candidate` | What an edit changes: `EditClass` slices the config for the tab graph; `RunEditClass` routes trajectory edits. |
| `ConfigHistory<Config>` (`ConfigRevision`, `RuleIds`, `StyleIds`, `Edited`) | `revisions`, `at`, `nextId` | The config revisions for undo (revision 0 is as opened), each with its stable session rule ids (`RuleIds`, `StyleIds`). |
| `PanelState` (`BondDraft`, `ShapeDraft`) | `folds`, `bondDraft`, `shapeDraft`, `filter` | The style panel's state for one tab. |

Selection is a live entity (a collection, an entity key and the instance the user picked: [`build/selection/live.ts`](../../web/src/build/selection/live.ts)),
found again in each drawn frame. Its address is `build/selection/address.ts`; the format is frozen because the page address
carries it ([ui.md](../ui.md), "Selection in the address").

## Read hand-offs

Defined in [`read/structure/read-types.ts`](../../web/src/read/structure/read-types.ts), `text-column.ts`, `read/structure/normalize/ids.ts`.

Types the decoder and normalizer pass to each other. Nothing outside the read and [`trajectory/`](../../web/src/build/trajectory) builds them.

| Type | Fields | Meaning |
|---|---|---|
| `TextColumn` | `bytes`, `start`, `end` | A column of words as UTF-8 byte ranges: word k is `bytes[start[k], end[k])`. No string per word; a string is made only for a word that is looked up or kept. |
| `IdIndex` | `map`, `ids`, `column` | Frame 1's ids: id to atom, ids in row order, and the ids as a `TextColumn`. A later frame is compared with the column byte for byte. |
| `CoordinateTriplet` | `name`, `scaled`, `wrapping` | The coordinate columns R3 chooses; `wrapping` is `wrapped`, `unwrapped` or `unspecified`. |
| `BatchHeader` | `format`, `atomCount`, `columns`, `triplet`, `fields` | What one decoder run is cut under. A dump batch can contain several such runs. `fields` flags which of image flags, ids, timesteps, names, elements, types are present. |
| `Batch` | `first`, `refs`, `steps`, `payload`, `governingHeader`, `bytes` | A cut of frames to decode. |
| `DecodedFrames` | `count`, `failure`, `lattice`, `origin`, `pbc`, `coords`, `imageFlags`, `ids`, `names`, `elements`, `types`, `typeLabels`, `massComments`, `residues`, `residueOf`, `masses`, `partial`, `timesteps` | Flat arrays in the header's triplet, no policy applied. `partial` marks a CIF's partly occupied sites. `lattice`, `origin` and `coords` are Float64Array and `pbc` is Uint8Array; `lattice` is 9 per frame, `origin` and `pbc` 3, `coords` 3 per atom per frame. The fields marked "frame 1" in the code (`residues`, `masses`, ...) are read once. |
| `DecodedRun` | `header`, `frames` | One header run of a batch. |
| `DecodeResult` | `runs`, `failure` | The runs in order and the failure that ended the batch. |
| `Decoder`, `DecodeSetup` | | The decoder's interface and what is fixed for the read (`decode`, `decodeWhole`, `close`). |
| `NormalizationChoices` | `periodic`, `convention`, `bondRules` | The part of the config the read needs. |
| `NormalizeContext` | `atoms`, `ids`, `names`, `cellKind`, `madeUpBox`, `periodic`, `convention`, `forest` | Fixed by frame 1; used by every later batch. |
| `NormalizeState` | `last`, `lastExact` | What the normalizer keeps between batches, so a read can checkpoint and go on. |

## Invariants

- File order is the atom order. Frame 1's rows in file order define `AtomId`; nothing is sorted. One exception, on
  both the page and the CLI: a LAMMPS data file's atoms come sorted by id, because fastatoms' data reader sorts in its
  C++ core with no option (ASE sorts by default too); see the upstream ledger's data-order row.
- Ids are text. A source id is compared as the bytes the file wrote: `"7"` and `"007"` differ, and nothing is parsed.
  One hashmap (`IdIndex`) places each row of a later frame; rows already in frame 1's order are compared in place.
- Every frame keeps every atom. Positions are Float32 fractions plus Int32 image flags; the origin belongs to the frame.
- A far atom is masked, not dropped: far atoms stay in the atom table and frames and are excluded from neighbor search. An
  atom first found far after frame 1 gets a `far-atom` note.
- A revision is immutable and append-only. A decoded run reports its valid prefix in `count` and an early failure, when
  present, at frame `first + count`.
- Unknown keys are errors in the config, settings and scene. Validation happens in the outer process; Blender reads
  validated JSON.
- Contract changes (a model type, the scene schema, a golden file) go in their own commit, never mixed with feature work.

The Python twin rule: every exported interface and object-union alias of `ids`, `atoms`, `frames`, `trajectory`, `scene` and
`scene-shapes` has a dataclass under its own name (or the name in `RENAMED`: `Material` is `MaterialStyle`; `CellBox` keeps its name in `wire.py`, and `Point`, `Topology`, `Scene` keep theirs in `scene.py`), or is listed in
`NOT_TWINNED` with a reason. Properties map camelCase to snake_case and must match field for field.
[`tests/base/test_model_twins.py`](../../tests/base/test_model_twins.py) reads the TypeScript with the compiler API and fails on a new unclassified interface.

## See also

- [architecture.md](../architecture.md): the layers and which area owns what.
- [read.md](read.md): decode and normalize. [cascade.md](cascade.md): rules and style. the [engine README](../../web/src/build/engine/README.md): the run compile. [presenter.md](presenter.md): the page. [session.md](session.md): who owns a tab's state.
- [testing.md](../testing.md): the twin test and the golden files.

## References

- [data-model-end-state.md](../plans/data-model-end-state.md): why the model has this shape.
- [data-model-interfaces.md](../plans/data-model-interfaces.md): the interfaces between the parts.
- [phase-1-contract.md](../plans/phase-1-contract.md): the rules the model keeps (its sections 1, 6 and 9).
- [phase-2-contract.md](../plans/phase-2-contract.md): the config split into geometry and style rules.
- [phase-3-contract.md](../plans/phase-3-contract.md): the session's types and the decisions behind them.
