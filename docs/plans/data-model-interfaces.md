# The data model as code: types, interfaces and functions

The contract the implementation is written against: the end state (`docs/plans/data-model-end-state.md`, revision 4)
expressed as TypeScript types and function signatures, with their homes and the Python twins. E§n points into the end
state. When this document and the end state disagree, the end state wins and this one is corrected. Each phase's contract
commit (`docs/plans/data-model-transition.md`) lands the part of this file it owns, as real code with fixtures, and pins
the details its "must specify" list names.

Revision 2 put every shared data shape in one place, `web/src/model/` and its Python twin `gemmy/model/` (§0), and
answered Gemini's interfaces review. Revision 3 answers Codex's third audit (`docs/plans/data-model-audit.md`, C3-n
below): published values hold no live handles; molecule members carry their offsets; the per-run machines consume
settled frames only; revisions separate job identity from input compatibility; the read keeps a valid prefix across
every stage; Python's one-frame compile returns the scene document.

Conventions: integers that index atoms are `number` (0-based); per-atom arrays are flat typed arrays (3 per atom for
vectors); every published value is immutable (`readonly`, and frozen typed arrays by convention); a buffer that belongs
to a published value is never transferred (workers get copies or read-only shared memory). Model values are plain data:
no methods, no handles, so they cross the page/worker boundary by structured clone. Source ids are text (names), so they
clone and serialize as they are.

## 0. Where it lives

### 0.1 The central model: `web/src/model/` (layer 0) and `gemmy/model/`

`model/` holds the contract between the three items and the session: every shape that is **published** (a revision),
**held by the session**, or **saved** (a config, `scene.json`), declared once, one file per item. A type that only flows
upward, from its producer to layers above it, stays with its producer: the read's hand-offs (decoder output, normalizer
context), the engine's search and placement contexts and machine states, checkpoints, frame leases, effect runtimes and
renderer internals (§2). A lower layer never needs a higher one for a type (the layer rule,
`docs/architecture.md`).

- **Types, plus the functions that define what the data means:** canonical keys (`keyOf`, `ruleIdKey`, `nameKey`,
  `pairKey`), `unwrappedPosition`, `samplePoints` and `exists`; on the Python side also each shape's validation and its
  stdlib JSON form (`check_references`, `from_dict`, `load_scene` today). Nothing else runs in `model/`.
- **`model/` imports only `model/`,** in one direction: `ids` ← `atoms`, `frames` ← `trajectory`, `config`, `rules` ←
  `style`, `scene` ← `motion`, `revisions`, `scene-file` ← `session`. The boundary test enforces both.
- **Model values are data.** The rule book and the style table are maps; the queries over them are functions in
  `rules/`. Frames are reached through a lease from the session's frame window (`trajectory/`, §2.4), never through a
  value inside a revision.

| File | Holds | Python twin |
|---|---|---|
| `model/ids.ts` | `AtomId`, `FrameIndex`, `Int3`, `Bool3`, `Vec3`, `Interval`, `Rgba` | `gemmy/model/ids.py` |
| `model/atoms.ts` | `AtomTable`, `ResidueRecord`, `Name`; `nameKey` | `gemmy/model/atoms.py` |
| `model/frames.ts` | `Cell`, `CellKind`, `FramePositions`, `Frame`; `unwrappedPosition` | `gemmy/model/frames.py` (outer process) |
| `model/trajectory.ts` | `ReadNote`, `ReadFailure`, `FormatName`, `TypeMap`, `TypeCensus`, `TypePreset` (the phase-1 `TrajectoryRevision`, `TrajectoryStatus`, `NeedsInput` and `UserInputs` are deleted: `Structure`, `ui/read-input.ts`, `Answers`) | `gemmy/model/trajectory.py` (one frame, outer process) |
| `model/config.ts` | `ConfigFile` (the saved form), `UserConfig` (the session's), the rule shapes, `ResolvedConfig`, `WindowSpec`, `MotionTuning`, `ConfigEdit` | `gemmy/model/config.py` (resolved records; parsing stays in `gemmy/config.py`) |
| `model/rules.ts` | `RuleId`, `RuleKey`, `UserRule`, `DetectedRules`, `RuleBook`, `RuleSummary`; `ruleIdKey`, `pairKey` | `gemmy/model/rules.py` |
| `model/style.ts` | `ResolvedStyle`, `StyleTable` | `gemmy/model/style.py` |
| `model/scene.ts` | `AtomImage`, `PointKey`, `InstanceKey`, `EntityKey`, the primitives; `keyOf` | `gemmy/model/scene.py` |
| `model/motion.ts` | `PointRecipe`, `Motion`, `SceneMetadata`; `samplePoints`, `exists` | not twinned (one frame) |
| `model/revisions.ts` | `RevisionInputs`, `Publication`, `SceneMotionRevision`, `StyleRevision`, `ShownRevision` | not twinned |
| `model/scene-file.ts` | `SceneDocument` (`scene.json`) | `gemmy/model/scene_file.py` (today's `gemmy/scene.py`) |
| `model/session.ts` | `Source`, `Sidecar`, `ViewState`, `Selection`, `PanelState`, the session states, `SessionEvent`, `Effect`, `ConfigHistory`, `TabSession` | not twinned |
| `model/memory.ts` | `Budget` | not twinned |

**Python.** Blender-facing model modules (`ids`, `atoms`, `config`, `rules`, `style`, `scene`, `scene_file`) are stdlib
frozen dataclasses with tuples, not lists or dicts, for their fields; numeric buffers are typed by protocol and never
import numpy there. `frames` and `trajectory` belong to the outer process and hold numpy arrays marked read-only
(`flags.writeable = False`). The resolved records carry plain fields: the pydantic `UserConfig` stays in
`gemmy/config.py`, which parses, validates and converts it to them. The twin test compares only the shared records,
through an explicit table of field-name (`elementStyles` / `element_styles`) and wire-encoding mappings.

**Transition 0e** moves what already has this shape, as it is: `web/src/types.ts` (the scene document as the viewer reads
it) becomes `web/src/model/scene-file.ts`, and `gemmy/scene.py` becomes `gemmy/model/scene_file.py`, both under their
schema 5 names. Runtime viewer configuration (`web/src/config.ts`) and the render plan (`gemmy/settings.py`) stay where
they are: they are not data model. Every later model file lands with its phase.

### 0.2 The functions, by layer

| Module | Layer | Holds |
|---|---|---|
| `web/src/model/` | 0 | the shapes (§1); `model/session.ts` holds the session's types and `Source` (§1.11) |
| `web/src/bytes/`, `web/src/scan/` | 0, 1 | open and scan (kept as they are) |
| `web/src/structure/` | 2 | the read's private types, decoders (one adapter per backend), the normalizer, unwrapping, far-atom limits (§2.1) |
| `web/src/rules/` | 3 | config parsing, resolution and export, detection, the rule book and style queries (§2.2) |
| `web/src/engine/` | 4 | the one compile: search and placement contexts, per-frame neighbors, per-run machines, assembly (§2.3) |
| `web/src/trajectory/` | 4 | the read job, batches, the frame window and its leases, replay, checkpoints, credits (§2.4) |
| `web/src/motion/` | 4 | the workers and their protocol |
| `web/src/session/` | 5 | the pure session: the reducer, the read and compile machines, generations, the config history, the edit classifier, undo, adoption (§2.5). No three.js, DOM or workers |
| `web/src/ui/tab-runtime.ts` | 8 | a tab's session value and the runtime that runs its effects against the workers, the stage and the card (§2.5) |
| `web/src/render/`, `web/src/export/`, `web/src/ui/presenter.ts` | 6-8 | readers of the middle contract (§2.6) |

`compile/` and `motion-compile/` today become `engine/` (stages, machines) and `rules/` (config, detection, rule book,
style); `geom` and `compile/lattice` math stays in layer-0 helpers the engine imports. The architecture table gains each
area (`model`, `rules`, `engine`, `session`) in the commit that creates it.

## 1. The model (`web/src/model/`)

### 1.1 `ids.ts`

```ts
export type AtomId = number;                 // canonical, 0-based, place in the atom table
export type FrameIndex = number;             // 0-based; the file's frame number is FrameIndex + 1
export type Int3 = readonly [number, number, number];
export type Bool3 = readonly [boolean, boolean, boolean];
export type Vec3 = readonly [number, number, number];
export type Rgba = readonly [number, number, number, number];
export interface Interval { readonly start: FrameIndex; readonly end: FrameIndex; }   // end exclusive
```

### 1.2 `atoms.ts` and `frames.ts` (E§1.1, §3.1-3.3)

```ts
export interface AtomTable {
  readonly count: number;
  readonly sourceId: readonly string[] | null;   // the file's own ids as written (names, compared as text), frame 1's file order
  readonly label: readonly string[];          // style key per atom
  readonly element: readonly string[];        // element symbol per atom, or "X"
  readonly residue: Int32Array | null;        // index into residues, -1 for none
  readonly residues: readonly ResidueRecord[];
  readonly type: Int32Array | null;           // LAMMPS type per atom
}
export interface ResidueRecord { readonly name: string; readonly firstAtom: AtomId; }
export interface Name { readonly label: string; readonly element: string; }
export function nameKey(name: Name): string;  // canonical; a label may carry any character

export interface Cell {
  readonly lattice: Float64Array;             // 9: rows a, b, c in Å (on an open axis, the file's or the made-up box's)
  readonly origin: Float64Array;              // 3, Å
}
export type CellKind = "file" | "made-up";

// Positions are fractions of `cell.lattice` measured from `cell.origin` on every axis (E§1.1, §3.2-3.3).
export interface FramePositions {
  readonly fractions: Float32Array;          // 3 per atom: in [0, 1) on periodic axes; unwrapped (any value) on open axes
  readonly imageFlags: Int32Array;           // 3 per atom: whole cells on periodic axes; 0 on open axes
}
export interface Frame {
  readonly index: FrameIndex;
  readonly cell: Cell;
  readonly rawPbc: Bool3;                     // as the file says
  readonly timestep: number | null;
  readonly positions: FramePositions;
}

// p(k) = fractions + imageFlags per axis: the unwrapped position (E§3.3)
export function unwrappedPosition(frame: Frame, atom: AtomId, out: Float64Array): Float64Array;   // 3, fractions
```

### 1.3 `trajectory.ts` (E§1)

```ts
export interface TrajectoryRevision {          // what the read publishes: immutable, append-only revisions
  readonly readGeneration: number;
  readonly sequence: number;                    // publication order within the generation
  readonly atoms: AtomTable;
  readonly cellKind: CellKind;
  readonly periodic: Bool3;                     // resolved by normalization: the config's axes, else frame 1's (E§3.1)
  readonly first: Frame;                        // frame 1, retained for the run
  readonly accepted: number;                    // frames 0 .. accepted-1 are normalized and valid; read them by lease (§2.4)
  readonly status: TrajectoryStatus;
  readonly failure: ReadFailure | null;         // failure.frame === accepted
}
export interface TrajectoryStatus {
  readonly scanned: number;                     // frames the scan has found so far
  readonly total: { readonly exact: number | null; readonly estimate: number };
  readonly reading: boolean;
  readonly notes: readonly ReadNote[];
}
export type ReadNote =
  | { readonly kind: "dropped-tail"; readonly kept: number }
  | { readonly kind: "half-cell"; readonly frame: FrameIndex; readonly atoms: readonly AtomId[] }
  | { readonly kind: "cell-ignored"; readonly frame: FrameIndex }
  | { readonly kind: "far-atom"; readonly frame: FrameIndex; readonly atom: AtomId };
export interface ReadFailure { readonly frame: FrameIndex; readonly stage: "scan" | "decode" | "normalize"; readonly text: string; }

export type NeedsInput =                        // what the read may need from the user
  | { readonly need: "format"; readonly choices: readonly FormatName[] }
  | { readonly need: "type-map"; readonly census: TypeCensus; readonly presets: readonly TypePreset[] }
  | { readonly need: "label-elements"; readonly labels: readonly string[] }
  | { readonly need: "topology"; readonly count: number | null };
export interface UserInputs {
  readonly format: FormatName | null;
  readonly typeMap: TypeMap | null;
  readonly labelElements: ReadonlyMap<string, string>;
  readonly topology: Blob | null;
}
// TypeMap, TypeCensus, TypePreset: moved here from structure/types.ts and ui/type-presets.ts (phase 1).
```

### 1.4 `config.ts` (E§2.1)

```ts
// The saved form: what a TOML or JSON config holds, keys as written (Python-valid, snake_case), rules without ids.
export interface ConfigFile { readonly [key: string]: unknown; }   // its fields are the schema in configs/default.json (phase 2 pins the TS type)

// The session's form: the same choices, every field optional (presence is the field being set, at every depth),
// rules carrying their session ids and canonical keys (E§2.3).
export interface UserConfig {
  readonly cells?: Partial<CellChoices>;        // periodic, box, eps, whole molecules, ...
  readonly elements?: Readonly<Record<string, Partial<ElementStyle>>>;        // by label
  readonly elementStyles?: Readonly<Record<string, Partial<ElementStyle>>>;   // by element
  readonly scheme?: Partial<SchemeChoice>;
  readonly materials?: Readonly<Record<string, MaterialStyle>>;
  readonly bonds?: readonly UserRule<BondRule>[];
  readonly polyhedra?: readonly UserRule<PolyhedronRule>[];
  readonly clusters?: readonly UserRule<ClusterRule>[];
  readonly detection?: Partial<Record<DetectKind, boolean>> & { readonly tolerance?: number };
  readonly select?: SelectChoice; readonly highlight?: HighlightChoice;
  readonly labels?: LabelsChoice; readonly displacements?: DisplacementChoice;
  readonly motion?: Partial<MotionChoice>;
  readonly types?: TypeMap;
  readonly input?: { readonly convention?: InputConvention };
  readonly structure?: string;                  // the structure name export writes, as today
}
export type DetectKind = "bonds" | "polyhedra" | "rings";
export type InputConvention = "wrapped" | "unwrapped";   // for formats that cannot say

// The resolved view every later stage reads: derived values filled in, never written back. Plain fields only.
export interface ResolvedConfig {
  readonly periodic: Bool3;                     // from the trajectory revision (E§3.1)
  readonly kind: "crystal" | "molecule";
  readonly scheme: SchemeId;                    // auto resolved
  readonly wholeMolecules: boolean;
  readonly keepCentered: boolean;
  readonly window: WindowSpec;
  readonly tuning: MotionTuning;
  readonly materials: Readonly<Record<string, MaterialStyle>>;   // built-ins merged, not stored
  readonly detect: Readonly<Record<DetectKind, boolean>>;         // enablement wins over list presence (E§2.2)
  readonly select: ResolvedSelect; readonly highlight: ResolvedHighlight;
  readonly labels: ResolvedLabels | null;       // the label sidecar, read
  readonly displacements: ResolvedDisplacements | null;   // the displacement sidecar, read
}
export interface WindowSpec {
  readonly lo: Vec3; readonly hi: Vec3;         // cell fractions
  readonly cut: Bool3;                          // uncut open axes have no bound
  readonly eps: number;                         // cells.eps, fractions
  readonly limits: CartesianLimits | null;
}
export interface MotionTuning { readonly hysteresis: number; readonly debounce: number; }

// One edit, typed by concept (phase 2 lists the variants; each names the config field it changes).
export type ConfigEdit =
  | { readonly edit: "set"; readonly field: ConfigField; readonly value: unknown }
  | { readonly edit: "unset"; readonly field: ConfigField }
  | { readonly edit: "add-rule" | "change-rule"; readonly kind: "bonds" | "polyhedra" | "clusters"; readonly rule: UserRule<unknown> }
  | { readonly edit: "remove-rule"; readonly id: SessionRuleId }
  | { readonly edit: "promote"; readonly key: RuleKey }
  | { readonly edit: "reset-detected"; readonly kind: DetectKind };
```

### 1.5 `rules.ts` (E§2.2-2.3)

```ts
export type SessionRuleId = `u${number}`;        // stable in a TabSession across edits and undo
export type RuleKey = string;                    // canonical content key, one domain for user and detected rules
export interface UserRule<R> { readonly id: SessionRuleId; readonly key: RuleKey; readonly rule: R; }
export type RuleId =                             // what primitives and panels carry
  | { readonly origin: "user"; readonly id: SessionRuleId; readonly key: RuleKey }
  | { readonly origin: "detected"; readonly key: RuleKey };
export function ruleIdKey(id: RuleId): string;   // canonical, for maps

export interface DetectedRule<R> { readonly key: RuleKey; readonly rule: R; }
export interface DetectedRules {
  readonly bonds: readonly DetectedRule<BondRule>[];
  readonly polyhedra: readonly DetectedRule<PolyhedronRule>[];
  readonly rings: readonly DetectedRule<ClusterRule>[];
}

// Resolved over the atom table's names: precedence applied once (label rules over element rules).
export function pairKey(a: Name, b: Name): string;   // canonical and order-free, over nameKey
export interface RuleEntry<R> { readonly id: RuleId; readonly rule: R; readonly visible: boolean; }
export interface RuleBook {
  readonly bonds: ReadonlyMap<string, RuleEntry<BondRule>>;          // by ruleIdKey, in precedence order
  readonly polyhedra: ReadonlyMap<string, RuleEntry<PolyhedronRule>>;
  readonly clusters: ReadonlyMap<string, RuleEntry<ClusterRule>>;
  readonly byPair: ReadonlyMap<string, readonly string[]>;     // pairKey -> bond rules that draw, in order
  readonly named: ReadonlyMap<string, readonly string[]>;      // pairKey -> every rule naming the pair, hidden included
  readonly byCenter: ReadonlyMap<string, readonly string[]>;   // nameKey of a center -> polyhedron rules
  readonly cutoff: ReadonlyMap<string, number>;                // pairKey -> largest max_distance
}
export interface RuleSummary {                   // every rule, including rules that draw nothing (the panel)
  readonly id: RuleId; readonly kind: "bond" | "polyhedron" | "cluster"; readonly drawn: number;
}
```

### 1.6 `style.ts` (E§5.5)

```ts
export interface ResolvedStyle { readonly color: Rgba; readonly radius: number; readonly material: string;
  readonly visible: boolean; readonly opacity: number; }
export interface StyleTable {                     // the paint inputs resolved; a paint edit makes a new one
  readonly atoms: ReadonlyMap<string, ResolvedStyle>;          // by nameKey (label and element)
  readonly bonds: ReadonlyMap<string, ResolvedStyle & { readonly split: boolean; readonly line: BondLine }>;   // by rule
  readonly polyhedra: ReadonlyMap<string, ResolvedStyle & { readonly fromCenter: boolean }>;
  readonly clusters: ReadonlyMap<string, ResolvedStyle>;
  readonly arrows: ReadonlyMap<number, ResolvedStyle & { readonly mode: "arrow" | "line"; readonly anchor: "tail" | "tip" }>;   // by request
  readonly highlight: { readonly selected: ResolvedStyle; readonly ghost: ResolvedStyle };   // which primitives are ghosts: PrimitiveBase.ghost
  readonly materials: Readonly<Record<string, MaterialStyle>>;
}
```

### 1.7 `scene.ts`: keys and primitives (E§5.1-5.2)

```ts
export interface AtomImage { readonly atom: AtomId; readonly shift: Int3; }   // the lattice shift n: drawn at p(k) + n (E§3.5)

export type InstanceKey =
  | { readonly kind: "atom"; readonly image: AtomImage }
  | { readonly kind: "bond"; readonly a: AtomImage; readonly b: AtomImage; readonly rule: RuleId }
  | { readonly kind: "polyhedron"; readonly center: AtomImage; readonly rule: RuleId; readonly epoch: number; readonly hull: number }
  | { readonly kind: "cluster"; readonly rule: RuleId; readonly members: readonly AtomImage[] }
  | { readonly kind: "arrow"; readonly start: AtomImage; readonly request: number };
export type KeyOf<K extends InstanceKey["kind"]> = Extract<InstanceKey, { kind: K }>;
export type PointKey =
  | { readonly kind: "image"; readonly image: AtomImage }
  | { readonly kind: "centroid"; readonly cluster: KeyOf<"cluster"> };

export type EntityKey =
  | { readonly kind: "atom"; readonly atom: AtomId }
  | { readonly kind: "bond"; readonly a: AtomId; readonly b: AtomId; readonly shift: Int3; readonly rule: RuleId }
  | { readonly kind: "polyhedron"; readonly center: AtomId; readonly rule: RuleId }
  | { readonly kind: "cluster"; readonly rule: RuleId; readonly members: readonly AtomId[]; readonly shifts: readonly Int3[] }
  | { readonly kind: "arrow"; readonly atom: AtomId; readonly request: number };

export function keyOf(key: InstanceKey | PointKey | EntityKey): string;   // canonical, for maps and addresses

interface PrimitiveBase<K extends InstanceKey["kind"]> {
  readonly key: KeyOf<K>; readonly entity: Extract<EntityKey, { kind: K }>;
  readonly run: number;                         // index into Motion.runs
  readonly ghost: boolean;                      // drawn with the ghost style (E§3.7)
}
export interface AtomPrimitive extends PrimitiveBase<"atom"> { readonly point: number; }       // index into points
export interface BondPrimitive extends PrimitiveBase<"bond"> { readonly a: number; readonly b: number; }
export interface PolyhedronPrimitive extends PrimitiveBase<"polyhedron"> { readonly center: number; readonly ligands: Int32Array;
  readonly faces: Uint32Array; }                // one hull per key: a new hull in the same epoch is a new key (hull + 1)
export interface ClusterPrimitive extends PrimitiveBase<"cluster"> { readonly centroid: number; readonly members: Int32Array;
  readonly faces: Uint32Array; }
export interface ArrowPrimitive extends PrimitiveBase<"arrow"> { readonly start: number; readonly vector: Float64Array; }
```

### 1.8 `motion.ts`: sampling and metadata (E§5.3)

```ts
export interface PointRecipe {                  // how a point is sampled
  readonly key: PointKey;
  readonly atom: AtomId;                         // -1 for a centroid
  readonly shift: Int3;                          // the image's lattice shift: group shift + member offset (E§3.4)
  readonly members: Int32Array | null;           // centroid: point indices
  readonly run: number;                          // index into Motion.runs: when the point exists
}
export interface Motion {
  readonly points: readonly PointRecipe[];
  readonly runs: readonly (readonly Interval[])[];   // per point and per primitive
  readonly centering: Float64Array | null;       // 3 per frame, fractions, frames 0 .. watermark-1 (24 B a frame)
  readonly watermark: FrameIndex;                // exclusive: frames before it are settled
}
// The one sampling function every renderer uses (E§3.6, §5.3). Frames come from a lease (§2.4);
// at alpha = 0 `next` may be null (an integer frame needs no successor).
export function samplePoints(motion: Motion, at: Frame, next: Frame | null, alpha: number, out: Float32Array): Float32Array;   // Cartesian, 3 per point
export function exists(motion: Motion, run: number, k: FrameIndex): boolean;

export interface SceneMetadata {
  readonly atoms: { readonly label: readonly string[]; readonly element: readonly string[];
    readonly sourceId: readonly string[] | null; readonly residue: Int32Array | null;
    readonly residues: readonly ResidueRecord[] };
  readonly frameInfo: {                          // per frame, 0 .. watermark-1
    readonly timestep: Float64Array | null;
    readonly cells: Float64Array;                // 12 per frame: lattice 9, origin 3
    readonly displayBoxes: Float64Array;         // 6 per frame: the window's Cartesian bounds (uncut axes: the atoms' extent)
  };
  readonly rules: readonly RuleSummary[];
  readonly madeUpBox: boolean;
}
```

### 1.9 `revisions.ts` (E§4.3, §5.4)

```ts
export interface RevisionInputs {               // compatibility: what a revision was made from
  readonly tab: string;
  readonly readGeneration: number;
  readonly topology: string;                    // hash of the topology inputs (rules' structural fields, window, selection, ...)
  readonly tuning: string;                      // hash of the tuning inputs
}
export interface Publication {                  // identity and order, apart from compatibility
  readonly job: number;                         // the compile or style job that made it; one current job per kind
  readonly sequence: number;                    // order within the job
  readonly coverage: Interval;                  // frames compiled
}
export interface SceneMotionRevision {
  readonly inputs: RevisionInputs; readonly publication: Publication;
  readonly version: number;                     // topology version
  readonly rules: string;                       // hash of the rule ids the primitives carry (style compatibility)
  readonly atoms: readonly AtomPrimitive[]; readonly bonds: readonly BondPrimitive[];
  readonly polyhedra: readonly PolyhedronPrimitive[]; readonly clusters: readonly ClusterPrimitive[];
  readonly arrows: readonly ArrowPrimitive[];
  readonly motion: Motion;
  readonly metadata: SceneMetadata;
}
export interface StyleRevision {
  readonly tab: string; readonly job: number;
  readonly style: string;                       // hash of the paint inputs
  readonly rules: string;                       // the rule-id hash it resolves; it shows with any scene of the same hash
  readonly table: StyleTable;
}
export interface ShownRevision { readonly scene: SceneMotionRevision; readonly style: StyleRevision; }
```

### 1.10 `scene-file.ts`: `scene.json` (E§5.6)

```ts
// The one-frame scene document: what Python's compile returns, what the page writes from a committed frame, and what
// Blender reads. Schema 5 today (moved by 0e from web/src/types.ts); schema 6 in phase 4c.
export interface SceneDocument {
  readonly schema_version: 6;
  readonly points: readonly { readonly key: string; readonly position: Vec3;
    readonly atom: number; readonly label: string; readonly element: string }[];
  readonly primitives: { readonly atoms: readonly FileAtom[]; readonly bonds: readonly FileBond[];
    readonly polyhedra: readonly FilePolyhedron[]; readonly clusters: readonly FileCluster[];
    readonly arrows: readonly FileArrow[] };      // records pinned by phase 4 (canonical keys for reopening, resolved style each)
  readonly rules: readonly { readonly id: string; readonly key: string }[];   // positional ids, file-local
  readonly materials: Readonly<Record<string, MaterialStyle>>;
  readonly cell: CellBox; readonly display_box: CellBox; readonly made_up_box: boolean;
}
```

Python: `gemmy/model/scene_file.py` holds `SCENE_SCHEMA_VERSION` (the one source; the page reads it from Python and the
TS tests from a generated constant), the frozen dataclasses, `check_references`, `from_dict` and `load_scene`; Blender
reads it with `from_dict`.

### 1.11 `session.ts` (E§7)

Phase 3 (P3-0) trimmed these to what the contract uses; the file is `web/src/model/session.ts` and it is the source. `Source` and its
companion types move there from `scene/source.ts`. The config type is a parameter (`ConfigHistory<Config>`), since layer 0 cannot import
the config at layer 3, and the panel's drafts are plain data.

```ts
export type Source =
  | { readonly kind: "file"; readonly file: Blob; readonly name: string } | { readonly kind: "url"; readonly url: string }
  | { readonly kind: "gist"; readonly gist: string; readonly file: string } | { readonly kind: "served"; readonly path: string };
export interface Sidecar { readonly role: "config" | "labels" | "displacements" | "topology"; readonly source: Source; }
export interface ViewState { readonly target: Vec3; readonly position: Vec3; readonly up: Vec3; readonly zoom: number; }
export interface Selection { readonly entity: EntityKey; readonly picked: InstanceKey; }
export interface PanelState {                     // per tab, keyed by rule id
  readonly folds: ReadonlySet<string>;
  readonly drafts: ReadonlyMap<string, unknown>;
}

export type ReadState =
  | { readonly state: "opening" } | { readonly state: "needs-input"; readonly need: NeedsInput }
  | { readonly state: "structure" } | { readonly state: "reading" } | { readonly state: "done" }
  | { readonly state: "failed"; readonly failure: ReadFailure } | { readonly state: "stopped" };
export type CompileState =
  | { readonly state: "frame-one" } | { readonly state: "growing" } | { readonly state: "settled" }
  | { readonly state: "retuning" } | { readonly state: "failed"; readonly error: string };
export type PlaybackState = { readonly state: "paused" } | { readonly state: "playing" } | { readonly state: "holding" };
export type EndMode = "loop" | "once";

export interface ConfigHistory { readonly revisions: readonly UserConfig[]; readonly at: number;
  readonly nextRuleId: number; }

export interface TabSession {
  readonly id: string;
  readonly source: Source; readonly sidecars: readonly Sidecar[]; readonly answers: UserInputs;
  readonly jobs: { readonly read: number; readonly compile: number; readonly style: number };   // current job per kind
  readonly read: ReadState; readonly compile: CompileState;
  readonly playback: PlaybackState; readonly speed: number; readonly endMode: EndMode;
  readonly trajectory: TrajectoryRevision | null;
  readonly config: ConfigHistory;                // revisions with undo
  readonly detected: DetectedRules | null;       // the reset baseline for promoted rules
  readonly rules: RuleBook | null;
  readonly shown: ShownRevision | null;          // the adopted revision on show
  readonly building: RevisionInputs | null;      // a replacement under way
  readonly selection: Selection | null;
  readonly panel: PanelState;
  readonly view: ViewState; readonly head: { readonly t: number; readonly target: number | null };
}

export type EditClass = "normalization" | "topology" | "tuning" | "paint";
export type SessionEvent =
  | { readonly event: "answer"; readonly answers: Partial<UserInputs> }
  | { readonly event: "read-paused"; readonly need: NeedsInput }
  | { readonly event: "read-revision"; readonly revision: TrajectoryRevision }
  | { readonly event: "read-failed"; readonly job: number; readonly failure: ReadFailure }
  | { readonly event: "source-updated" }                                 // live reload
  | { readonly event: "retry" }
  | { readonly event: "edit"; readonly edit: ConfigEdit } | { readonly event: "undo" } | { readonly event: "redo" }
  | { readonly event: "compile-revision"; readonly revision: SceneMotionRevision }
  | { readonly event: "compile-failed"; readonly job: number; readonly error: string }
  | { readonly event: "style-revision"; readonly revision: StyleRevision }
  | { readonly event: "pick"; readonly key: InstanceKey | null }
  | { readonly event: "view"; readonly view: ViewState }
  | { readonly event: "panel"; readonly panel: PanelState }
  | { readonly event: "play" | "pause" } | { readonly event: "seek"; readonly t: number }
  | { readonly event: "tick"; readonly now: number }
  | { readonly event: "speed"; readonly speed: number } | { readonly event: "end-mode"; readonly endMode: EndMode }
  | { readonly event: "close" };
export type Effect =                              // what the reducer asks the tab runtime to do
  | { readonly effect: "start-read"; readonly job: number }
  | { readonly effect: "resume-read"; readonly job: number; readonly answers: UserInputs }
  | { readonly effect: "start-compile"; readonly job: number; readonly inputs: RevisionInputs; readonly fromFrame: FrameIndex | null }
  | { readonly effect: "retune"; readonly job: number; readonly inputs: RevisionInputs; readonly tuning: MotionTuning }
  | { readonly effect: "resolve-style"; readonly job: number }
  | { readonly effect: "request-frames"; readonly interval: Interval }
  | { readonly effect: "cancel"; readonly kind: "read" | "compile" | "style"; readonly job: number };
```

The presenter's state is held by the tab runtime beside the session value (§2.5), not inside it: the session layer sits
below the page.

### 1.12 `memory.ts` (E§1.5)

```ts
export interface Budget { readonly bytes: number; readonly frames: number; readonly atoms: number;
  readonly images: number; readonly sidecarBytes: number; readonly candidates: number; }
```

## 2. The functions, by layer

### 2.1 Read: open, scan, cut, decode, normalize (`structure/`, layer 2; E§1.2)

The read's hand-offs are private to it and live in `structure/read-types.ts` (`trajectory/` at layer 4 imports them).
Every stage returns a valid prefix plus an indexed failure, so the frames before a failing one land whichever stage
fails.

```ts
// bytes/ (kept): open
export interface ByteSource { readonly size: number; readonly seekable: boolean;
  slice(from: number, to: number): Promise<Uint8Array>; stream(from?: number): AsyncIterable<Uint8Array>; }
export function openSource(file: Blob): Promise<ByteSource>;

// scan/ (kept): FrameRef, ScanCursor, createScanner, frameText. A push that throws still hands over the refs accepted
// before the failing line (phase 1 fixes driver.ts's drain order).
export interface ScanResult { readonly refs: readonly FrameRef[]; readonly failure: ReadFailure | null; }

// the head: decides format and kind (on its first push, or with lookahead until a push decides), reads frame 1
export interface HeadResult {
  readonly format: FormatName;
  readonly kind: "structure" | "trajectory";
  readonly refs: readonly FrameRef[];
  readonly cursor: ScanCursor | null;
  readonly gzipStream: AsyncIterator<Uint8Array> | null;   // owned by the read from here on
  readonly header: BatchHeader;
  readonly first: DecodedFrames;                            // frame 1, decoded
}
export interface PausedRead {                               // a prompt that keeps everything read so far
  readonly need: NeedsInput;
  resume(answers: UserInputs): Promise<HeadResult | PausedRead>;   // no rescan, no second decompression
  cancel(): void;                                           // releases the cursor, buffers and gzip stream
}
export function readHead(source: ByteSource, name: string, answers: UserInputs): Promise<HeadResult | PausedRead>;

// cut: a batch never spans a change of governing header (columns, atom count, cell form); each batch has one header
export interface BatchHeader {
  readonly format: FormatName;
  readonly atomCount: number;
  readonly columns: readonly string[] | null;               // dump and extended XYZ columns
  readonly triplet: CoordinateTriplet;                     // R3's choice from the columns (chooseTriplet), made before decoding
  readonly fields: { readonly imageFlags: boolean; readonly ids: boolean; readonly timesteps: boolean;
    readonly names: boolean; readonly elements: boolean; readonly types: boolean };
}
export interface CoordinateTriplet {                        // LAMMPS x/xs/xu/xsu; fractional formats are scaled
  readonly name: string;
  readonly scaled: boolean;
  readonly wrapping: "wrapped" | "unwrapped" | "unspecified";   // unspecified: the format cannot say (extended XYZ)
}
export interface Batch {
  readonly first: FrameIndex;
  readonly refs: readonly FrameRef[] | null;               // text formats
  readonly steps: { readonly from: number; readonly to: number } | null;  // binary formats
  readonly payload: { readonly file: Blob; readonly from: number; readonly to: number }
    | { readonly bytes: Uint8Array; readonly from: number };   // `from`: the file offset of bytes[0]
  readonly governingHeader: Uint8Array | null;             // a header outside the batch's span (a fixed-cell XDATCAR's)
  readonly bytes: number;                                  // for credit accounting
}

// decode: one adapter per backend; flat arrays per the batch header, no policy
// Words kept as where they are in UTF-8 bytes, not a string each: a dump's ids are read in place from its batch's bytes, so
// a frame's ids are compared with frame 1's byte for byte (phase-1 contract §6.1, §7.2).
export interface TextColumn {
  readonly bytes: Uint8Array;                              // UTF-8; word k is bytes[start[k], end[k])
  readonly start: Uint32Array;
  readonly end: Uint32Array;
}
export interface DecodedFrames {
  readonly count: number;                                  // frames decoded: a valid prefix of the batch
  readonly failure: ReadFailure | null;                    // at frame first + count, when the batch did not finish
  readonly lattice: Float64Array;                          // 9 per frame
  readonly origin: Float64Array;                           // 3 per frame
  readonly pbc: Uint8Array;                                // 3 per frame
  readonly coords: Float64Array;                           // 3 per atom per frame, in the header's triplet
  readonly imageFlags: Int32Array | null;                  // 3 per atom per frame
  readonly ids: TextColumn | null;                         // per atom per frame, as written, read in place (structure/text-column.ts)
  readonly names: readonly string[] | null;                // per atom per frame where the format stores them per frame (R16); else frame 1 only (atom-length, null in later batches)
  readonly elements: readonly string[] | null;             // per atom per frame, separate evidence from names (R8-R13)
  readonly types: Int32Array | null;                       // per atom per frame
  readonly typeLabels: ReadonlyMap<number, string> | null; // LAMMPS type labels, frame 1
  readonly massComments: ReadonlyMap<number, string> | null;   // LAMMPS Masses comments, frame 1
  readonly residues: readonly ResidueRecord[] | null;      // frame 1
  readonly residueOf: Int32Array | null;                   // frame 1
  readonly masses: Float64Array | null;                    // frame 1
  readonly occupancies: Float32Array | null;               // CIF partial occupancies, frame 1
  readonly timesteps: Float64Array | null;
}
// A decoder is made once per read and keeps what every batch needs (the type choice, the topology, an open chemfiles
// reader, so an XTC's header is scanned once). The scanner does not record a dump frame's columns, so a batch may span a
// header change: decode returns one DecodedFrames per header run, in order, each with its own BatchHeader; a failure
// ends the list and is returned beside the runs, so a failure before any good frame still has a place. Files read whole (PDB, GRO, CIF, POSCAR, a data file) go through decodeWhole.
export interface DecodedRun { readonly header: BatchHeader; readonly frames: DecodedFrames; }
export interface DecodeSetup {
  readonly format: FormatName;
  readonly name: string;
  readonly typeChoice: TypeChoice | null;                  // the LAMMPS type map, when one applies
  readonly topology: { readonly bytes: Uint8Array; readonly format: FormatName } | null;
  readonly coordinates: "direct" | "cartesian" | null;     // a POSCAR or XDATCAR's row form
}
export interface Decoder {
  readonly backend: "fastatoms" | "chemfiles";
  decode(batch: Batch): Promise<{ readonly runs: readonly DecodedRun[]; readonly failure: ReadFailure | null }>;
  decodeWhole(bytes: Uint8Array): Promise<{ readonly header: BatchHeader; readonly frames: DecodedFrames }>;
  close(): void;                                           // releases the open reader
}
export function createDecoder(setup: DecodeSetup): Promise<Decoder>;   // loads the backend's module once

// normalize: the reading rules, once (E§1.2, §3.2)
export interface NormalizationChoices {                    // the part of the config the read needs
  readonly periodic: Bool3 | null;                         // cells.periodic
  readonly convention: InputConvention | null;             // input.convention
  readonly bondRules: readonly BondRuleWindow[];           // the config's bond rules: R17's walk links them too
}
export interface BondRuleWindow { ... }   // structure/unwrap-forest.ts: a, b (a label or an element), min, max
export function normalizationChoices(config: UserConfig): NormalizationChoices;
export interface NormalizeContext {                        // fixed by the head
  readonly atoms: AtomTable;
  readonly ids: IdIndex | null;                            // frame 1's id -> atom hashmap; every frame's rows are placed by it (R16)
  readonly names: readonly string[] | null;                // frame 1's names as decoded, canonical order (R16's comparison)
  readonly cellKind: CellKind;
  readonly madeUpBox: Cell | null;
  readonly periodic: Bool3;                                // choices.periodic, else frame 1's
  readonly convention: InputConvention;
  readonly forest: UnwrapForest;                           // R17's molecule-aware walk, from frame 1, config-free
}
export interface NormalizeState { readonly last: Frame | null; readonly lastExact: Frame | null; }  // checkpointable
export function normalizeHead(head: HeadResult, choices: NormalizationChoices, answers: UserInputs,
): { context: NormalizeContext; frame: Frame; notes: ReadNote[] };
export function normalizeBatch(                            // checks R16 on every frame against context.atoms
  batch: DecodedFrames, header: BatchHeader, first: FrameIndex, context: NormalizeContext, state: NormalizeState,
): { frames: Frame[]; state: NormalizeState; notes: ReadNote[]; failure: ReadFailure | null };

export function unwrappedStep(a: Frame, b: Frame, atom: AtomId, out: Float64Array): Float64Array;   // p(b) - p(a)
```

The order is: the head is read and normalized with the normalization choices only; the config is resolved afterwards
from the trajectory revision (§2.2). Nothing in the read needs the resolved config. Normalization first reconstructs each
atom's exact source position from the chosen triplet and its flags, then stores it on the resolved axes: on an axis the
config opens, the flags are folded into the fraction, so the override never loses the exact position (E§10, 3).

### 2.2 Config, detection, rules and style (`rules/`, layer 3; E§2)

```ts
export function parseConfig(file: ConfigFile, ids: { next: number }): { config: UserConfig; next: number } | ConfigError;   // aliases and errors as today
export function resolveConfig(config: UserConfig, trajectory: TrajectoryRevision, sidecars: ResolvedSidecars): ResolvedConfig;
export function exportConfig(config: UserConfig, detected: DetectedRules, extras: ExportExtras): string;   // page only; TOML/JSON
export function classifyEdit(edit: ConfigEdit): EditClass;
export function applyEdit(history: ConfigHistory, edit: ConfigEdit, detected: DetectedRules | null): ConfigHistory;

export function detectRules(atoms: AtomTable, frame1: Frame, view: ResolvedConfig): DetectedRules;   // page only

export function resolveRules(config: UserConfig, view: ResolvedConfig, detected: DetectedRules, names: readonly Name[]): RuleBook;
// Queries over the rule book's maps (phase 2 states, per query, whether hidden rules count):
export function bondRulesOf(book: RuleBook, a: Name, b: Name): readonly RuleId[];        // drawing rules, in order
export function drawingBondRule(book: RuleBook, a: Name, b: Name, distance: number): RuleId | null;  // Float32 edges, inclusive
export function labelRuleNames(book: RuleBook, a: Name, b: Name): boolean;               // a label rule, visible or hidden, names the pair
export function centerRulesOf(book: RuleBook, center: Name): readonly RuleId[];          // label rules take the whole center
export function takes(book: RuleBook, rule: RuleId, ligand: Name): boolean;
export function linkRulesOf(book: RuleBook, a: Name, b: Name): readonly RuleId[];
export function cutoff(book: RuleBook, a: Name, b: Name): number;

export function resolveStyle(config: UserConfig, view: ResolvedConfig, rules: RuleBook, names: readonly Name[]): StyleTable;
export function atomStyle(table: StyleTable, name: Name): ResolvedStyle;
export function bondStyle(table: StyleTable, rule: RuleId, a: Name, b: Name): { readonly a: ResolvedStyle; readonly b: ResolvedStyle };
export function polyhedronStyle(table: StyleTable, rule: RuleId, center: Name): ResolvedStyle;
```

Python: the pydantic `UserConfig` stays in `gemmy/config.py` (presence is `model_fields_set`) and converts to the
`gemmy/model/config.py` records; `resolve_config`, `resolve_rules` (over exported user rules; no detection) and
`resolve_style` are the twins. Export is page-only.

### 2.3 The engine (`engine/`, layer 4; E§3-4)

Private to the engine: the search and placement contexts, per-frame neighbors, machine states, assembly and checkpoints.

```ts
// engine/context.ts. Frame-1 bootstrap: the search context needs no placement, so frame 1's neighbors are searched
// first and the placement context is built from them.
export interface SearchContext {                // immutable per compile job
  readonly names: readonly Name[];              // per atom
  readonly rules: RuleBook;
  readonly periodic: Bool3;
  readonly band: Vec3;                          // per axis, fractions; 0 on uncut open axes (phase 4 pins the value)
  readonly farMask: FarMask;                    // atoms excluded from search, per cutoff (E§3.8); { cutoff: number; atoms: Int32Array }, sorted file indices (model/atoms.ts; landed 1d)
}
export function searchContext(trajectory: TrajectoryRevision, view: ResolvedConfig, rules: RuleBook): SearchContext;

export type PlacementGroupId =
  | { readonly kind: "atom"; readonly atom: AtomId }
  | { readonly kind: "molecule"; readonly molecule: number }
  | { readonly kind: "fragment"; readonly molecule: number; readonly lowest: AtomId };
export interface Molecule {
  readonly members: Int32Array;                 // atoms
  readonly offsets: Int32Array;                 // 3 per member: whole cells along the frame-1 bond-shift tree from the lowest atom (E§3.4)
  readonly residueGroup: boolean;               // joined by membership, never dissociates
}
export interface PlacementContext {
  readonly molecules: readonly Molecule[];
  readonly moleculeOf: Int32Array;              // per atom, -1 for none
  readonly infinite: Uint8Array;                // per atom: in an infinite component (frame 1), placed alone for the run
  readonly wholeMolecules: boolean;
  readonly window: WindowSpec;
  readonly centering: CenteringSpec | null;
}
export interface CenteringSpec {
  readonly reference: number | "all-atoms";     // molecule index
  readonly target: Vec3;                        // fractions; the frame-1 center on uncut open axes
}
export function placementContext(search: SearchContext, trajectory: TrajectoryRevision, frame1: FrameNeighbors,
  view: ResolvedConfig): PlacementContext;

// engine/per-frame.ts: stateless, run in the pool; nothing here reads another frame
export interface CandidatePairs {               // within the named cutoffs, widened to the tuning band
  readonly i: Int32Array; readonly j: Int32Array;
  readonly bondShift: Int32Array;               // 3 per pair: S_ij on the unwrapped basis (E§3.6), range-checked
  readonly distance: Float32Array;
}
export interface FrameNeighbors {
  readonly frame: FrameIndex;
  readonly pairs: CandidatePairs;
  readonly farAtoms: Int32Array;                // excluded on this frame (a late far atom, with a note)
}
export function frameNeighbors(frame: Frame, search: SearchContext): FrameNeighbors;

// engine/run/: ordered machines. A machine steps frame k only once the machine before it has settled k, so every
// step's output is final and nothing downstream is ever revised. The cost is latency: each stage's frontier trails
// its input by at most its debounce. emit returns what settled since the last emit, including the settled prefix of
// runs still open.
export interface RunContext {
  readonly search: SearchContext; readonly placement: PlacementContext;
  readonly tuning: MotionTuning; readonly select: ResolvedSelect; readonly highlight: ResolvedHighlight;
  readonly displacements: ResolvedDisplacements | null;
}
export interface Settled<Runs> { readonly runs: Runs; readonly settledEnd: FrameIndex; }   // runs clipped to settledEnd, open ones marked
export interface RunMachine<State, In, Step, Runs> {
  start(context: RunContext): State;
  step(state: State, input: In): { readonly state: State; readonly out: Step };   // one settled frame
  emit(state: State): { readonly state: State; readonly settled: Settled<Runs> };
  frontier(state: State): FrameIndex;            // exclusive: frames before it are settled
  flush(state: State): Settled<Runs>;            // end of file or failure; called in machine order
}

export interface DrawnBond { readonly i: AtomId; readonly j: AtomId; readonly bondShift: Int3; readonly rule: RuleId; }
export interface DrawnFrame {
  readonly frame: FrameIndex;
  readonly bonds: readonly DrawnBond[];          // drawn by bond rules
  readonly links: readonly DrawnBond[];          // polyhedron links, held per rule on their own (E§4.2)
  readonly hidden: readonly DrawnBond[];         // hidden rules: they draw nothing but join molecules and pull (E§3.4)
}
export interface DrawnPair extends DrawnBond { readonly runs: readonly Interval[]; }
export interface PlacementGroup { readonly id: PlacementGroupId; readonly members: Int32Array; readonly offsets: Int32Array; }
export interface GroupFrame { readonly frame: FrameIndex; readonly groups: readonly PlacementGroup[] | null; }   // null: every atom placed alone
export interface FragmentRun extends PlacementGroup { readonly runs: readonly Interval[]; }
export interface PlacedImage { readonly image: AtomImage; readonly origin: "placed" | "pulled"; readonly hop: number; }
export interface ImageFrame { readonly frame: FrameIndex; readonly images: readonly PlacedImage[]; }
export interface ImageRun { readonly image: AtomImage; readonly origin: "placed" | "pulled"; readonly runs: readonly Interval[]; }

// The drawing machine (kept from motion-compile/connectivity.ts, with rule ids)
export type DrawingMachine = RunMachine<DrawingState, FrameNeighbors, DrawnFrame, readonly DrawnPair[]>;
// Molecules over time: intra-molecule connectivity, fragments and rejoins; members keep their offsets
export type FragmentMachine = RunMachine<FragmentState, { neighbors: FrameNeighbors; drawn: DrawnFrame }, GroupFrame, readonly FragmentRun[]>;
// Keep centered: one translation per frame (fractions), on members' positions plus offsets
export type CenteringMachine = RunMachine<CenteringState, { frame: Frame; groups: GroupFrame }, Vec3, Float64Array>;
// Image existence: images in the window, band before smoothing (E§3.5)
export type ImageMachine = RunMachine<ImageState, { frame: Frame; translation: Vec3; groups: GroupFrame }, ImageFrame, readonly ImageRun[]>;
// Pulls, dedup and closing (E§3.6): placed versus pulled kept until hop limits, shells and highlight exceptions apply
export type PullMachine = RunMachine<PullState, { images: ImageFrame; drawn: DrawnFrame }, ImageFrame, readonly ImageRun[]>;
// Ligand sets, epochs and hulls, over the placed and pulled images
export type EpochMachine = RunMachine<EpochState, { frame: Frame; drawn: DrawnFrame; images: ImageFrame }, null, readonly PolyhedronEpoch[]>;

// Assembly: keyed primitives (closing bonds, clusters, arrows, visibility and ghosts) from the settled outputs
export interface StageOutputs {
  readonly drawn: Settled<readonly DrawnPair[]>; readonly images: Settled<readonly ImageRun[]>;
  readonly epochs: Settled<readonly PolyhedronEpoch[]>; readonly centering: Settled<Float64Array>;
}
export function assemble(outputs: StageOutputs, context: RunContext, previous: SceneMotionRevision | null,
  publication: Publication, inputs: RevisionInputs): SceneMotionRevision;

// engine/compile.ts
export interface CompileInputs {
  readonly trajectory: TrajectoryRevision;
  readonly config: UserConfig; readonly view: ResolvedConfig; readonly rules: RuleBook;
  readonly inputs: RevisionInputs; readonly job: number;
}
export interface CompileJob {                    // cancellable, ordered catch-up: frames already read, then the read
  readonly job: number;
  addFrames(batch: readonly { readonly frame: Frame; readonly neighbors: FrameNeighbors }[]): void;   // in order; frames pinned until it returns
  publish(): SceneMotionRevision;               // immutable; watermark = the last machine's frontier
  checkpoint(): CompileCheckpoint;
  finish(failure: ReadFailure | null): SceneMotionRevision;   // flush in machine order at the last accepted frame
  cancel(): void;
}
export interface CompileCheckpoint {
  readonly inputs: RevisionInputs;               // compatible only with the same inputs
  readonly frame: FrameIndex;
  readonly stages: Readonly<Record<string, { readonly frontier: FrameIndex; readonly state: unknown }>>;
}
export function startCompile(inputs: CompileInputs, from?: CompileCheckpoint): CompileJob;
export function retune(previous: CompileJob, tuning: MotionTuning, inputs: RevisionInputs, job: number): CompileJob;   // per-run part from kept candidates; replays what was evicted

// One frame. compileFrame is the testable core: one frame, a given run context, history-dependent stages off.
// compileOneFrame is the entry for a standalone structure (its own frame 1 context).
export function compileFrame(frame: Frame, neighbors: FrameNeighbors, context: RunContext, inputs: CompileInputs): SceneMotionRevision;
export function compileOneFrame(inputs: CompileInputs): SceneMotionRevision;
export function sceneDocument(shown: ShownRevision, at: Frame, k: FrameIndex): SceneDocument;   // what the page writes
```

Python: `gemmy.engine.compile_one_frame(trajectory, view, rules) -> SceneDocument`, the twin of
`sceneDocument(compileOneFrame(...))` at N = 1. Parity compares the two `SceneDocument`s for the same standalone frame:
the CLI reads the last complete frame as a one-frame structure (its own frame-1 cell policy and identity, no unwrap
history), and the page reads that frame alone the same way. The one-frame stage order is pinned from today's
`compile/pipeline.py` (phase 4's contract).

### 2.4 Frames and memory (`trajectory/`, layer 4; E§1.5)

```ts
export interface ReplayProvider {               // how frames outside the window come back
  readonly refs: RefIndex;                      // evictable in chunks behind a checkpoint (phase 5)
  replay(from: ReadCheckpoint, to: FrameIndex): AsyncIterable<Frame>;   // decode + normalize from the checkpoint
}
export interface Credits { take(bytes: number): boolean; give(bytes: number): void; readonly free: number; }
export interface FrameLease {                    // keeps frames resident until released
  readonly interval: Interval;
  frame(k: FrameIndex): Frame;                   // k inside the interval
  release(): void;
}
export interface FrameWindow {
  readonly resident: readonly Interval[];
  lease(interval: Interval): Promise<FrameLease>;   // replays what is missing; held through preparation, display and export
  insert(frames: readonly Frame[]): void;           // the read appends
  evict(): void;                                     // drops unleased frames over budget, oldest away from the head first
}
export function frameWindow(provider: ReplayProvider, budget: Budget, credits: Credits): FrameWindow;
export interface ReadCheckpoint { readonly frame: FrameIndex; readonly normalize: NormalizeState;
  readonly cursor: ScanCursor | null; readonly byteOffset: number; }
```

### 2.5 The session (`session/`, layer 5; E§7)

```ts
export function reduce(session: TabSession, event: SessionEvent): { session: TabSession; effects: readonly Effect[] };
export function adopt(session: TabSession, revision: SceneMotionRevision): boolean;   // same inputs, current job, newer sequence (E§4.3)
export function adoptStyle(session: TabSession, style: StyleRevision): boolean;       // current style job, rule hash matches the shown or building scene
// The tab runtime (ui/tab-runtime.ts, layer 8, not session/): owns the session value, the presenter's state, the read and
// compile jobs, the frame window and the paused read, and runs effects against them, dispatching their outcomes back as
// events.
export interface TabRuntime {
  readonly session: TabSession;
  dispatch(event: SessionEvent): void;
  run(effects: readonly Effect[]): void;
}
```

### 2.6 Render and the presenter (`render/`, `export/`, `ui/`, layers 6-8; E§6)

```ts
// render/ (layer 6)
export interface Renderer {
  show(shown: ShownRevision): void;              // a new revision or style
  prepare(t: number, view: ViewState, selection: Selection | null, frames: FrameLease): FramePrep;   // sliceable
}
export interface FramePrep { step(budgetMs: number): "done" | "more"; cancel(): void; commit(): CommittedFrame; }
export interface CommittedFrame {                // holds its lease until replaced
  readonly scene: SceneMotionRevision; readonly style: StyleRevision;
  readonly t: number; readonly view: ViewState; readonly selection: Selection | null;
  readonly frames: FrameLease;
}
export function pick(frame: CommittedFrame, ray: Ray): InstanceKey | null;
export function describe(frame: CommittedFrame, selection: Selection): Card;

// export/ (layer 7): video is future scope (E§6)
export function exportPng(frame: CommittedFrame, target: RenderTarget, options: { scale: number; transparent: boolean }): Promise<Blob>;
export function exportSvg(frame: CommittedFrame): string;

// ui/presenter.ts (layer 8): the pure sink, once per tick
export interface Shown { readonly shown: ShownRevision; readonly requested: number; readonly playing: boolean;
  readonly selection: Selection | null; readonly view: ViewState; readonly level: Quality; }
export interface PresenterState { readonly gate: ReadoutGate | null; readonly card: CardKey | null;
  readonly preparing: FramePrep | null; readonly committed: CommittedFrame | null; }
export function present(shown: Shown, state: PresenterState, now: number): PresenterState;
```

## 3. Python twins

| TS | Python |
|---|---|
| `model/ids.ts`, `atoms.ts` | `gemmy/model/ids.py`, `atoms.py` |
| `model/frames.ts`, `trajectory.ts` | `gemmy/model/frames.py`, `trajectory.py` (outer process, read-only numpy arrays; one frame) |
| `model/config.ts` (`ResolvedConfig` and the rule shapes) | `gemmy/model/config.py` (plain records; `gemmy/config.py` parses and converts) |
| `model/rules.ts`, `style.ts`, `scene.ts` | `gemmy/model/rules.py`, `style.py`, `scene.py` |
| `model/scene-file.ts` | `gemmy/model/scene_file.py` (today's `gemmy/scene.py`, moved by 0e) |
| `structure/` normalize | `gemmy/readers/normalize.py` (one frame: the last complete frame, read standalone) |
| `rules/` | `gemmy/config.py` (pydantic `UserConfig`, `resolve_config`), `gemmy/rules.py` (`resolve_rules`), `gemmy/compile/materials.py` (`resolve_style`) |
| `sceneDocument(compileOneFrame(...))` | `gemmy/engine/` (`compile_one_frame -> SceneDocument`), the stage order from `compile/pipeline.py` |

A twin test per shared model file checks the field names and kinds of each TS shape against its Python dataclass,
through the mapping table of §0.1, so drift in the shared shapes shows in one place.

Not twinned: detection, config export, the trajectory read, the per-run machines over many frames, motion, revisions,
the session, frame windows.
