// The Shapes section's Add row: a polyhedron or a cluster, picked from the names of the tab on show.

import {
  type Apply,
  defaultClusterAtoms,
  distancesBetween,
  distancesWithin,
  firstShellWindow,
  type PairDistances,
} from "@/app/react/style-panel/style-panel-model";
import { type ClusterRule, type SceneConfig } from "@/build/config/config";
import { addClusterRule } from "@/build/config/config-edit-clusters";
import { addPolyhedronRule, addPolyhedronStyleRule } from "@/build/config/config-edit-polyhedra";
import { ConfigError } from "@/build/config/config-errors";
import { type DefaultShapes } from "@/build/detect/default-kind";
import { type Coloring } from "@/build/rules/style-resolve";
import { type ShapeDraft } from "@/core/model/session";
import { choiceValue, namesChoices } from "./node-helpers";
import { type Choice, type PaneNode } from "./pane-model";
import { type RuleTabs, scopeOf } from "./rule-tabs";
import { CLUSTER_KINDS, clusterFoldKey, NAMES_SEPARATOR, namesFromText, polyhedronFoldKey } from "./shape-titles";
import { revealStyle } from "./style-reveal";

// What the Shapes section is built from (the page supplies it).
export interface ShapesInput {
  config: SceneConfig;
  names: readonly string[];
  distances: PairDistances;
  apply: Apply;
  draft: ShapeDraft | null;
  onDraft(next: ShapeDraft | null): void;
  // The colors a rule follows when it sets none: its center label's, a cluster's first atom's.
  coloring: Coloring;
  // Runs the shape detection on the structure (the page supplies the structure): the polyhedra or the rings its kind takes.
  detect(): DefaultShapes;
  // The Elements and Labels tabs, or null when every label is its own element (the list is then flat).
  tabs: RuleTabs | null;
}

const DEFAULT_CLUSTER_KIND: ClusterRule["kind"] = "molecule";
const NO_CENTER: Choice<string> = { text: "Choose an atom", value: "" };

const SHAPE_KINDS: Choice<ShapeDraft["kind"]>[] = [
  { text: "Polyhedron", value: "polyhedron" },
  { text: "Cluster", value: "cluster" },
];

export function newShapeDraft(distances: PairDistances, names: readonly string[]): ShapeDraft {
  return {
    kind: "polyhedron",
    center: "",
    ligands: "",
    clusterKind: DEFAULT_CLUSTER_KIND,
    atoms: defaultClusterAtoms(distances, names).join(NAMES_SEPARATOR),
  };
}

export function addShapeNode(input: ShapesInput, draft: ShapeDraft): PaneNode {
  const { onDraft } = input;
  const shapeControl: PaneNode = {
    kind: "list",
    label: "Shape",
    value: draft.kind,
    options: SHAPE_KINDS,
    commit: (next) => onDraft({ ...draft, kind: choiceValue(SHAPE_KINDS, next) }),
  };
  const kindControls =
    draft.kind === "polyhedron" ? polyhedronDraftNodes(input, draft) : clusterDraftNodes(input, draft);
  return {
    kind: "folder",
    title: "New shape",
    draft: true,
    expanded: true,
    children: [shapeControl, ...kindControls],
  };
}

function polyhedronDraftNodes(input: ShapesInput, draft: ShapeDraft): PaneNode[] {
  const { apply, config, onDraft } = input;
  const { names, distances, match } = scopeOf(input.tabs, input);
  return [
    {
      kind: "list",
      label: "Center",
      value: draft.center,
      options: [NO_CENTER, ...namesChoices(names)],
      commit: (next) => onDraft({ ...draft, center: next }),
    },
    {
      kind: "text",
      label: "Ligands",
      value: draft.ligands,
      commit: (text) => onDraft({ ...draft, ligands: text }),
    },
    {
      kind: "button",
      title: "Add polyhedron",
      commit: () => {
        let key = "";
        const saved = apply(() => {
          if (!names.includes(draft.center)) throw new ConfigError("Choose the center atom first.");
          const ligands = namesFromText(draft.ligands, names);
          if (ligands.length === 0) throw new ConfigError("Choose at least one ligand.");
          key = polyhedronFoldKey(config.polyhedra.length); // the new rule is the last polyhedron
          const [min, max] = firstShellWindow(distancesBetween(distances, draft.center, ligands));
          const window = { min, max };
          return addPolyhedronRule(config, { center: draft.center, ligands, window, match });
        });
        if (saved) {
          onDraft(null);
          revealStyle({ section: "shapes", key }, true);
        }
      },
    },
    {
      kind: "button",
      title: "Add style rule",
      commit: () => {
        let key = "";
        const saved = apply(() => {
          if (!names.includes(draft.center)) throw new ConfigError("Choose the center atom first.");
          // The ligands are optional for a style rule: left out, it styles every polyhedron of the center.
          const ligands = namesFromText(draft.ligands, names);
          // The new rule is the last style rule, which are the last of the file's polyhedra.
          key = polyhedronFoldKey(config.polyhedra.length + config.polyhedron_styles.length);
          return addPolyhedronStyleRule(config, draft.center, ligands, match);
        });
        if (saved) {
          onDraft(null);
          revealStyle({ section: "shapes", key }, true);
        }
      },
    },
  ];
}

function clusterDraftNodes(input: ShapesInput, draft: ShapeDraft): PaneNode[] {
  const { apply, config, onDraft } = input;
  const { names, distances, match } = scopeOf(input.tabs, input);
  return [
    {
      kind: "list",
      label: "Kind",
      value: draft.clusterKind,
      options: CLUSTER_KINDS,
      commit: (next) => onDraft({ ...draft, clusterKind: choiceValue(CLUSTER_KINDS, next) }),
    },
    {
      kind: "text",
      label: "Atoms",
      value: draft.atoms,
      commit: (text) => onDraft({ ...draft, atoms: text }),
    },
    {
      kind: "button",
      title: "Add cluster",
      commit: () => {
        let key = "";
        const saved = apply(() => {
          const atoms = namesFromText(draft.atoms, names);
          if (atoms.length === 0) throw new ConfigError("Choose at least one atom.");
          const [min, max] = firstShellWindow(distancesWithin(distances, atoms));
          const window = { min, max };
          const next = addClusterRule(config, { kind: draft.clusterKind, atoms, window, match });
          key = clusterFoldKey(config.clusters.length); // the added rule is the last cluster
          return next;
        });
        if (saved) {
          onDraft(null);
          revealStyle({ section: "shapes", key }, true);
        }
      },
    },
  ];
}
