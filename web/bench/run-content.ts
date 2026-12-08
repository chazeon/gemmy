// Inspect one exact frame through the production restart compiler and the page's masks.
import { PageRun, setupOf } from "@/app/tab/trajectory-run";
import { setPolyhedronVisible } from "@/build/config/config-edit-polyhedra";
import { prepareRange, rangeCandidates } from "@/build/engine/compile-range";
import { intervalHeader } from "@/build/engine/interval-run";
import { runReach } from "@/build/engine/restart-reach";
import { tagRange } from "@/build/motion/column-delta";
import { compileInline, searchSlice } from "@/build/motion/compile-pool";
import { drawingConfig } from "@/build/motion/drawing-config";
import { fastatomsSearch } from "@/build/motion/pair-search";
import { packFrames } from "@/build/trajectory/drawing-frames";
import { type RunReplay } from "@/build/trajectory/read-replay";
import { type Frame } from "@/core/model/frames";
import { type Structure } from "@/read/structure/structure";
import { commitSample } from "@/view/draw-data/committed-sample";
import { pageRunParts } from "../test/support/page-run-parts";
import { openWindowRead } from "./window-bench-read";

async function readIndex(dump: string, types: string) {
  const read = await openWindowRead(dump, types);
  let head: Frame;
  let structure: Structure;
  let replay: RunReplay;
  await read.run({
    opened(frame, atoms, index) {
      head = frame;
      structure = atoms;
      replay = index!;
    },
    frames() {},
    async installed() {},
    async ended(error) {
      if (error !== null) throw new Error(error);
    },
  });
  return { ...read, head: head!, structure: structure!, replay: replay! };
}

async function content(dump: string, types: string, k: number) {
  const { config, labels, vectors, head, structure, replay } = await readIndex(dump, types);
  const ids = {
    bonds: config.bonds.map((_, i) => String(i)),
    polyhedra: config.polyhedra.map((_, i) => String(i)),
    clusters: config.clusters.map((_, i) => String(i)),
  };
  const first = { config, labels, vectors, ids };
  const page = new PageRun({
    ...pageRunParts(structure, first),
    read: 1,
    revision: 1,
    targetFrame: () => k,
    show: () => {},
  });
  const { tuning } = setupOf(first, 1);
  const source = { config: drawingConfig(config), structure, labels, vectors, search: fastatomsSearch() };
  const options = { ...tuning, history: true, pageMasks: true };
  const [startFrame] = rangeCandidates({ source, options })([head]);
  const frameOne = prepareRange(source, head, { ...options, startFrame });
  const { lead, ahead } = runReach(source, options);
  const from = Math.max(0, k - lead);
  const total = replay.estimate;
  const last = Math.min(total, k + ahead + 1);
  const setup = { source, head, indexedReader: replay.reader, options: { ...options, frameOne } };
  const rows = await searchSlice(setup, { indexed: [await replay.indexed(from, last)], native: [] });
  const input = { from: k, to: k + 1, endOfFile: last === total, expectedInput: last, rows };
  const range = await compileInline({ setup, input }, source.search);
  const tags = { read: 1, configRevision: 1, styleRevision: 1, frames: k + 1 };
  page.count(total);
  page.receive({
    kind: "run-opened",
    tags,
    header: intervalHeader(frameOne, tuning.hysteresis),
    head,
    translation: frameOne.prepared.context.translation,
  });
  for await (const frames of replay.batches(k, k + 1))
    page.receive({
      kind: "run-frames-decoded",
      tags,
      from: k,
      to: k + 1,
      frames: packFrames(frames),
      progress: 1,
      consumed: null,
    });
  await new Promise<void>((installed) => page.receive(tagRange(range, tags), installed));
  const shown = countsAt(page, k);
  page.requestVisibility({ config: setPolyhedronVisible(config, 0, false).config, ids });
  return { engine: "current", frame: k + 1, shown, hidden: countsAt(page, k), rules: config.polyhedra };
}

function countsAt(page: PageRun, k: number) {
  const publication = page.publication!;
  const { document } = commitSample(publication, {
    k,
    alphaEff: 0,
    topologyRevision: publication.topologyRevision,
    styleRevision: 1,
  });
  const points = new Map(document.points.map((point) => [point.key, point]));
  const atoms = document.atoms.map(({ point }) => points.get(point)!);
  const images = (ref: string) => ref.includes("+");
  return {
    atoms: atoms.length,
    aluminum: atoms.filter(({ element }) => element === "Al").length,
    images: atoms.filter(({ ref }) => images(ref)).length,
    polyhedra: document.polyhedra.length,
    imageCenters: document.polyhedra.filter(({ center }) => images(points.get(center)!.ref)).length,
    distinctAtoms: new Set(atoms.map(({ ref }) => ref.split("+", 1)[0])).size,
  };
}

const [dump, types, frame] = process.argv.slice(2);
console.log(JSON.stringify(await content(dump, types, Number(frame ?? "3986") - 1)));
