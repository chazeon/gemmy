import { type SceneConfig } from "@/build/config/config";

// The drawing records carry geometry for every eye. The original config stays with the page.
export function drawingConfig(config: SceneConfig): SceneConfig {
  const shown = <R extends { visible: boolean }>(rules: R[]): R[] => rules.map((rule) => ({ ...rule, visible: true }));
  const elements = (styles: SceneConfig["elements"]): SceneConfig["elements"] =>
    Object.fromEntries(
      Object.entries(styles).map(([name, style]) => [
        name,
        {
          ...style,
          visible: null,
          representation: style.representation === "hidden" ? null : style.representation,
        },
      ]),
    );
  return {
    ...config,
    bonds: shown(config.bonds),
    bond_styles: shown(config.bond_styles),
    clusters: shown(config.clusters),
    polyhedra: shown(config.polyhedra).map((rule) => ({ ...rule, hide_covered_bonds: false })),
    polyhedron_styles: shown(config.polyhedron_styles).map((rule) => ({ ...rule, hide_covered_bonds: false })),
    elements: elements(config.elements),
    element_styles: elements(config.element_styles),
  };
}
