// Placed images kept by selection and its shell contribute points. Spheres follow the sites'
// lifetime, with visibility and coverage applied by either the assembler or the page.

import { selectIsActive } from "@/build/config/config";
import { nameMatches } from "@/build/rules/sites";
import { siteRef } from "@/read/structure/atom-identity";
import { type DirtyIds } from "./dirty-ids";
import { type SiteKey } from "./interval-mirror";
import { type Model } from "./interval-model";
import { type SegmentValue } from "./interval-segments";
import { grown } from "./machines/grow";
import { type AtomFacts, type End } from "./style-facts";
import { paintAtom } from "./style-paint";

export class AtomKind {
  // The sites the select's shell names (set by the shell owner of the select's ref).
  shell: ReadonlySet<SiteKey> = new Set();
  readonly strict: boolean;
  private readonly wanted: Set<number>;
  private readonly values: SegmentValue<AtomFacts>[];
  // Bit 0 means placed and selected. Bit 1 means shown only through the selection shell.
  private provenance = new Uint8Array(64);
  private readonly point = { base: {}, facts: undefined, paint: null };

  constructor(private readonly model: Model) {
    const { select } = model.config;
    this.strict = selectIsActive(select);
    this.wanted = new Set(select.indices);
    const values = new Map<End, SegmentValue<AtomFacts>>();
    this.values = model.ends.map((end, atom) => {
      let value = values.get(end);
      if (value !== undefined) return value;
      value = {
        base: model.drawing && model.hidden[atom] ? { hidden: true } : {},
        facts: { end },
        paint: paintAtom as never,
      };
      values.set(end, value);
      return value;
    });
  }

  describePoint(site: SiteKey) {
    const { images } = this.model;
    return { key: images.key(site), statics: { image: images.at(site), members: [] } };
  }

  describeAtom(site: SiteKey) {
    return { key: this.model.images.key(site), statics: {} };
  }

  wireAtom(style: object, site: SiteKey): object {
    return { ...style, point: this.model.images.key(site) };
  }

  wirePoint(site: SiteKey): object {
    const { model } = this;
    const { atom, n } = model.images.at(site);
    const { element, label } = model.prepared.sites[atom];
    return { element, label, ref: siteRef({ index: atom, shift: n }, model.wrapOf(atom)) };
  }

  private isPlacedAndKept(site: SiteKey): boolean {
    const { model } = this;
    if (!model.mirror.isPlaced(site)) return false;
    if (!this.strict) return true;
    const { atom } = model.images.at(site);
    const names = model.prepared.sites[atom];
    return this.wanted.has(atom) || model.config.select.labels.some((label) => nameMatches(label, names as never));
  }

  // Apply presence and provenance changes independently, since shell sites can remain drawn.
  update(candidates: DirtyIds, atomSites: DirtyIds): SiteKey[] {
    const { model } = this;
    const changed: SiteKey[] = [];
    candidates.drain((site) => {
      const placed = this.isPlacedAndKept(site);
      const provenance = placed ? 1 : this.strict && this.shell.has(site) ? 2 : 0;
      if (model.bringers !== null) {
        if (site >= this.provenance.length) this.provenance = grown(this.provenance, site + 1);
        if (this.provenance[site] !== provenance) {
          this.provenance[site] = provenance;
          atomSites.add(site);
        }
      }
      const now = provenance !== 0;
      if (now === model.isShown(site)) return;
      model.setShown(site, now);
      model.sites.step(site, now ? 1 : -1);
      changed.push(site);
    });
    return changed;
  }

  // The point and atom records of a site, on this frame.
  evaluate(site: SiteKey): void {
    const { model } = this;
    const { atom } = model.images.at(site);
    const live = model.sites.isLive(site);
    model.emit({
      collection: "points",
      id: 2 * site,
      value: live ? this.point : null,
    });
    const hidden = model.hidden[atom];
    const drawn = live && (model.drawing || !(hidden || model.coveredCenters.isLive(site)));
    const value = this.values[atom];
    const bringers =
      drawn && model.bringers !== null && this.provenance[site] !== 1
        ? model.bringers.of(site, this.provenance[site] === 2, {
            bonds: model.config.bonds.length,
            polyhedra: model.config.polyhedra.length,
          })
        : undefined;
    model.emit({
      collection: "atoms",
      id: site,
      value: !drawn ? null : bringers === undefined ? value : { ...value, base: { ...value.base, bringers } },
    });
  }

  needsBringers(site: SiteKey): boolean {
    return this.provenance[site] !== 1;
  }
}
