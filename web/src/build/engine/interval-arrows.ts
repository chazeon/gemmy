// The arrow row of the review's table (phase-4 contract R47). An arrow is one site of a group with a displacement vector. A
// group is a ref's shell (the corners of the center's hulls, which the group also contributes as drawn sites) or, when the
// config names no ref, every drawn site. With include_hidden off an arrow needs a site its style shows and no hull covers.
// A group of a shell whose arrows point `inward: outside` draws an arrow that points into the center with its tip at the
// corner (an anchor), which a corner moving across the plane changes with every key unchanged: those arrows are on the
// geometry watch.

import { type ArrowSpec, makeDisplacements } from "@/build/compile/displacements";
import { DirtyIds } from "./dirty-ids";
import { shellOf } from "./interval-hulls";
import { type SiteKey } from "./interval-mirror";
import { type Model } from "./interval-model";
import { grown } from "./machines/grow";
import { DISPLACEMENT_RADIUS, paintArrow } from "./style-paint";

export class ArrowKind {
  readonly enabled: boolean;
  // The center of each ref group (none when the config names no ref: the one group is every drawn site).
  readonly centers: SiteKey[];
  // The arrows (group, site) whose anchor depends on geometry.
  private readonly watched = new Set<number>();
  private readonly dirty = new DirtyIds();
  private drawn = new Uint8Array(64);
  private readonly width: number;
  private readonly corners: SiteKey[][];
  private readonly outside: boolean;

  constructor(private readonly model: Model) {
    const { config, prepared } = model;
    this.enabled = config.displacements.enabled;
    const refs = prepared.refs.displacements.length > 0 ? prepared.refs.displacements : prepared.refs.highlight;
    this.centers = refs.map((ref) => model.refKey(ref));
    this.corners = this.centers.map(() => []);
    this.width = Math.max(1, this.centers.length);
    this.outside = config.displacements.inward === "outside";
  }

  get hasRefs(): boolean {
    return this.centers.length > 0;
  }

  get touched(): number {
    return this.dirty.touched;
  }

  markSite(site: SiteKey): void {
    if (!this.enabled) return;
    for (let g = 0; g < this.width; g++) this.dirty.add(site * this.width + g);
  }

  flush(): void {
    for (const id of this.watched) this.dirty.add(id);
    this.dirty.drain((id) => this.evaluate(id));
  }

  describe(id: number) {
    const site = Math.floor(id / this.width);
    const g = id % this.width;
    const { images } = this.model;
    return { key: `${images.key(site)}|${g}`, statics: { entity: `${images.at(site).atom}|${g}` } };
  }

  wire(payload: object): object {
    const { point, ...rest } = payload as { point: number };
    return { ...rest, point: this.model.images.key(point) };
  }

  // The groups a center's atom heads.
  groupsOfAtom(atom: number): number[] {
    return this.centers.flatMap((center, g) => (this.model.images.at(center).atom === atom ? [g] : []));
  }

  // Finds a ref group's corners again (its center's occurrences changed): they are what the group contributes as drawn sites.
  evaluateShell(g: number): void {
    const { model } = this;
    const before = this.corners[g];
    const now = shellOf(model, this.centers[g]);
    this.corners[g] = now;
    model.sites.replace(before, now);
    for (const site of before) this.dirty.add(site * this.width + g);
    for (const site of now) this.dirty.add(site * this.width + g);
  }

  private evaluate(id: number): void {
    const site = Math.floor(id / this.width);
    const g = id % this.width;
    const { model } = this;
    const { config, prepared } = model;
    const disp = config.displacements;
    const { atom, n } = model.images.at(site);
    const inGroup = this.hasRefs ? this.corners[g].includes(site) : model.sites.isLive(site);
    const shows = disp.include_hidden || (!model.hidden[atom] && !model.coveredCenters.isLive(site));
    let arrow: ArrowSpec | null = null;
    if (inGroup && shows) {
      const inwardFrom = this.hasRefs && this.outside ? centerPosition(model, this.centers[g]) : null;
      [arrow] = makeDisplacements(
        [model.geo.siteOf(atom, n)],
        prepared.vectors ?? {},
        disp.scale,
        disp.style,
        inwardFrom,
      );
    }
    if (arrow != null && this.hasRefs && this.outside) this.watched.add(id);
    else this.watched.delete(id);
    if (id >= this.drawn.length) this.drawn = grown(this.drawn, id + 1);
    const next = arrow == null ? 0 : arrow.anchor === "tail" ? 1 : 2;
    if (this.drawn[id] === next) return;
    this.drawn[id] = next;
    model.emit({
      collection: "arrows",
      id,
      value:
        arrow === null || arrow === undefined
          ? null
          : {
              base: {
                point: site,
                vector: arrow.vector,
                mode: arrow.mode,
                anchor: arrow.anchor,
                radius: DISPLACEMENT_RADIUS,
              },
              facts: { end: model.ends[atom] },
              paint: paintArrow as never,
            },
    });
  }
}

function centerPosition(model: Model, center: SiteKey) {
  const { atom, n } = model.images.at(center);
  return model.geo.siteOf(atom, n).position;
}
