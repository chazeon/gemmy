// Sample the selected record and the points its card reads from the committed drawing.

import { type RunSegment, segmentAt } from "@/build/engine/run-types";
import { atomPointPosition, centroid, sampledCell } from "@/build/engine/sample";
import { fractionsOf } from "@/build/engine/transform";
import { type CommittedSample } from "@/build/engine/types";
import {
  entityIn,
  type Found,
  findSelection,
  instanceIn,
  type LiveSelection,
  type SelectableCollection,
} from "@/build/selection/live";
import { type Point } from "@/core/model/scene";
import { type PublicationStore } from "@/view/draw-data/exact-store";
import { type SitePayload, withoutBringers } from "@/view/draw-data/site-bringers";
import { recordHidden } from "@/view/draw-data/slot-mask";
import { type Drawn } from "./committed";
import { type ReadoutScene } from "./readout";

function segment<Payload>(record: { segments: RunSegment<Payload>[] }, k: number): Payload {
  return segmentAt(record.segments, k)!.payload;
}

export function selectedCopy({ publication, sample }: Drawn, selected: LiveSelection): Found | null {
  const { loaded, store, layout, ruleIds } = publication;
  if (loaded !== null) return findSelection(loaded, ruleIds, selected);
  const { collection } = selected;
  const entity = entityIn(selected, ruleIds);
  if (entity === null) return null;
  const own = instanceIn(selected, ruleIds)!;
  const k = sample.recordsK ?? sample.k;
  const shown = (record: { key: string; segments: RunSegment<unknown>[] }) =>
    segmentAt(record.segments, k) !== null && !recordHidden(layout, { collection, key: record.key }, k);
  const record = store.record(collection, own, k);
  if (record !== undefined && shown(record)) return { instance: own, entity };
  for (const copy of store.copies(collection, entity, k)) {
    if (shown(copy)) return { instance: copy.key, entity };
  }
  return null;
}

function pointSampler(store: PublicationStore, run: Drawn["publication"]["layout"]["run"], sample: CommittedSample) {
  const cell = sampledCell(run, sample, store.frames);
  const k = sample.recordsK ?? sample.k;
  const made = new Map<string, Point>();
  function point(key: string): Point {
    const cached = made.get(key);
    if (cached !== undefined) return cached;
    const record = store.record("points", key, k)!;
    const position =
      record.image === null
        ? centroid(record.members.map((member) => point(member).position))
        : atomPointPosition(record.image, store.frames, sample, cell);
    const value = {
      key,
      ...segment(record, k),
      position,
      fractional: fractionsOf(position, cell.lattice),
    };
    made.set(key, value);
    return value;
  }
  return { point, made };
}

export function selectedScene(frame: Drawn, at: { collection: SelectableCollection; instance: string }): ReadoutScene {
  const { publication, sample } = frame;
  if (publication.loaded !== null) return publication.loaded;
  const { store, layout } = publication;
  const { collection, instance } = at;
  const k = sample.recordsK ?? sample.k;
  const doc: ReadoutScene = { rules: layout.run.rules, points: [], atoms: [], bonds: [], polyhedra: [], clusters: [] };
  const { point, made } = pointSampler(store, layout.run, { ...sample, alphaEff: 0 });
  if (collection === "atoms") {
    const { hidden: _hidden, ...atom } = withoutBringers(
      segment(store.record("atoms", instance, k)!, k) as SitePayload,
    );
    doc.atoms.push({ key: instance, ...atom });
    point(atom.point);
    for (const key of store.hostKeys(atom.point, k)) {
      const record = store.record("polyhedra", key, k)!;
      const { rule, entity } = record;
      const segment = segmentAt(record.segments, k);
      if (
        segment === null ||
        !segment.payload.ligands.includes(atom.point) ||
        recordHidden(layout, { collection: "polyhedra", key }, k)
      )
        continue;
      const { covers: _covers, ...payload } = segment.payload;
      doc.polyhedra.push({ key, entity, rule, ...payload });
      point(payload.center);
    }
  } else if (collection === "bonds") {
    const record = store.record("bonds", instance, k)!;
    const { rule, entity } = record;
    const { hidden: _hidden, ...payload } = segment(record, k);
    doc.bonds.push({ key: instance, entity, rule, ...payload });
    payload.points.forEach(point);
  } else if (collection === "polyhedra") {
    const record = store.record("polyhedra", instance, k)!;
    const { rule, entity } = record;
    const { covers: _covers, ...payload } = segment(record, k);
    doc.polyhedra.push({ key: instance, entity, rule, ...payload });
    point(payload.center);
    payload.ligands.forEach(point);
  } else {
    const record = store.record("clusters", instance, k)!;
    const { rule, entity } = record;
    const payload = segment(record, k);
    doc.clusters.push({ key: instance, entity, rule, ...payload });
    point(payload.centroid);
    payload.members.forEach(point);
  }
  doc.points = [...made.values()];
  return doc;
}
