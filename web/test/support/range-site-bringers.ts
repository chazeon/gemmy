// The R58 page tests derive atom provenance from today's whole-run records
// and config. The small fixtures use a fixed display box and no molecule placement.
import { type SceneConfig } from "@/build/config/config";
import { type RunScene, type RunSegment, type SampleFrames } from "@/build/engine/run-types";
import { sampleRun } from "@/build/engine/sample";
import { type Scene } from "@/core/model/scene";
import { type SiteBringers, type SitePayload } from "@/view/draw-data/site-bringers";

export function withBringers(run: RunScene, frames: SampleFrames, config: SceneConfig): RunScene {
  const sites = Array.from({ length: run.frameCount }, (_, k) => {
    const scene = sampleRun(run, frames, {
      k,
      alphaEff: 0,
      topologyRevision: 0,
      styleRevision: 0,
      hidden: () => false,
    });
    return bringersOn(scene, { config, window: run.window });
  });
  const atoms = run.atoms.map((atom) => {
    const segments: RunSegment<SitePayload>[] = [];
    for (const { run: span, payload } of atom.segments) {
      for (let k = span.start; k < (span.end ?? run.frameCount); k++) {
        const bringers = sites[k].get(payload.point);
        const previous = segments.at(-1);
        if (
          previous?.run.end === k &&
          JSON.stringify(previous.payload.bringers) === JSON.stringify(bringers) &&
          segments.length > 0 &&
          segments.at(-1)!.payload.radius === payload.radius &&
          segments.at(-1)!.payload.material === payload.material
        ) {
          previous.run.end = k + 1;
        } else {
          segments.push({ run: { start: k, end: k + 1 }, payload: { ...payload, ...(bringers && { bringers }) } });
        }
      }
    }
    return { ...atom, segments };
  });
  return { ...run, atoms };
}

function bringersOn(scene: Scene, { config, window }: { config: SceneConfig; window: RunScene["window"] }) {
  const outside = new Map<string, SiteBringers>();
  for (const point of scene.points) {
    if (
      !point.ref ||
      !point.fractional.some(
        (x, i) =>
          window.kinds[i] !== "uncut" && (x < window.low[i] - config.cell.eps || x > window.high[i] + config.cell.eps),
      )
    )
      continue;
    outside.set(point.key, { polyhedra: [], bonds: [], shell: String(config.select.shell_of) === point.ref });
  }
  for (const hull of scene.polyhedra) {
    for (const ligand of hull.ligands) {
      const rules = outside.get(ligand)?.polyhedra;
      if (rules !== undefined && !rules.includes(hull.rule)) rules.push(hull.rule);
    }
  }
  for (const bond of scene.bonds) {
    if (config.bonds[bond.rule].complete === "none") continue;
    for (const endpoint of bond.points) {
      const rules = outside.get(endpoint)?.bonds;
      if (rules !== undefined && !rules.includes(bond.rule)) rules.push(bond.rule);
    }
  }
  for (const [key, bringers] of outside) {
    if (!bringers.shell && bringers.polyhedra.length === 0 && bringers.bonds.length === 0) outside.delete(key);
  }
  return outside;
}
