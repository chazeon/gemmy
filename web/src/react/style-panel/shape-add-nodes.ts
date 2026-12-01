// The Shapes section's Add row: a polyhedron or a cluster, picked from the names of the tab on show.
import type { ClusterRule } from "../../compile/config";
import { addClusterRule } from "../../compile/config-edit-clusters";
import { addPolyhedronReplacingBonds } from "../../compile/config-edit-polyhedra";
import { ConfigError } from "../../compile/config-errors";
import {
  defaultClusterAtoms,
  distancesBetween,
  distancesWithin,
  firstShellWindow,
  type PairDistances,
} from "../../ui/style-panel-model";
import type { Choice, PaneNode } from "./pane-model";
import { choiceValue, namesChoices } from "./node-helpers";
import { scopeOf } from "./rule-tabs";
import type { ShapesInput } from "./shapes-nodes";
import { CLUSTER_KINDS, NAMES_SEPARATOR, namesFromText, polyhedronFoldKey, clusterFoldKey } from "./shape-titles";
import { revealStyle } from "./style-reveal";

export interface ShapeDraft {
  kind: "polyhedron" | "cluster";
  center: string;
  ligands: string;
  clusterKind: ClusterRule["kind"];
  atoms: string;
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
          return addPolyhedronReplacingBonds(config, draft.center, ligands, min, max, match);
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
          const next = addClusterRule(config, draft.clusterKind, atoms, min, max, match);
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
