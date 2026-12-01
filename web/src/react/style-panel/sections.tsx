// The inspector's Atoms, Bonds and Shapes sections. Each draws its own DockSection frame (the header, its count and its +
// button) over a Tweakpane pane built from the config (pane-model.ts). The + button opens the Add row, whose picks are the
// section's state; everything else is the config. A section that throws shows its own message (the dock's boundary).
import { useState } from "react";
import { atomicNumber } from "../../structure/elements";
import { DEFAULT_DETECTION, type DetectionOptions, defaultBondRules } from "../../compile/default-rules";
import { setSchemeAtoms } from "../../compile/config-edit-scheme";
import { detectShapes } from "../../compile/default-kind";
import { Coloring } from "../../compile/style-resolve";
import { labelsOf } from "../../compile/default-rules";
import { schemeTableOf } from "../../compile/structure-kind";
import { atomsTab, chooseAtomsTab } from "../../ui/atoms-tab";
import { atomsHeaderText, atomsHeaderTitle } from "../../ui/atoms-summary";
import { chooseColorScheme } from "../../ui/color-scheme";
import { detectionView } from "../../ui/detection-view";
import { labeledStructureOf } from "../../ui/panel-facts";
import { LABEL_ORDER, defaultBondNames } from "../../ui/style-panel-model";
import {
  activeModel,
  automaticBondsOf,
  automaticPolyhedraOf,
  automaticRingsOf,
  detectedValuesOf,
  type StructureModel,
} from "../../ui/structure-model";
import { DockSection } from "../inspector/dock-section";
import { useSignal } from "../use-signal";
import { type AtomColors, type LabelEntry, atomsNodes } from "./atoms-nodes";
import { type BondDraft, bondsNodes } from "./bonds-nodes";
import { motionNodes } from "./motion-nodes";
import { type ShapeDraft, newShapeDraft } from "./shape-add-nodes";
import { shapesNodes } from "./shapes-nodes";
import { type RuleTabs, ruleTabsOf, scopeOf, withElementPairs } from "./rule-tabs";
import type { SectionProps } from "./props";
import { StylePane, useEdits } from "./pane";
import { DOCK_NOTE } from "../inspector/contract";

// The labels with their elements (the config's labels.elements over the file's), sorted by element then label.
function labelEntriesOf(model: StructureModel | null, config: SectionProps["config"]): LabelEntry[] {
  if (model === null) return [];
  return labelsOf(labeledStructureOf(model, config), config.labels.elements).sort(
    (x, y) => atomicNumber(x.element) - atomicNumber(y.element) || LABEL_ORDER.compare(x.label, y.label),
  );
}

// The Elements and Labels tabs of Bonds and Shapes: they have them as the Atoms section does, and share its tab choice.
function useRuleTabs(props: SectionProps, model: StructureModel | null): RuleTabs | null {
  const tab = useSignal(atomsTab);
  return ruleTabsOf(labelEntriesOf(model, props.config), props.distances, tab, chooseAtomsTab);
}

// The distances the rules of Bonds and Shapes read: the labels' pairs, with the elements' pairs added in a flat list.
function ruleDistances(props: SectionProps, model: StructureModel | null, tabs: RuleTabs | null) {
  return tabs === null ? withElementPairs(props.distances, labelEntriesOf(model, props.config)) : props.distances;
}

export function AtomsSection(props: SectionProps) {
  const apply = useEdits(props);
  const model = activeModel.value;
  const [filter, setFilter] = useState("");
  const tab = useSignal(atomsTab);
  const labels = labelEntriesOf(model, props.config);
  const atoms = labels.reduce((total, entry) => total + entry.count, 0);
  const elementOf = new Map(labels.map((entry) => [entry.label, entry.element]));
  const countOf = new Map(labels.map((entry) => [entry.label, entry.count]));
  // The scheme is the config's own (`scheme.atoms`, per tab): a change writes it and nothing else, and the browser remembers
  // the choice only for the next new tab.
  const colors: AtomColors = {
    scheme: props.config.scheme.atoms,
    table: model === null ? {} : schemeTableOf(labeledStructureOf(model, props.config), props.config),
    change: (next) => {
      chooseColorScheme(next);
      return setSchemeAtoms(props.config, next);
    },
    elementOf: (name) => elementOf.get(name) ?? "",
    countOf: (name) => countOf.get(name) ?? 0,
  };
  return (
    <DockSection
      id="atoms"
      title="Atoms"
      count={atomsHeaderText(atoms, labels.length)}
      countTitle={atomsHeaderTitle(atoms, labels.length)}
    >
      {labels.length === 0 ? (
        <p className={DOCK_NOTE}>No atoms in this structure.</p>
      ) : (
        <StylePane
          section="atoms"
          nodes={atomsNodes({
            config: props.config,
            labels,
            apply,
            colors,
            filter,
            onFilter: setFilter,
            tab,
            onTab: chooseAtomsTab,
          })}
        />
      )}
    </DockSection>
  );
}

export function BondsSection(props: SectionProps) {
  const apply = useEdits(props);
  const [draft, setDraft] = useState<BondDraft | null>(null);
  const [detection, setDetection] = useState<DetectionOptions>(DEFAULT_DETECTION);
  const { config, names, partial } = props;
  // The shown structure: detection reads its structure and cell, and the page keeps which rules it made.
  const model = activeModel.value;
  const tabs = useRuleTabs(props, model);
  const distances = ruleDistances(props, model, tabs);
  const automatic = automaticBondsOf(model);
  const coloring = new Coloring(
    config,
    model === null ? {} : schemeTableOf(labeledStructureOf(model, config), config),
    new Map(labelEntriesOf(model, config).map((entry) => [entry.label, entry.element] as const)),
  );
  const detect = (options: DetectionOptions) => {
    if (model === null) return [];
    const view = detectionView(model, config);
    return defaultBondRules(view.structure, view.neighbors, options);
  };
  // A shut section opens with its add row shown (the row is drawn only while the section is open); an open one toggles it.
  const toggleAdd = (sectionShut: boolean) =>
    setDraft((draft) => {
      const scope = scopeOf(tabs, { names, distances });
      return sectionShut || draft === null ? defaultBondNames(scope.distances, scope.names) : null;
    });
  return (
    <DockSection
      id="bonds"
      title="Bonds"
      count={config.bonds.length}
      add={names.length === 0 ? undefined : { label: "Add a bond", onAdd: toggleAdd }}
    >
      {partial && <p className={DOCK_NOTE}>Distances sampled (structure too dense)</p>}
      {config.bonds.length === 0 && draft === null && <p className={DOCK_NOTE}>No bond rules yet.</p>}
      <StylePane
        section="bonds"
        nodes={bondsNodes({
          config,
          coloring,
          names,
          distances,
          apply,
          draft,
          onDraft: setDraft,
          automatic,
          detected: detectedValuesOf(model),
          detection,
          onDetection: setDetection,
          detect,
          tabs,
        })}
      />
    </DockSection>
  );
}

export function ShapesSection(props: SectionProps) {
  const apply = useEdits(props);
  const [draft, setDraft] = useState<ShapeDraft | null>(null);
  const { config, names } = props;
  const count = config.polyhedra.length + config.clusters.length;
  // The shown structure: detection reads its structure and cell, and the page keeps which polyhedra and rings it made.
  const model = activeModel.value;
  const tabs = useRuleTabs(props, model);
  const distances = ruleDistances(props, model, tabs);
  const toggleAdd = (sectionShut: boolean) =>
    setDraft((draft) => {
      const scope = scopeOf(tabs, { names, distances });
      return sectionShut || draft === null ? newShapeDraft(scope.distances, scope.names) : null;
    });
  const automatic = automaticPolyhedraOf(model);
  const automaticRings = automaticRingsOf(model);
  const labels = labelEntriesOf(model, config);
  const coloring = new Coloring(
    config,
    model === null ? {} : schemeTableOf(labeledStructureOf(model, config), config),
    new Map(labels.map((entry) => [entry.label, entry.element] as const)),
  );
  const detect = () => {
    if (model === null) return { polyhedra: [], rings: [], emitted: [] };
    const view = detectionView(model, config);
    return detectShapes(view.structure, view.neighbors, config);
  };
  return (
    <DockSection
      id="shapes"
      title="Shapes"
      count={count}
      add={names.length === 0 ? undefined : { label: "Add a shape", onAdd: toggleAdd }}
    >
      {count === 0 && draft === null && <p className={DOCK_NOTE}>No polyhedra or clusters yet.</p>}
      <StylePane
        section="shapes"
        nodes={shapesNodes({
          config,
          names,
          distances,
          apply,
          draft,
          onDraft: setDraft,
          automatic,
          automaticRings,
          coloring,
          detected: detectedValuesOf(model),
          detect,
          tabs,
        })}
      />
    </DockSection>
  );
}

// The Motion section: the bake's form and break settings (motion-nodes.ts). It is on the dock while a trajectory is on show
// (inspector.tsx).
export function MotionSection(props: SectionProps) {
  const apply = useEdits(props);
  return (
    <DockSection id="motion" title="Motion">
      <StylePane section="motion" nodes={motionNodes(props.config, apply)} />
    </DockSection>
  );
}
