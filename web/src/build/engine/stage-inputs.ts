// These projections describe exactly the rule fields each comparison reads.
import { type SceneConfig } from "@/build/config/config";
import { DEFAULTS } from "@/build/config/config-resolve";
import { type StreamSource } from "./run";
import { type Window } from "./window";

type StageAssemblyInputs = Pick<StreamSource, "config" | "vectors"> & { box: Window };

function project<T, K extends keyof T>(...keys: K[]): (value: Pick<T, K>) => Pick<T, K> {
  return (value) => Object.fromEntries(keys.map((key) => [key, value[key]])) as Pick<T, K>;
}

type Bond = SceneConfig["bonds"][number];
type HullStyle = SceneConfig["polyhedron_styles"][number];
type Cluster = SceneConfig["clusters"][number];
type Atom = SceneConfig["elements"][string];
const bondMatch = project<Bond, "a" | "b" | "match" | "except">("a", "b", "match", "except");
const hullMatch = project<HullStyle, "center" | "ligands" | "match" | "except">("center", "ligands", "match", "except");
const clusterMatch = project<Cluster, "atoms" | "match" | "except">("atoms", "match", "except");
const band = project<Bond, "visible" | "min_distance" | "max_distance">("visible", "min_distance", "max_distance");
const atomLook = project<Atom, "color" | "radius" | "material">("color", "radius", "material");
const accents = project<Bond, "color" | "material">("color", "material");
const bondLook = project<Bond, "color" | "material" | "radius" | "style">("color", "material", "radius", "style");
const withBand = <T extends Parameters<typeof band>[0]>(rule: T, match: (rule: T) => object) => ({
  ...match(rule),
  ...band(rule),
});

export const machineInputs = {
  bonds: (rule: Bond) => withBand(rule, bondMatch),
  clusters: (rule: Cluster) => withBand(rule, clusterMatch),
  links: (rule: SceneConfig["polyhedra"][number]) => withBand(rule, hullMatch),
};

export function siteInputs({ config, labels }: Pick<StreamSource, "config" | "labels">) {
  return [config.cell.periodic, labels, config.labels.elements];
}

export const heldRule = {
  bonds: (r: Bond) => [bondMatch(r), band(r)],
  clusters: (r: Cluster) => [clusterMatch(r), band(r)],
  polyhedra: (r: SceneConfig["polyhedra"][number]) => [
    hullMatch(r),
    band(r),
    r.min_coordination,
    r.max_coordination,
    r.topology_mode,
  ],
};

export function lookInputs(config: SceneConfig) {
  const { ghost_opacity, ghost_saturation, ghost_value } = config.highlight;
  const atoms = (styles: SceneConfig["elements"]) =>
    Object.fromEntries(
      Object.entries(styles)
        .map(([name, style]) => [name, atomLook(style)] as const)
        .filter(([, look]) => Object.values(look).some((value) => value != null)),
    );
  return {
    scheme: config.scheme,
    materials: config.materials,
    elements: atoms(config.elements),
    element_styles: atoms(config.element_styles),
    highlight: { ghost_opacity, ghost_saturation, ghost_value },
    bonds: config.bonds.map(bondLook),
    polyhedra: config.polyhedra.map(accents),
    clusters: config.clusters.map(accents),
    bond_styles: config.bond_styles
      .filter((r) =>
        Object.entries(bondLook(r)).some(([key, value]) => value !== DEFAULTS.bond[key as keyof typeof DEFAULTS.bond]),
      )
      .map((r) => ({ ...bondMatch(r), ...bondLook(r) })),
    polyhedron_styles: config.polyhedron_styles
      .filter((r) => r.color !== DEFAULTS.polyhedron.color || r.material !== DEFAULTS.polyhedron.material)
      .map((r) => ({ ...hullMatch(r), ...accents(r) })),
  };
}

export function visibilityInputs(config: SceneConfig) {
  const eyes = (styles: SceneConfig["elements"]) =>
    Object.entries(styles)
      .filter(([, r]) => r.visible != null || r.representation != null)
      .map(([name, { visible, representation }]) => [name, visible, representation])
      .sort();
  return {
    atoms: [eyes(config.elements), eyes(config.element_styles)],
    bonds: config.bonds.map((r) => r.visible),
    hulls: config.polyhedra.map((r) => [r.visible, r.hide_covered_bonds]),
    clusters: config.clusters.map((r) => r.visible),
    bondStyles: config.bond_styles.filter((r) => !r.visible).map(bondMatch),
    hullStyles: config.polyhedron_styles
      .filter((r) => !r.visible || r.hide_covered_bonds)
      .map((r) => ({ ...hullMatch(r), visible: r.visible, coverage: r.hide_covered_bonds })),
  };
}

export function assemblyInputs({ config, vectors, box }: StageAssemblyInputs) {
  const { data_file: _, ...displacements } = config.displacements;
  return {
    box,
    eps: config.cell.eps,
    vectors,
    displacements,
    select: config.select,
    highlight: config.highlight.shell_of,
    labeler: config.labels.labeler,
    visibility: visibilityInputs(config),
    bonds: config.bonds.map(({ a, b, complete }) => [a, b, complete]),
    polyhedra: config.polyhedra.map(({ name, image_centers }) => [name, image_centers]),
    clusters: config.clusters.map(({ name, kind, min_size, max_size, flat }) => [name, kind, min_size, max_size, flat]),
  };
}
