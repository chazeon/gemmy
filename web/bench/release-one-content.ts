// Bundled against the archived Release 1 source by bench_run_content.sh.
import { openAsBlob, readFileSync } from "node:fs";
import { basename } from "node:path";
import { compileFirstFrame } from "@/build/compile/first-frame";
import { loadConfigFile, resolvedPeriodic, withPbc } from "@/build/config/config";
import { withDetectedLists } from "@/build/detect/detected-lists";
import { Baker } from "@/build/motion/bake";
import { inlineExecutor } from "@/build/motion/pool";
import { aliveOn } from "@/build/motion-compile/baked";
import { placeFrames } from "@/build/motion-compile/frame-shifts";
import { bakeRulesFor } from "@/build/motion-compile/motion-rules";
import { buildWholeRunSteps, scanWanderHitsSteps } from "@/build/motion-compile/motion-topology";
import { TextFrameSource } from "@/build/trajectory/frame-source";
import { TrajectoryRead } from "@/build/trajectory/read-job";
import { type PageFrame, pageBase, pageFrame } from "@/build/trajectory/store";
import { type Frame, trajectoryFrame } from "@/core/model/frames";
import { openSource } from "@/read/gzip/source";
import { createDecoder } from "@/read/structure/decode";
import { initStructureReader } from "@/read/structure/fastatoms";
import { fastatomsReaders } from "@/read/structure/fastatoms-readers";
import { handoffOf, readHead } from "@/read/structure/head";
import { neighborPairsBatch, neighborSource } from "@/read/structure/neighbors";
import { normalizationChoices } from "@/read/structure/normalize/normalize";

function finish<T>(steps: Generator<void, T, void>): T {
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

async function content(dump: string, configPath: string, k: number) {
  await initStructureReader();
  const parsed = loadConfigFile(configPath, readFileSync(configPath, "utf8"));
  const file = await openAsBlob(dump);
  const bytes = await openSource(file);
  const fileName = basename(dump);
  const options = { fileName, configTypes: parsed.config.types };
  const head = await readHead(bytes, fileName, { ...options, format: null }, fastatomsReaders);
  if (head.kind === "types" || head.kind === "format") throw new Error(`The read needs a ${head.kind} choice`);
  const { structure } = head;
  const neighbors = neighborSource(structure, resolvedPeriodic(parsed.config.cell, structure.pbc));
  const detected = withDetectedLists(parsed.config, structure, neighbors, parsed.absent);
  const hidden = process.env.BENCH_HIDE_HULLS === "1";
  const config = withPbc(
    {
      ...detected,
      polyhedra: detected.polyhedra.map((rule) => ({ ...rule, visible: rule.visible && !hidden })),
    },
    structure,
  );
  const frame = compileFirstFrame(structure, neighbors, config, { names: () => [], read: readFileSync }, true);
  const baker = new Baker(bakeRulesFor(frame, config, structure.atoms.length)!, neighborPairsBatch);
  const frames: PageFrame[] = [];
  let base: Float64Array;
  const add = (batch: Frame[]) => {
    const projected = batch.map(trajectoryFrame);
    baker.push(projected);
    for (const native of projected) frames.push(pageFrame(native, base));
  };
  await new TrajectoryRead({
    source: new TextFrameSource(fileName, file, bytes, handoffOf(head)),
    context: { options, binary: null, choices: normalizationChoices(config) },
    makeDecoder: createDecoder,
    executor: inlineExecutor(null),
    bake: null,
    mode: "read",
    post: () => {},
    native: {
      opened(first) {
        base = pageBase(trajectoryFrame(first));
        add([first]);
      },
      frames: (batch) => add(batch.frames),
      async installed() {},
      async ended(failure) {
        if (failure !== null) throw new Error(failure);
      },
    },
  }).run();
  const input = {
    frame,
    config,
    frames: frame.centering === null ? frames : placeFrames(frames, frame.centering),
    base: base!,
  };
  const { scene, alive } = finish(buildWholeRunSteps(input, baker.finish(), finish(scanWanderHitsSteps(input))));
  const points = new Map(scene.points.map(({ id, ref }) => [id, ref]));
  const atoms = scene.primitives.atoms.filter((_, i) => aliveOn(alive.atoms[i], k));
  const hulls = scene.primitives.polyhedra.filter((_, i) => aliveOn(alive.polyhedra[i], k));
  return {
    engine: "release-1",
    hidden,
    frame: k + 1,
    atoms: atoms.length,
    aluminum: atoms.filter(({ element }) => element === "Al").length,
    images: atoms.filter(({ point_id }) => points.get(point_id)?.includes("+")).length,
    polyhedra: hulls.length,
    imageCenters: hulls.filter(({ center_point_id }) => points.get(center_point_id)?.includes("+")).length,
    distinctAtoms: new Set(atoms.map(({ point_id }) => points.get(point_id)?.split("+", 1)[0])).size,
    rules: config.polyhedra,
  };
}

const [dump, config, frame] = process.argv.slice(2);
console.log(JSON.stringify(await content(dump, config, Number(frame) - 1)));
