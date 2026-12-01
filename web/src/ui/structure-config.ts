// A structure tab's config, as the style panel edits it (react/style-panel). The shown model's config is a signal: a change
// to it compiles the scene again, and the stage shows the new scene with the camera where it was. What the panel offers
// (the names a rule can use, the distances of each element pair) is read once per model and kept with it.
import { effect, signal } from "@preact/signals-core";
import { cellKey, resolvedPeriodic, withPbc } from "../compile/config";
import { errorText } from "../errors";
import type { Scene } from "../types";
import { updateScene } from "./stage";
import { sceneRecompiled } from "./trajectory-bake";
import { activeModel, moleculesOf, type StructureModel } from "./structure-model";
import { countedNotes, note } from "./message";

// True while a changed config is waiting for its compile or the compile runs: the panel and the stage show it as busy. A
// large cell can make the compile take a while, so this is the signal that says the page has not frozen.
export const compiling = signal(false);

// The watch of the shown model. Ending it (another tab is shown) stops its recompiles.
let stopWatching: () => void = () => undefined;

// Shows a structure tab's model: its config is the panel's, and a change to it recompiles the scene. `setDoc` is given
// every scene the config compiles to, so the tab shows its current scene when it is shown again.
export function showModel(model: StructureModel, setDoc: (doc: Scene) => void): void {
  stopWatching();
  stopWatching = watchConfig(model, setDoc);
  activeModel.value = model;
}

// Shows a tab with no structure (a scene, or the start screen): the panel is shut and has no model.
export function hideModel(): void {
  stopWatching();
  stopWatching = () => undefined;
  activeModel.value = null;
}

// Watches one model's config. A change is compiled in a task of its own, so a run of changes (a slider's keys, say) that
// lands before that task compiles the latest config once. A compile is synchronous, so no change arrives during one.
function watchConfig(model: StructureModel, setDoc: (doc: Scene) => void): () => void {
  // The config the scene and the neighbor source were last built from.
  let compiled = model.config.peek();
  let builtCell = cellKey(compiled, model.structure.pbc);
  let scheduled: ReturnType<typeof setTimeout> | undefined;

  // Compiles the config on the model. Returns the scene, or null when the config is the compiled one or the compile
  // failed. A failed compile changes nothing: the config goes back to the one that compiled, and the neighbor source,
  // the cell it was built for and the scene stay as they were. The new source is only published with the config and
  // the scene it was compiled for.
  const compileLatest = (): Scene | null => {
    const config = model.config.peek();
    if (config === compiled) return null;
    try {
      const neighbors =
        cellKey(config, model.structure.pbc) === builtCell
          ? model.neighbors
          : model.compiler.neighborSource(model.structure, resolvedPeriodic(config.cell, model.structure.pbc));
      const warnings: string[] = [];
      const doc = model.compiler.compileScene(model.structure, neighbors, config, model.files, warnings, model.kept);
      model.neighbors = neighbors;
      builtCell = cellKey(config, model.structure.pbc);
      compiled = config;
      setDoc(doc);
      if (warnings.length > 0) note(countedNotes("Compiled", warnings));
      return doc;
    } catch (error) {
      model.config.value = compiled;
      note({ title: "The change was not applied", detail: errorText(error), kind: "error" });
      return null;
    }
  };

  const stopEffect = effect(() => {
    if (model.config.value === compiled) return;
    compiling.value = true;
    scheduled ??= setTimeout(() => {
      scheduled = undefined;
      try {
        const doc = compileLatest();
        if (doc !== null) {
          updateScene(doc);
          sceneRecompiled(doc, withPbc(compiled, model.structure.pbc), moleculesOf(model)); // a trajectory on show follows the new scene (ui/trajectory-bake.ts)
        }
      } finally {
        compiling.value = false;
      }
    }, 0);
  });

  return () => {
    stopEffect();
    if (scheduled === undefined) return;
    // The tab is left with a change not yet compiled: the tab keeps the scene of its config, but the stage is not touched.
    clearTimeout(scheduled);
    scheduled = undefined;
    try {
      compileLatest();
    } finally {
      compiling.value = false;
    }
  };
}
