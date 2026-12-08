// Visibility requested by the page for the records its layout already holds.
import { DEFAULT_ELEMENT_KEY, type SceneConfig } from "@/build/config/config";
import { type HullPayload, segmentAt } from "@/build/engine/run-types";
import { styledBond, styledPolyhedron } from "@/build/rules/rule-styles";
import { type Scene } from "@/core/model/scene";
import { type RuleIds } from "@/core/model/session";
import { type PublicationStore } from "./exact-store";
import { type SiteBringers, type SitePayload } from "./site-bringers";
import { SlotCoverage } from "./slot-coverage";
import { type Collection, type Owner, type SlotLayout } from "./slot-types";

type Hidden = (collection: Collection | "points", key: string, frame: number) => boolean;
// A layout owns one mask, its coverage cursor and the revision last presented on the canvas.
interface MaskState {
  hidden?: Hidden;
  coverage?: SlotCoverage;
  styledBringers: boolean;
  revision: number;
  changed: boolean;
}

const masks = new WeakMap<SlotLayout, MaskState>();

export function styleCanChangeBringers(layout: SlotLayout): boolean {
  return masks.get(layout)?.styledBringers === true;
}

export function advanceCoverage(layout: SlotLayout, frame: number, all: boolean): Iterable<Owner> {
  return masks.get(layout)?.coverage?.advance(layout, frame, all) ?? [];
}

export function visibilityRevision(layout: SlotLayout): number {
  return masks.get(layout)?.revision ?? 0;
}

export function visibilityChanged(layout: SlotLayout): boolean {
  return masks.get(layout)?.changed === true;
}

export function visibilityDrawn(layout: SlotLayout): void {
  const state = masks.get(layout);
  if (state !== undefined) state.changed = false;
}

export function clearSlotMask(layout: SlotLayout): void {
  const state = masks.get(layout);
  if (state !== undefined) {
    state.hidden = state.coverage = undefined;
    state.styledBringers = false;
  }
  layout.shownAt = null;
}

interface MaskRecord {
  collection: Collection | "points";
  key: string;
}

export function recordHidden(layout: SlotLayout, { collection, key }: MaskRecord, frame: number): boolean {
  return masks.get(layout)?.hidden?.(collection, key, frame) === true;
}

interface Visibility {
  config: SceneConfig;
  ids: RuleIds;
}

interface MaskInput {
  layout: SlotLayout;
  store: PublicationStore;
  installed: Visibility;
  requested: Visibility;
}

export function setSlotMask({ layout, store, installed, requested }: MaskInput): void {
  const { config, ids } = requested;
  const previous = installed.config;
  const rules = <K extends keyof RuleIds>(kind: K, fields: (rule: SceneConfig[K][number]) => object) =>
    previous[kind].map((rule, index) => {
      const id = installed.ids[kind][index];
      const next = config[kind][id === undefined ? index : ids[kind].indexOf(id)];
      return next === undefined ? rule : { ...rule, ...fields(next) };
    });
  const state: MaskState = masks.get(layout) ?? { styledBringers: false, revision: 0, changed: false };
  const hidden = visibilityMask(
    { layout, store, state },
    {
      config,
      bonds: rules("bonds", ({ visible }) => ({ visible })) as SceneConfig["bonds"],
      polyhedra: rules("polyhedra", ({ visible, hide_covered_bonds }) => ({
        visible,
        hide_covered_bonds,
      })) as SceneConfig["polyhedra"],
      clusters: rules("clusters", ({ visible }) => ({ visible })) as SceneConfig["clusters"],
    },
  );
  if (hidden !== null || state.hidden !== undefined) {
    state.hidden = hidden ?? undefined;
    state.changed = true;
    state.revision++;
  }
  masks.set(layout, state);
}

type MaskRules = Pick<SceneConfig, "bonds" | "polyhedra" | "clusters"> & { config: SceneConfig };

function visibilityMask(
  { layout, store, state }: Pick<MaskInput, "layout" | "store"> & { state: MaskState },
  { config, bonds, polyhedra, clusters }: MaskRules,
): Hidden | null {
  const hiddenAtom = [...Object.values(config.elements), ...Object.values(config.element_styles)].some(
    ({ visible, representation }) => visible === false || representation === "hidden",
  );
  const bondStyles = config.bond_styles.some(({ visible }) => !visible) ? config.bond_styles : [];
  const hullStyles = config.polyhedron_styles;
  state.styledBringers = layout.ranged && (bondStyles.length > 0 || hullStyles.some(({ visible }) => !visible));
  const hideBonds = bondStyles.length > 0 || bonds.some(({ visible }) => !visible);
  const hideHulls = hullStyles.some(({ visible }) => !visible) || polyhedra.some(({ visible }) => !visible);
  const hideClusters = clusters.some(({ visible }) => !visible);
  const hasCoverage = [...polyhedra, ...hullStyles].some(({ hide_covered_bonds }) => hide_covered_bonds);
  state.coverage = undefined;
  if (!(hiddenAtom || hideBonds || hideHulls || hideClusters || hasCoverage)) return null;
  const named = (key: string, frame: number) => {
    const { element, label } = segmentAt(store.record("points", key, frame)!.segments, frame)!.payload;
    return { element, label: label ?? element };
  };
  const styledHull = hullStyle(polyhedra, hullStyles, named);
  const coverage = hasCoverage
    ? new SlotCoverage(store, (record, hull, frame) => {
        const rule = styledHull(record.rule, hull, frame);
        return rule.visible && rule.hide_covered_bonds;
      })
    : null;
  state.coverage = coverage ?? undefined;
  return recordMask({
    layout,
    store,
    coverage,
    styledHull,
    config,
    rules: { bonds, polyhedra, clusters },
    flags: { hiddenAtom, hideBonds, hideHulls, hideClusters },
    named,
  });
}

type NamedPoint = (key: string, frame: number) => { element: string; label: string };

function hullStyle(rules: SceneConfig["polyhedra"], styles: SceneConfig["polyhedron_styles"], named: NamedPoint) {
  const resolved = new WeakMap<HullPayload, SceneConfig["polyhedra"][number]>();
  return (index: number, hull: HullPayload, frame: number) => {
    const rule = rules[index];
    if (!rule.visible || styles.length === 0) return rule;
    const known = resolved.get(hull);
    if (known !== undefined) return known;
    const styled = styledPolyhedron(
      rule,
      styles,
      named(hull.center, frame),
      hull.ligands.map((key) => named(key, frame)),
    );
    resolved.set(hull, styled);
    return styled;
  };
}

interface RecordMask {
  layout: SlotLayout;
  store: PublicationStore;
  coverage: SlotCoverage | null;
  styledHull: ReturnType<typeof hullStyle>;
  config: SceneConfig;
  rules: Pick<SceneConfig, "bonds" | "polyhedra" | "clusters">;
  flags: { hiddenAtom: boolean; hideBonds: boolean; hideHulls: boolean; hideClusters: boolean };
  named: NamedPoint;
}

function recordMask({ layout, store, coverage, styledHull, config, rules, flags, named }: RecordMask): Hidden {
  const ranged = layout.ranged;
  const { bonds, polyhedra, clusters } = rules;
  const { hiddenAtom, hideBonds, hideHulls, hideClusters } = flags;
  const { bond_styles: bondStyles, polyhedron_styles: hullStyles } = config;
  const bondVisible: BringerVisibility["bondVisible"] = (rule, [a, b], frame) =>
    bonds[rule].visible &&
    (bondStyles.length === 0 || styledBond(bonds[rule], bondStyles, named(a, frame), named(b, frame)).visible);
  const watchers = { store, bonds, polyhedra, styledHull, bondVisible, bondStyles, hullStyles };
  const checkBringers = ranged && (hideBonds || hideHulls);
  const siteHidden = (atomRecord: boolean, key: string, frame: number) => {
    if (atomRecord && coverage?.at(frame).atom(key)) return true;
    if (!checkBringers && !(atomRecord && hiddenAtom)) return false;
    const atom = store.segment("atoms", key, frame)?.payload as SitePayload | undefined;
    if (atom === undefined) return false;
    if (atomRecord && hiddenAtom && pointHidden(config, named(atom.point, frame))) return true;
    return (
      checkBringers &&
      atom.bringers !== undefined &&
      !isBrought({ point: atom.point, frame, bringers: atom.bringers }, watchers)
    );
  };
  const hidden = {
    points: (key, frame) => siteHidden(false, key, frame),
    atoms: (key, frame) => siteHidden(true, key, frame),
    bonds(key, frame) {
      if (!hideBonds && coverage === null && !(ranged && hiddenAtom)) return false;
      const record = store.record("bonds", key, frame)!;
      if (!bonds[record.rule].visible) return true;
      const bond = segmentAt(record.segments, frame);
      if (bond === null) return false;
      const [a, b] = bond.payload.points;
      if (ranged && hiddenAtom && (pointHidden(config, named(a, frame)) || pointHidden(config, named(b, frame))))
        return true;
      if (coverage?.at(frame).bond(a, b)) return true;
      return !bondVisible(record.rule, bond.payload.points, frame);
    },
    polyhedra(key, frame) {
      if (!hideHulls) return false;
      const record = store.record("polyhedra", key, frame)!;
      if (!polyhedra[record.rule].visible) return true;
      const hull = segmentAt(record.segments, frame);
      return hull !== null && !styledHull(record.rule, hull.payload, frame).visible;
    },
    clusters: (key, frame) => hideClusters && !clusters[store.record("clusters", key, frame)!.rule].visible,
    arrows(key, frame) {
      if (!ranged || config.displacements.include_hidden) return false;
      const point = store.segment("arrows", key, frame)?.payload.point;
      return (
        point !== undefined &&
        (coverage?.at(frame).atom(point) === true || (hiddenAtom && pointHidden(config, named(point, frame))))
      );
    },
  } satisfies Record<Parameters<Hidden>[0], (key: string, frame: number) => boolean>;
  return (collection, key, frame) => hidden[collection](key, frame);
}

function pointHidden(config: SceneConfig, { element, label }: ReturnType<NamedPoint>): boolean {
  const local = config.elements[label];
  const kind = config.element_styles[element];
  const defaults = config.elements[DEFAULT_ELEMENT_KEY];
  return (
    (local?.visible ?? kind?.visible ?? defaults?.visible) === false ||
    (local?.representation ?? kind?.representation ?? defaults?.representation) === "hidden"
  );
}

interface BringerVisibility {
  store: PublicationStore;
  bonds: SceneConfig["bonds"];
  polyhedra: SceneConfig["polyhedra"];
  bondStyles: SceneConfig["bond_styles"];
  hullStyles: SceneConfig["polyhedron_styles"];
  styledHull: ReturnType<typeof hullStyle>;
  bondVisible(rule: number, points: readonly [string, string], frame: number): boolean;
}

function isBrought(
  { point, frame, bringers }: { point: string; frame: number; bringers: SiteBringers },
  { store, bonds, polyhedra, bondStyles, hullStyles, styledHull, bondVisible }: BringerVisibility,
): boolean {
  if (bringers.shell) return true;
  if (hullStyles.length === 0 && bringers.polyhedra.some((rule) => polyhedra[rule].visible)) return true;
  if (bondStyles.length === 0 && bringers.bonds.some((rule) => bonds[rule].visible)) return true;
  if (hullStyles.length > 0 && bringers.polyhedra.length > 0) {
    for (const key of store.hostKeys(point, frame)) {
      const record = store.record("polyhedra", key, frame)!;
      if (!bringers.polyhedra.includes(record.rule)) continue;
      const hull = segmentAt(record.segments, frame)?.payload;
      if (hull?.ligands.includes(point) && styledHull(record.rule, hull, frame).visible) return true;
    }
  }
  if (bondStyles.length > 0 && bringers.bonds.length > 0) {
    for (const key of store.bondKeys!(point, frame)) {
      const record = store.record("bonds", key, frame)!;
      if (!bringers.bonds.includes(record.rule)) continue;
      const bond = segmentAt(record.segments, frame)?.payload;
      if (bond?.points.includes(point) && bondVisible(record.rule, bond.points, frame)) return true;
    }
  }
  return false;
}

// The committed document uses the same mask as the meshes until the worker supplies the exact run.
type SceneRecords = Pick<Scene | SlotLayout["run"], "atoms" | "bonds" | "polyhedra" | "clusters">;

export function maskedRecords<T extends SceneRecords>(layout: SlotLayout, scene: T, frame: number): T {
  const hidden = masks.get(layout)?.hidden;
  if (hidden === undefined) return scene;
  return {
    ...scene,
    atoms: scene.atoms.filter(({ key }) => !hidden("atoms", key, frame)),
    bonds: scene.bonds.filter(({ key }) => !hidden("bonds", key, frame)),
    polyhedra: scene.polyhedra.filter(({ key }) => !hidden("polyhedra", key, frame)),
    clusters: scene.clusters.filter(({ key }) => !hidden("clusters", key, frame)),
  };
}
