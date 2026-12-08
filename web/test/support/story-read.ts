import { resolvedPeriodic, withPbc } from "@/build/config/config";
import { loadSceneConfig } from "./compile-fixture";
import { readTrajectoryFrames } from "./trajectory-read";

// Test-only: a story's trajectory file read as the page reads it, and its config with the periodic axes frame 1 resolves to.
// The stories compile through the path (session-stories.ts modelOf); this gives them the read and the config.
export async function storyRead(
  trajectoryName: string,
  trajectoryText: string,
  configName: string,
  configText: string,
) {
  const loaded = loadSceneConfig(configName, configText);
  const read = await readTrajectoryFrames(
    trajectoryText,
    { fileName: trajectoryName, configTypes: loaded.types },
    undefined,
    (pbc) => resolvedPeriodic(loaded.cell, pbc),
  );
  return { trajectory: read, config: withPbc(loaded, read.structure) };
}
