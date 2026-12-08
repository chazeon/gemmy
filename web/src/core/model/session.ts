// The types of a tab's session: types only, at layer 0. The reducer
// (session/, layer 5) and the tab runtime (app/tab/tab-runtime.ts, layer 8) use them. Nothing here imports a higher layer, so
// the config type is a parameter (ConfigHistory<Config>) and the panel's drafts are plain data.
import { type Scene } from "./scene";
import { type TypeMap } from "./trajectory";

// The page's own names: its title, and the line under it.
export interface PageNames {
  name: string;
  from: string;
}

// A scene the address names.
export type SceneSource = { kind: "url"; url: string } | { kind: "gist"; id: string; file: string | null };

// A file of an example's folder on the site, by its name and its address.
export interface PageFile {
  name: string;
  url: string;
}

// Where a tab's scene comes from. A tab is one source: the page's own scene (embedded in the page, or live from
// gemmy serve), a scene the address names (?scene= or ?gist=), a file the user dropped or chose, or the home tab, which
// has no scene (the start screen). Each source says what it is called and what link opens it again (view/scene/source.ts);
// a URL is resolved against the page's own address, and whatever it resolves to must be http or https.
export type Source =
  | SceneSource
  | { kind: "embedded"; doc: Scene; page: PageNames }
  | { kind: "live"; page: PageNames }
  | { kind: "file"; file: File }
  // A structure the page compiles (compile.js). `sidecars` are the other dropped files (its config, label and
  // displacement files). The cards' answers are not part of the source (Answers).
  | { kind: "structure"; file: File; sidecars: readonly File[] }
  // A structure of an example's folder on the hosted site (a gallery card opens it): the same as a structure, its files
  // fetched when the tab loads. Its link is the page.
  | PageStructureSource
  | { kind: "home" };

export interface PageStructureSource {
  kind: "page-structure";
  file: PageFile;
  sidecars: readonly PageFile[];
}

// What the cards' answers give a structure's read (the tab's answers input, app/tab/read-graph.ts). `types` is the LAMMPS type
// map the user gave. `format` is the format the user chose for a file whose name takes none, a reader's name.
// `labelElements` is what the open card picked for the labels with no element: label to element symbol, empty when the user
// opened with none picked. `autoMatch` is false after Undo of a saved map: the read asks for the map rather than applying one.
export interface Answers {
  types?: TypeMap;
  format?: string;
  labelElements?: Record<string, string>;
  autoMatch?: boolean;
}

// The questions a read can pause on: the types, the format, or the label elements.
export type InputNeed = "types" | "format" | "label-elements";

export type ClusterKind = "molecule" | "ring";

// The rule lists that have session ids: a bond, polyhedron or cluster rule of the config.
export type RuleKind = "bonds" | "polyhedra" | "clusters";

// The list a rule belongs to, and its index there. A bond or polyhedron rule with a window is a geometry rule, in config.bonds or
// config.polyhedra (the document's rules lists index those); a rule without one is a style rule, in bond_styles or
// polyhedron_styles. A cluster has one list.
export type RuleSlotList = RuleKind | "bondStyles" | "polyhedronStyles";
export interface RuleSlot {
  readonly list: RuleSlotList;
  readonly index: number;
}

// What one rule edit did to the rule lists: the slot it added or removed a rule at, or the move of a rule from one slot to another
// (a style rule that gains a window moves from bond_styles to bonds). The rule keeps its id through a move.
export type RuleChange =
  | { kind: "add"; at: RuleSlot }
  | { kind: "remove"; at: RuleSlot }
  | { kind: "move"; from: RuleSlot; to: RuleSlot };

// A config edit's result as the history takes it (R32.1): the config, and the rule changes the edit made to the shown revision's
// ids. An edit that changes no rule list carries none.
export interface Edited<Config> {
  config: Config;
  changes: readonly RuleChange[];
}

// The bond draft of the style panel: the two names of a rule being added.
export type BondDraft = [string, string];

// The shape draft of the style panel: a polyhedron or a cluster being added.
export interface ShapeDraft {
  kind: "polyhedron" | "cluster";
  center: string;
  ligands: string;
  clusterKind: ClusterKind;
  atoms: string;
}

// The style panel's state for one tab. The folds are keyed by the fold keys of the panel today (foldKeyOf).
export interface PanelState {
  folds: Map<string, boolean>;
  bondDraft: BondDraft | null;
  shapeDraft: ShapeDraft | null;
  filter: string;
}

// A tab's session rule ids, in the document's order: each list is the one the config holds (config.bonds, config.polyhedra,
// config.clusters, the geometry rules), in its order. An id is a plain string with no "|" (the key separator, phase 4
// contract R20.2), unique within its tab and never reused.
export interface RuleIds {
  readonly bonds: readonly string[];
  readonly polyhedra: readonly string[];
  readonly clusters: readonly string[];
}

// The ids of the style rules: config.bond_styles and config.polyhedron_styles, each in its order.
export interface StyleIds {
  readonly bondStyles: readonly string[];
  readonly polyhedronStyles: readonly string[];
}

// One revision of a tab's config, with the rule ids it has.
export interface ConfigRevision<Config> {
  readonly config: Config;
  readonly ids: RuleIds;
  readonly styleIds: StyleIds;
}

// The config revisions a tab keeps for undo; `at` is the index of the revision shown. `nextId` is the number the next minted
// id takes. It only grows, so an id that a revision dropped by a commit after an undo is never given to another rule.
export interface ConfigHistory<Config> {
  readonly revisions: readonly ConfigRevision<Config>[];
  readonly at: number;
  readonly nextId: number;
}
