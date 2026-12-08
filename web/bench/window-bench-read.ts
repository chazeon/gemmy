// The viewer's text read pipeline, with the same config and sidecar resolution for both R54 probes.
import { openAsBlob, readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { labeledStructure, loadLabels, loadVectors } from "@/build/compile/pipeline";
import { loadConfigFile, resolvedPeriodic } from "@/build/config/config";
import { withDetectedLists } from "@/build/detect/detected-lists";
import { inlineExecutor } from "@/build/motion/pool";
import { type ParseExecutor } from "@/build/motion/pool-protocol";
import { TextFrameSource } from "@/build/trajectory/frame-source";
import { type NativeSink, TrajectoryRead } from "@/build/trajectory/read-job";
import { openSource } from "@/read/gzip/source";
import { createDecoder } from "@/read/structure/decode";
import { initStructureReader } from "@/read/structure/fastatoms";
import { fastatomsReaders } from "@/read/structure/fastatoms-readers";
import { handoffOf, readHead } from "@/read/structure/head";
import { neighborSource } from "@/read/structure/neighbors";
import { normalizationChoices } from "@/read/structure/normalize/normalize";

export async function openWindowRead(
  trajectory: string,
  configPath: string,
  execution: { file?: Blob; executor?: ParseExecutor } = {},
) {
  await initStructureReader();
  const { config: parsed, absent } = loadConfigFile(configPath, readFileSync(configPath, "utf8"));
  const file = execution.file ?? (await openAsBlob(trajectory));
  const bytes = await openSource(file);
  const fileName = basename(trajectory);
  const options = { fileName, configTypes: parsed.types };
  const head = await readHead(bytes, fileName, { ...options, format: null }, fastatomsReaders);
  if (head.kind === "types" || head.kind === "format") throw new Error(`The reader needs a ${head.kind} choice`);
  const source = new TextFrameSource(fileName, file, bytes, handoffOf(head));
  const files = {
    read: (name: string) => readFileSync(resolve(dirname(configPath), name), "utf8"),
    names: () => [],
  };
  const labels = loadLabels(parsed, files);
  const vectors = loadVectors(parsed, files);
  const { structure } = head;
  const config = withDetectedLists(
    parsed,
    labeledStructure(structure, parsed, files),
    neighborSource(structure, resolvedPeriodic(parsed.cell, structure.pbc)),
    absent,
  );
  return {
    config,
    structure,
    labels,
    vectors,
    run: (native: NativeSink) =>
      new TrajectoryRead({
        source,
        context: { options, binary: null, choices: normalizationChoices(config) },
        makeDecoder: createDecoder,
        executor: execution.executor ?? inlineExecutor(),
        native,
        post: () => {},
      }).run(),
  };
}
