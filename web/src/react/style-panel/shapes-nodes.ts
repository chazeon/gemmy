// The Shapes section: the Detect group, the Add row (a polyhedron or a cluster), and one folder per polyhedron and cluster.
import type { ClusterRule, PolyhedronRule, RuleMatch, SceneConfig } from "../../compile/config";
import {
  clearAutomaticRings,
  detectedRingsOwnership,
  removeClusterRule,
  replaceAutomaticRings,
  ringKeyOf,
  setClusterAtoms,
  setClusterColor,
  setClusterKind,
  setClusterSizes,
  setClusterVisible,
  setClusterWindow,
} from "../../compile/config-edit-clusters";
import { setElementVisible } from "../../compile/config-edit-elements";
import { setElementStyleVisible } from "../../compile/config-edit-element-styles";
import { type Coloring, styleOf, styleOfElement } from "../../compile/style-resolve";
import type { DetectedShapes } from "../../compile/default-kind";
import {
  clearAutomaticPolyhedra,
  detectedPolyhedraOwnership,
  removePolyhedronRule,
  replaceAutomaticPolyhedra,
  setPolyhedronCenter,
  setPolyhedronColor,
  setPolyhedronImageCenters,
  setPolyhedronLigands,
  setPolyhedronVisible,
  setPolyhedronWindow,
} from "../../compile/config-edit-polyhedra";
import { type DetectedValues, ringDefaultKey } from "../../ui/structure-model";
import { type Apply, distancesBetween, distancesWithin, type PairDistances } from "../../ui/style-panel-model";
import type { PaneNode } from "./pane-model";
import {
  choiceValue,
  colorRow,
  distanceRange,
  endingAutomatic,
  forgetDefaults,
  namesChoices,
  replaceOwnership,
  rgbaOf,
  sameOwnColor,
  windowSummary,
} from "./node-helpers";
import { type ShapeDraft, addShapeNode } from "./shape-add-nodes";
import {
  CLUSTER_KINDS,
  NAMES_SEPARATOR,
  namesFromText,
  polyhedronFolderTitle,
  polyhedronFoldKey,
  clusterFoldKey,
  shapeTitle,
} from "./shape-titles";
import { type RuleTabs, matchOfTab, scopeFor, tabsNode } from "./rule-tabs";

export interface ShapesInput {
  config: SceneConfig;
  names: readonly string[];
  distances: PairDistances;
  apply: Apply;
  draft: ShapeDraft | null;
  onDraft(next: ShapeDraft | null): void;
  // The center elements whose polyhedra detection made (ui/structure-model.ts). The panel edits this set as they change.
  automatic: Set<string>;
  // The ring patterns detection made (ui/structure-model.ts). The panel edits this set as the rings change.
  automaticRings: Set<string>;
  // The colors a rule follows when it sets none: its center label's, a cluster's first atom's.
  coloring: Coloring;
  // What detection gave each ring it made (ui/structure-model.ts): the defaults the reset dots return to.
  detected: Map<string, DetectedValues>;
  // Runs the shape detection on the structure (the page supplies the structure): the polyhedra or the rings its kind takes.
  detect(): DetectedShapes;
  // The Elements and Labels tabs, or null when every label is its own element (the list is then flat).
  tabs: RuleTabs | null;
}

// A cluster's member counts are whole numbers from 3 up (the schema's minimum); the Size boxes step by 1.
const CLUSTER_SIZE_MIN = 3;
const CLUSTER_SIZE_STEP = 1;

// With tabs, the Elements page holds the shapes that match elements and the Labels page those that match labels; without, one
// list of every shape.
export function shapesNodes(input: ShapesInput): PaneNode[] {
  const { tabs } = input;
  if (tabs === null) return page(input, null);
  return [tabsNode(tabs.tab, tabs.onTab, { elements: page(input, "elements"), labels: page(input, "labels") })];
}

// A page: the Detect group, then the polyhedra and clusters of the match, and the Add row while it is open (on the tab on show).
function page(input: ShapesInput, match: RuleMatch | null): PaneNode[] {
  const { config, draft, tabs } = input;
  const wanted = (rule: { match: RuleMatch }) => match === null || rule.match === match;
  const polyhedra = config.polyhedra.flatMap((rule, index) => (wanted(rule) ? [polyhedronNode(input, index)] : []));
  const clusters = config.clusters.flatMap((rule, index) => (wanted(rule) ? [clusterNode(input, index)] : []));
  const shown = tabs === null || match === matchOfTab(tabs.tab);
  // The draft is drawn where it lands: a polyhedron after the last polyhedron, a cluster after the last cluster.
  const addRow = draft === null || !shown ? [] : [addShapeNode(input, draft)];
  const addsPolyhedron = draft?.kind === "polyhedron";
  return addsPolyhedron
    ? [detectShapesNode(input), ...polyhedra, ...addRow, ...clusters]
    : [detectShapesNode(input), ...polyhedra, ...clusters, ...addRow];
}

// The label rules among `rules` that draw something an element rule draws: its exceptions. `concerns` says whether a label rule
// does, given the element a label stands for. A field the exceptions set differently from the rule reads "mixed" on its folder.
function exceptionsOf<T extends { match: RuleMatch }>(
  rule: T,
  rules: readonly T[],
  tabs: RuleTabs | null,
  concerns: (labelRule: T, elementOf: (label: string) => string) => boolean,
): T[] {
  if (tabs === null || rule.match !== "elements") return [];
  return rules.filter((other) => other.match === "labels" && concerns(other, tabs.elements.of));
}

// Detect shapes: Re-detect replaces only the automatic polyhedra and rings; Clear removes them. There is no tolerance to set:
// the shapes take the default detection windows.
function detectShapesNode(input: ShapesInput): PaneNode {
  const { config, automatic, automaticRings, detected, detect, apply } = input;
  return {
    kind: "folder",
    title: "Detect shapes",
    expanded: true,
    children: [
      {
        kind: "button",
        title: "Re-detect",
        commit: () => apply(() => redetectShapes(config, automatic, automaticRings, detected, detect())),
      },
      {
        kind: "button",
        title: "Clear automatic",
        commit: () =>
          apply(() => {
            const next = clearAutomaticRings(clearAutomaticPolyhedra(config, [...automatic]), [...automaticRings]);
            forgetDefaults(detected, [...automaticRings].map(ringDefaultKey));
            replaceOwnership(automatic, []);
            replaceOwnership(automaticRings, []);
            return next;
          }),
      },
    ],
  };
}

// Re-detect for shapes: the owned centers and ring patterns are re-detected, and each set becomes what the detection now owns
// (a center or pattern a user cluster holds stays the user's). Both ownerships are read from the config before the edit.
export function redetectShapes(
  config: SceneConfig,
  automatic: Set<string>,
  automaticRings: Set<string>,
  defaults: Map<string, DetectedValues>,
  found: DetectedShapes,
): SceneConfig {
  const owned = [...automatic];
  const ownedRings = [...automaticRings];
  const polyhedra = replaceAutomaticPolyhedra(config, owned, found.polyhedra, found.emitted);
  const next = replaceAutomaticRings(polyhedra, ownedRings, found.rings);
  const centers = detectedPolyhedraOwnership(config, owned, found.polyhedra);
  const patterns = detectedRingsOwnership(config, ownedRings, found.rings);
  forgetDefaults(defaults, ownedRings.map(ringDefaultKey));
  for (const rule of found.rings) {
    if (patterns.includes(ringKeyOf(rule)))
      defaults.set(ringDefaultKey(ringKeyOf(rule)), { sizes: [rule.min_size, rule.max_size] });
  }
  replaceOwnership(automatic, centers);
  replaceOwnership(automaticRings, patterns);
  return next;
}

function polyhedronNode(input: ShapesInput, index: number): PaneNode {
  const { config, apply, automatic, coloring, tabs } = input;
  const rule = config.polyhedra[index];
  const { names, distances } = scopeFor(rule.match, tabs, input);
  const exceptions = exceptionsOf(
    rule,
    config.polyhedra,
    tabs,
    (other, of) =>
      of(other.center) === rule.center && other.ligands.some((ligand) => rule.ligands.includes(of(ligand))),
  );
  const differs = (same: (other: PolyhedronRule) => boolean) => exceptions.some((other) => !same(other));
  // The center atom's visibility: an element rule's center is an element, whose style every label of it follows. A label
  // center names no element, so its style is the label's own (the "" element matches no layer).
  const centerShown =
    rule.match === "elements"
      ? styleOfElement(config, rule.center, coloring.table).visible
      : styleOf(config, rule.center, "", coloring.table).visible;
  const setCenterShown = rule.match === "elements" ? setElementStyleVisible : setElementVisible;
  const ligands = rule.ligands.join(NAMES_SEPARATOR);
  // Any edit of the polyhedron ends its automatic status: the rule is the user's from then on. Its default stays (detected).
  const change = endingAutomatic(apply, automatic, rule.center);
  const followed = coloring.solid({ ...rule, color: null });
  const isAutomatic = automatic.has(rule.center);
  const windowText = windowSummary(rule.min_distance, rule.max_distance);
  return {
    kind: "folder",
    title: polyhedronFolderTitle(rule),
    foldKey: polyhedronFoldKey(index),
    summary: windowText,
    origin: isAutomatic ? "automatic" : "manual",
    swatch: { rgba: rgbaOf(rule.color ?? followed), dim: !rule.visible },
    visible: { value: rule.visible, commit: (visible) => change(() => setPolyhedronVisible(config, index, visible)) },
    expanded: false,
    children: [
      {
        kind: "list",
        label: "Center",
        value: rule.center,
        options: namesChoices(names),
        commit: (next) => change(() => setPolyhedronCenter(config, index, next)),
      },
      {
        kind: "text",
        label: "Ligands",
        value: ligands,
        commit: (text) => change(() => setPolyhedronLigands(config, index, namesFromText(text, names))),
      },
      {
        kind: "checkbox",
        label: "Show center atom",
        value: centerShown,
        commit: (visible) => change(() => setCenterShown(config, rule.center, visible)),
      },
      {
        kind: "checkbox",
        label: "Image centers",
        value: rule.image_centers,
        commit: (on) => change(() => setPolyhedronImageCenters(config, index, on)),
      },
      {
        kind: "interval",
        label: "Window",
        value: [rule.min_distance, rule.max_distance],
        ...distanceRange(distancesBetween(distances, rule.center, rule.ligands)),
        mixed: differs((o) => o.min_distance === rule.min_distance && o.max_distance === rule.max_distance),
        commit: ([min, max]) => change(() => setPolyhedronWindow(config, index, min, max)),
      },
      colorRow(
        rule.color,
        followed,
        (next) => change(() => setPolyhedronColor(config, index, next)),
        differs((o) => sameOwnColor(o.color, rule.color)),
      ),
      {
        kind: "button",
        title: "Remove",
        commit: () =>
          change(() => {
            return removePolyhedronRule(config, index);
          }),
      },
    ],
  };
}

function clusterNode(input: ShapesInput, index: number): PaneNode {
  const { config, apply, automaticRings, coloring, detected, tabs } = input;
  const rule = config.clusters[index];
  const { names, distances } = scopeFor(rule.match, tabs, input);
  const exceptions = exceptionsOf(rule, config.clusters, tabs, (other, of) =>
    other.atoms.every((atom) => rule.atoms.includes(of(atom))),
  );
  const differs = (same: (other: ClusterRule) => boolean) => exceptions.some((other) => !same(other));
  const atoms = rule.atoms.join(NAMES_SEPARATOR);
  const key = ringKeyOf(rule);
  // Any edit of the cluster ends its automatic status: the rule is the user's from then on. Its default stays (detected).
  const change = endingAutomatic(apply, automaticRings, key);
  const fallback = detected.get(ringDefaultKey(key));
  const isAutomatic = automaticRings.has(key);
  const followed = coloring.solid({ ...rule, color: null });
  const windowText = windowSummary(rule.min_distance, rule.max_distance);
  return {
    kind: "folder",
    title: shapeTitle(rule),
    foldKey: clusterFoldKey(index),
    summary: windowText,
    origin: isAutomatic ? "automatic" : "manual",
    swatch: { rgba: rgbaOf(rule.color ?? followed), dim: !rule.visible },
    visible: { value: rule.visible, commit: (visible) => change(() => setClusterVisible(config, index, visible)) },
    expanded: false,
    children: [
      {
        kind: "list",
        label: "Kind",
        value: rule.kind,
        options: CLUSTER_KINDS,
        commit: (next) => change(() => setClusterKind(config, index, choiceValue(CLUSTER_KINDS, next))),
      },
      {
        kind: "text",
        label: "Atoms",
        value: atoms,
        commit: (text) => change(() => setClusterAtoms(config, index, namesFromText(text, names))),
      },
      {
        kind: "sizes",
        label: "Size",
        value: [rule.min_size, rule.max_size],
        min: CLUSTER_SIZE_MIN,
        step: CLUSTER_SIZE_STEP,
        default: fallback?.sizes,
        commit: ([low, high]) => change(() => setClusterSizes(config, index, low, high)),
      },
      {
        kind: "interval",
        label: "Window",
        value: [rule.min_distance, rule.max_distance],
        ...distanceRange(distancesWithin(distances, rule.atoms)),
        mixed: differs((o) => o.min_distance === rule.min_distance && o.max_distance === rule.max_distance),
        commit: ([min, max]) => change(() => setClusterWindow(config, index, min, max)),
      },
      colorRow(
        rule.color,
        followed,
        (next) => change(() => setClusterColor(config, index, next)),
        differs((o) => sameOwnColor(o.color, rule.color)),
      ),
      {
        kind: "button",
        title: "Remove",
        commit: () =>
          change(() => {
            detected.delete(ringDefaultKey(key));
            return removeClusterRule(config, index);
          }),
      },
    ],
  };
}
