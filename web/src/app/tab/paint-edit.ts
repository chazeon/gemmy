import { type SceneConfig } from "@/build/config/config";
import { lookInputs } from "@/build/engine/stage-inputs";
import { sameValue } from "@/core/lib/same-value";
import { type RuleIds } from "@/core/model/session";

interface StyleInputs {
  config: SceneConfig;
  ids: RuleIds;
}

// Apply the changed look fields to an older geometry revision, matching geometry rules by session ID.
export function applyPaint(target: StyleInputs, before: StyleInputs, after: StyleInputs): SceneConfig {
  const config = structuredClone(target.config);
  const old = lookInputs(before.config);
  const next = lookInputs(after.config);
  function apply(out: object, previous: object, current: object): void {
    const destination = out as Record<string, unknown>;
    const a = previous as Record<string, unknown>;
    const b = current as Record<string, unknown>;
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (sameValue(a[key], b[key])) continue;
      if (b[key] === undefined) delete destination[key];
      else destination[key] = b[key];
    }
  }

  apply(config.scheme, old.scheme, next.scheme);
  apply(config.materials, old.materials, next.materials);
  apply(config.highlight, old.highlight, next.highlight);
  for (const list of ["elements", "element_styles"] as const) {
    for (const name of new Set([...Object.keys(old[list]), ...Object.keys(next[list])])) {
      const prior = old[list][name];
      const revised = next[list][name];
      if (sameValue(prior, revised)) continue;
      config[list][name] ??= {
        color: null,
        radius: null,
        material: null,
        visible: null,
        representation: null,
      };
      apply(config[list][name], prior ?? {}, revised ?? { color: null, radius: null, material: null });
    }
  }
  for (const list of ["bonds", "polyhedra", "clusters"] as const) {
    after.config[list].forEach((_, index) => {
      const id = after.ids[list][index];
      const from = id === undefined ? index : before.ids[list].indexOf(id);
      const to = id === undefined ? index : target.ids[list].indexOf(id);
      if (old[list][from] !== undefined && config[list][to] !== undefined)
        apply(config[list][to], old[list][from], next[list][index]);
    });
  }
  for (const list of ["bond_styles", "polyhedron_styles"] as const) {
    if (!sameValue(old[list], next[list])) Object.assign(config, { [list]: after.config[list] });
  }
  return config;
}
