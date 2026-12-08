// The inspector's Atoms, Bonds and Shapes sections. Each draws its own DockSection frame (the header, its count and its +
// button) over a Tweakpane pane built from the config (pane-model.ts). The + button opens the Add row, whose picks are the
// section's state; everything else is the config. A section that throws shows its own message (the dock's boundary).

import { atomsHeaderText, atomsHeaderTitle } from "@/app/react/style-panel/atoms-summary";
import { atomsTab, chooseAtomsTab } from "@/app/react/style-panel/atoms-tab";
import { detectionView } from "@/app/react/style-panel/detection-view";
import { labeledStructureOf } from "@/app/react/style-panel/panel-facts";
import { defaultBondNames } from "@/app/react/style-panel/style-panel-model";
import { chooseColorScheme } from "@/app/tab/color-scheme";
import { activePanel, setPanelField } from "@/app/tab/panel-state";
import { activeModel, type StructureModel } from "@/app/tab/structure-model";
import { setSchemeAtoms } from "@/build/config/config-edit-scheme";
import { schemeTableOf } from "@/build/config/config-kind";
import { defaultShapesOf } from "@/build/detect/default-kind";
import { defaultBondRules, labelsOf } from "@/build/detect/default-rules";
import { detectionOptionsOf } from "@/build/detect/detected-lists";
import { Coloring } from "@/build/rules/style-resolve";
import { LABEL_ORDER } from "@/core/lib/pair-name";
import { atomicNumber } from "@/core/model/elements";
import { type BondDraft, type ShapeDraft } from "@/core/model/session";
import { DOCK_NOTE } from "../inspector/contract";
import { DockSection } from "../inspector/dock-section";
import { useSignal } from "../use-signal";
import { atomsNodes } from "./atoms-nodes";
import { bondsNodes } from "./bonds-nodes";
import { type AtomColors, type LabelEntry } from "./elements-nodes";
import { motionNodes } from "./motion-nodes";
import { StylePane, useEdits } from "./pane";
import { type SectionProps } from "./props";
import { type RuleTabs, ruleTabsOf, scopeOf, withElementPairs } from "./rule-tabs";
import { newShapeDraft } from "./shape-add-nodes";
import { shapesNodes } from "./shapes-nodes";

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
  const filter = useSignal(activePanel).filter;
  const setFilter = (text: string) => setPanelField("filter", text);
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
  const draft = useSignal(activePanel).bondDraft;
  const setDraft = (next: BondDraft | null) => setPanelField("bondDraft", next);
  const { config, names, partial } = props;
  const bondCount = config.bonds.length + config.bond_styles.length;
  // The shown structure: detection reads its structure and cell.
  const model = activeModel.value;
  const tabs = useRuleTabs(props, model);
  const distances = ruleDistances(props, model, tabs);
  const coloring = new Coloring(
    config,
    model === null ? {} : schemeTableOf(labeledStructureOf(model, config), config),
    new Map(labelEntriesOf(model, config).map((entry) => [entry.label, entry.element] as const)),
  );
  const detect = () => {
    if (model === null) return [];
    const view = detectionView(model, config);
    return defaultBondRules(view.structure, view.neighbors, detectionOptionsOf(config));
  };
  // A shut section opens with its add row shown (the row is drawn only while the section is open); an open one toggles it.
  const toggleAdd = (sectionShut: boolean) => {
    const scope = scopeOf(tabs, { names, distances });
    setDraft(sectionShut || draft === null ? defaultBondNames(scope.distances, scope.names) : null);
  };
  return (
    <DockSection
      id="bonds"
      title="Bonds"
      count={bondCount}
      add={names.length === 0 ? undefined : { label: "Add a bond", onAdd: toggleAdd }}
    >
      {partial && <p className={DOCK_NOTE}>Distances sampled (structure too dense)</p>}
      {bondCount === 0 && draft === null && <p className={DOCK_NOTE}>No bond rules yet.</p>}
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
          detect,
          tabs,
        })}
      />
    </DockSection>
  );
}

export function ShapesSection(props: SectionProps) {
  const apply = useEdits(props);
  const draft = useSignal(activePanel).shapeDraft;
  const setDraft = (next: ShapeDraft | null) => setPanelField("shapeDraft", next);
  const { config, names } = props;
  const count = config.polyhedra.length + config.polyhedron_styles.length + config.clusters.length;
  // The shown structure: detection reads its structure and cell.
  const model = activeModel.value;
  const tabs = useRuleTabs(props, model);
  const distances = ruleDistances(props, model, tabs);
  const toggleAdd = (sectionShut: boolean) => {
    const scope = scopeOf(tabs, { names, distances });
    setDraft(sectionShut || draft === null ? newShapeDraft(scope.distances, scope.names) : null);
  };
  const labels = labelEntriesOf(model, config);
  const coloring = new Coloring(
    config,
    model === null ? {} : schemeTableOf(labeledStructureOf(model, config), config),
    new Map(labels.map((entry) => [entry.label, entry.element] as const)),
  );
  const detect = () => {
    if (model === null) return { polyhedra: [], rings: [] };
    const view = detectionView(model, config);
    return defaultShapesOf(view.structure, view.neighbors);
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
          coloring,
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
      <StylePane section="motion" nodes={motionNodes(props.config, props.centered, apply)} />
    </DockSection>
  );
}
