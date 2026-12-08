// The Shapes section: the Detect group, the Add row (a polyhedron or a cluster), and one folder per polyhedron and cluster. A
// polyhedron style rule (no window) is a folder of its own, titled by its center and "style".

import { distancesBetween, distancesWithin } from "@/app/react/style-panel/style-panel-model";
import { type PolyhedronRule, type PolyhedronStyleRule, type RuleMatch, type SceneConfig } from "@/build/config/config";
import {
  removeClusterRule,
  setClusterAtoms,
  setClusterColor,
  setClusterKind,
  setClusterSizes,
  setClusterVisible,
  setClusterWindow,
} from "@/build/config/config-edit-clusters";
import { replaceShapeRules } from "@/build/config/config-edit-detection";
import { setElementStyleVisible } from "@/build/config/config-edit-element-styles";
import { setElementVisible } from "@/build/config/config-edit-elements";
import { setRuleExcept } from "@/build/config/config-edit-except";
import {
  removePolyhedronRule,
  setPolyhedronCenter,
  setPolyhedronColor,
  setPolyhedronHideCoveredBonds,
  setPolyhedronImageCenters,
  setPolyhedronLigands,
  setPolyhedronMaterial,
  setPolyhedronVisible,
  setPolyhedronWindow,
} from "@/build/config/config-edit-polyhedra";
import { styleOf, styleOfElement } from "@/build/rules/style-resolve";
import {
  choiceValue,
  colorRow,
  distanceRange,
  exceptNamesOf,
  exceptRow,
  materialRow,
  namesChoices,
  rgbaOf,
  windowSummary,
} from "./node-helpers";
import { type PaneNode } from "./pane-model";
import { matchOfTab, scopeFor, tabsNode } from "./rule-tabs";
import { addShapeNode, type ShapesInput } from "./shape-add-nodes";
import {
  CLUSTER_KINDS,
  clusterFoldKey,
  NAMES_SEPARATOR,
  namesFromText,
  polyhedronFolderTitle,
  polyhedronFoldKey,
  shapeTitle,
} from "./shape-titles";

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

// The polyhedron rules of the config in one numbering: the geometry rules, then the style rules, as the file lists them, so an
// index names a rule to the config edits (config-edit-polyhedra.ts).
function polyhedronAt(config: SceneConfig, index: number): PolyhedronRule | PolyhedronStyleRule {
  return index < config.polyhedra.length
    ? config.polyhedra[index]
    : config.polyhedron_styles[index - config.polyhedra.length];
}

// A page: the Detect group, then the polyhedra and clusters of the match, and the Add row while it is open (on the tab on show).
function page(input: ShapesInput, match: RuleMatch | null): PaneNode[] {
  const { config, draft, tabs } = input;
  const wanted = (rule: { match: RuleMatch }) => match === null || rule.match === match;
  const polyhedronCount = config.polyhedra.length + config.polyhedron_styles.length;
  const polyhedra = Array.from({ length: polyhedronCount }, (_, index) => index).flatMap((index) =>
    wanted(polyhedronAt(config, index)) ? [polyhedronNode(input, index)] : [],
  );
  const clusters = config.clusters.flatMap((rule, index) => (wanted(rule) ? [clusterNode(input, index)] : []));
  const shown = tabs === null || match === matchOfTab(tabs.tab);
  // The draft is drawn where it lands: a polyhedron after the last polyhedron, a cluster after the last cluster.
  const addRow = draft === null || !shown ? [] : [addShapeNode(input, draft)];
  const addsPolyhedron = draft?.kind === "polyhedron";
  return addsPolyhedron
    ? [detectShapesNode(input), ...polyhedra, ...addRow, ...clusters]
    : [detectShapesNode(input), ...polyhedra, ...clusters, ...addRow];
}

// Detect shapes: Re-detect replaces the polyhedra and the rings with what the detection finds, as one edit. There is no
// tolerance to set: the shapes take the default detection windows.
function detectShapesNode({ config, detect, apply }: ShapesInput): PaneNode {
  return {
    kind: "folder",
    title: "Detect shapes",
    expanded: true,
    children: [
      {
        kind: "button",
        title: "Re-detect",
        commit: () =>
          apply(() => {
            const shapes = detect();
            return replaceShapeRules(config, shapes.polyhedra, shapes.rings);
          }),
      },
    ],
  };
}

function polyhedronNode(input: ShapesInput, index: number): PaneNode {
  const { config, apply, coloring, tabs } = input;
  const rule = polyhedronAt(config, index);
  const style = index >= config.polyhedra.length;
  const { names, distances } = scopeFor(rule.match, tabs, input);
  // The center atom's visibility: an element rule's center is an element, whose style every label of it follows. A label
  // center names no element, so its style is the label's own (the "" element matches no layer).
  const centerShown =
    rule.match === "elements"
      ? styleOfElement(config, rule.center, coloring.table).visible
      : styleOf(config, rule.center, "", coloring.table).visible;
  const setCenterShown = rule.match === "elements" ? setElementStyleVisible : setElementVisible;
  const ligands = (rule.ligands ?? []).join(NAMES_SEPARATOR);
  const followed = coloring.solid({ ...(rule as PolyhedronRule), color: null });
  const swatch = { rgba: rgbaOf(rule.color ?? followed), dim: !rule.visible };
  const visible = {
    value: rule.visible,
    commit: (next: boolean) => apply(() => setPolyhedronVisible(config, index, next)),
  };
  const color = colorRow(rule.color, followed, (next) => apply(() => setPolyhedronColor(config, index, next)));
  const remove: PaneNode = {
    kind: "button",
    title: "Remove",
    commit: () => apply(() => removePolyhedronRule(config, index)),
  };
  const cover: PaneNode = {
    kind: "checkbox",
    label: "Hide covered bonds",
    value: rule.hide_covered_bonds,
    roomy: true,
    commit: (on) => apply(() => setPolyhedronHideCoveredBonds(config, index, on)),
  };
  if (style) {
    return {
      kind: "folder",
      title: `${rule.center} · style`,
      foldKey: polyhedronFoldKey(index),
      swatch,
      visible,
      expanded: false,
      children: [
        color,
        materialRow(config, rule.material, (next) => apply(() => setPolyhedronMaterial(config, index, next))),
        cover,
        remove,
      ],
    };
  }
  const geometry = rule as PolyhedronRule;
  const windowText = windowSummary(geometry.min_distance, geometry.max_distance);
  return {
    kind: "folder",
    title: polyhedronFolderTitle(geometry),
    foldKey: polyhedronFoldKey(index),
    summary: windowText,
    swatch,
    visible,
    expanded: false,
    children: [
      {
        kind: "list",
        label: "Center",
        value: rule.center,
        options: namesChoices(names),
        commit: (next) => apply(() => setPolyhedronCenter(config, index, next)),
      },
      {
        kind: "text",
        label: "Ligands",
        value: ligands,
        commit: (text) => apply(() => setPolyhedronLigands(config, index, namesFromText(text, names))),
      },
      {
        kind: "checkbox",
        label: "Show center atom",
        value: centerShown,
        commit: (shown) => apply(() => setCenterShown(config, rule.center, shown)),
      },
      {
        kind: "checkbox",
        label: "Image centers",
        value: geometry.image_centers,
        commit: (on) => apply(() => setPolyhedronImageCenters(config, index, on)),
      },
      cover,
      {
        kind: "interval",
        label: "Window",
        value: [geometry.min_distance, geometry.max_distance],
        ...distanceRange(distancesBetween(distances, rule.center, geometry.ligands)),
        commit: ([min, max]) => apply(() => setPolyhedronWindow(config, index, { min, max })),
      },
      exceptRow(rule.except, exceptNamesOf(names, coloring), (excepted) =>
        apply(() => setRuleExcept(config, { list: "polyhedra", index }, excepted)),
      ),
      color,
      materialRow(config, rule.material, (next) => apply(() => setPolyhedronMaterial(config, index, next))),
      remove,
    ],
  };
}

function clusterNode(input: ShapesInput, index: number): PaneNode {
  const { config, apply, coloring, tabs } = input;
  const rule = config.clusters[index];
  const { names, distances } = scopeFor(rule.match, tabs, input);
  const atoms = rule.atoms.join(NAMES_SEPARATOR);
  const followed = coloring.solid({ ...rule, color: null });
  const windowText = windowSummary(rule.min_distance, rule.max_distance);
  return {
    kind: "folder",
    title: shapeTitle(rule),
    foldKey: clusterFoldKey(index),
    summary: windowText,
    swatch: { rgba: rgbaOf(rule.color ?? followed), dim: !rule.visible },
    visible: { value: rule.visible, commit: (visible) => apply(() => setClusterVisible(config, index, visible)) },
    expanded: false,
    children: [
      {
        kind: "list",
        label: "Kind",
        value: rule.kind,
        options: CLUSTER_KINDS,
        commit: (next) => apply(() => setClusterKind(config, index, choiceValue(CLUSTER_KINDS, next))),
      },
      {
        kind: "text",
        label: "Atoms",
        value: atoms,
        commit: (text) => apply(() => setClusterAtoms(config, index, namesFromText(text, names))),
      },
      {
        kind: "sizes",
        label: "Size",
        value: [rule.min_size, rule.max_size],
        min: CLUSTER_SIZE_MIN,
        step: CLUSTER_SIZE_STEP,
        commit: ([low, high]) => apply(() => setClusterSizes(config, index, { minSize: low, maxSize: high })),
      },
      {
        kind: "interval",
        label: "Window",
        value: [rule.min_distance, rule.max_distance],
        ...distanceRange(distancesWithin(distances, rule.atoms)),
        commit: ([min, max]) => apply(() => setClusterWindow(config, index, { min, max })),
      },
      exceptRow(rule.except, exceptNamesOf(names, coloring), (excepted) =>
        apply(() => setRuleExcept(config, { list: "clusters", index }, excepted)),
      ),
      colorRow(rule.color, followed, (next) => apply(() => setClusterColor(config, index, next))),
      {
        kind: "button",
        title: "Remove",
        commit: () => apply(() => removeClusterRule(config, index)),
      },
    ],
  };
}
