// The Export menu's actions: the PNG and SVG pictures, the render settings (saved as TOML or JSON, or copied with the
// render command), and a structure's config (saved as TOML or JSON, the file `gemmy compile` reads). The menu
// (src/app/react/export-menu.tsx) runs one by its name; each action says what happened on the message line (view/page/message.ts).
// Two signals hold what the menu shows: the text the clipboard refused (a dialog to copy it by hand), and the serve
// page's Render item (set by app/shell/live.ts).
import { signal } from "@preact/signals-core";
import { committedDocument } from "@/app/stage/committed";
import { applyStageQuality } from "@/app/stage/stage";
import { activeModel, type StructureModel } from "@/app/tab/structure-model";
import { type SceneConfig } from "@/build/config/config";
import { ConfigError } from "@/build/config/config-errors";
import { configToJson, configToToml } from "@/build/config/config-export";
import { configNameFor } from "@/build/config/files";
import { stage } from "@/view/camera/rig";
import { pageCamera } from "@/view/camera/view";
import { exportView, renderCommand, settingsJson, settingsToml } from "@/view/export/settings";
import { note } from "@/view/page/message";
import { outlineScale } from "@/view/page/outline-scale";
import { colorVar, renderer, scene } from "@/view/render/draw";
import { drawTriad } from "@/view/render/triad";
import { renderTriad } from "@/view/render/triad3d";
import { sceneText } from "@/view/scene/scene-text";
import {
  camera,
  loaded,
  outlines,
  requestRender,
  showAtoms,
  showAxes,
  showBonds,
  showDisplayBox,
  showShapes,
  showUnitCell,
} from "@/view/state";
import { buildTracedSvg } from "@/view/trace/traced";

const PNG_SCALE = 2; // the PNG is twice the window in each direction, whatever the screen's own pixel ratio
const KB = 1024;
const DOWNLOAD_REVOKE_MS = 10000; // a blob URL is kept this long, so the browser has started the download
const DEFAULT_SCENE_FILE = "scene.json";

// The view as the render settings describe it (camera, zoom, target, box and lens).
export const currentView = () =>
  exportView({
    ...pageCamera(),
    center: loaded.value.center,
    box: showUnitCell.value,
    displayBox: showDisplayBox.value,
  });

// The text the clipboard refused: the menu shows it in a dialog, selected, for the user to copy.
export const copyFallback = signal<{ text: string; what: string } | null>(null);
// The serve page's Render item: its action, when the server has Blender set up (app/shell/live.ts), else null.
export const renderView = signal<(() => void) | null>(null);

// ---- saving and copying ----
function download(name: string, blob: Blob) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), DOWNLOAD_REVOKE_MS);
}
function saveFile(name: string, type: string, text: string) {
  download(name, new Blob([text], { type }));
  note({ title: `Saved ${name}.` });
}

// Copy inside the click (browsers only allow it there); when the clipboard refuses, the dialog shows the text instead.
function copyText(text: string, what: string) {
  const refused = () => {
    copyFallback.value = { text, what };
    note({
      title: "Could not use the clipboard",
      detail: `${what} is shown, press Ctrl/Cmd+C to copy it.`,
      kind: "warning",
    });
  };
  try {
    navigator.clipboard.writeText(text).then(() => note({ title: `Copied ${what}.` }), refused);
  } catch {
    refused();
  }
}

// ---- the image and vector exports ----
// The PNG is drawn by the renderer at PNG_SCALE, with the 3D triad in its corner, then the letters on top; the page
// background fills it unless transparent.
export function makePng(transparent: boolean): Promise<Blob | null> {
  applyStageQuality();
  const w = stage.clientWidth,
    h = stage.clientHeight,
    ratio = renderer.getPixelRatio();
  renderer.setPixelRatio(PNG_SCALE);
  renderer.setSize(w, h);
  renderer.render(scene, camera.value);
  renderTriad(transparent);
  const out = document.createElement("canvas");
  out.width = w * PNG_SCALE;
  out.height = h * PNG_SCALE;
  const ctx = out.getContext("2d") as CanvasRenderingContext2D;
  if (!transparent) {
    ctx.fillStyle = getComputedStyle(document.body).backgroundColor;
    ctx.fillRect(0, 0, out.width, out.height);
  }
  ctx.drawImage(renderer.domElement, 0, 0); // same task as the render, so the buffer is still valid
  ctx.drawImage(triadAt(PNG_SCALE, transparent), 0, 0);
  renderer.setPixelRatio(ratio);
  renderer.setSize(w, h);
  requestRender();
  return new Promise((done) => out.toBlob(done, "image/png"));
}
async function exportPng(transparent: boolean) {
  const blob = await makePng(transparent);
  if (blob) {
    download("view.png", blob);
    note({ title: `Saved view.png (${PNG_SCALE * stage.clientWidth} × ${PNG_SCALE * stage.clientHeight}).` });
  } else {
    note({ title: "The browser could not make the PNG.", kind: "error" });
  }
}
function triadAt(scale: number, transparent: boolean): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  drawTriad(canvas, canvas.getContext("2d") as CanvasRenderingContext2D, scale, transparent);
  return canvas;
}

// The SVG export (view/trace/traced.ts): the same view, drawn from the GPU's object ids. Its one page color is the cell box's.
export function makeSvg(): ReturnType<typeof buildTracedSvg> {
  // The frame the canvas shows when the export is invoked: its document and reserved pieces, sampled once.
  const sampled = committedDocument();
  if (sampled === null) throw new Error("Load a scene first: there is no scene on show to export.");
  const boxColor = colorVar("--box");
  try {
    return buildTracedSvg({
      sampled,
      center: loaded.value.center,
      extent: loaded.value.extent,
      ...pageCamera(),
      show: {
        atoms: showAtoms.value,
        bonds: showBonds.value,
        shapes: showShapes.value,
        box: showUnitCell.value,
        displayBox: showDisplayBox.value,
        axes: showAxes.value,
      },
      outlines: outlines.value,
      outlineScale: outlineScale.value,
      lattice: loaded.value.lattice.map((v) => v.toArray()),
      boxColor,
    });
  } finally {
    requestRender(); // the passes drew into the GPU's buffers: the live view is redrawn either way
  }
}
function exportSvg() {
  if (committedDocument() === null) {
    note({ title: "Load a scene first", detail: "There is no scene on show to export.", kind: "warning" });
    return;
  }
  let result: ReturnType<typeof buildTracedSvg>;
  try {
    result = makeSvg();
  } catch (error) {
    note({
      title: "The SVG export failed",
      detail: error instanceof Error ? error.message : String(error),
      kind: "error",
    });
    return;
  }
  download("view.svg", new Blob([result.text], { type: "image/svg+xml" }));
  if (result.paths === 0) {
    note({
      title: "Saved view.svg",
      detail: "Nothing in this view is visible, so the file has no shapes.",
      kind: "warning",
    });
    return;
  }
  note({
    title: "Saved view.svg",
    detail: `${Math.round(result.text.length / KB)} kB, ${result.paths} paths, ${Math.round(result.ms)} ms`,
  });
}

// The scene on show as a scene file: a loaded scene's own text, else the document of the frame the canvas shows now.
function saveScene() {
  const sampled = committedDocument();
  if (sampled === null) {
    note({ title: "Load a scene first", detail: "There is no scene on show to export.", kind: "warning" });
    return;
  }
  saveFile(sceneFileName(), "application/json", sceneText(sampled.document));
}

function sceneFileName(): string {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="gemmy-scene-file"]');
  return meta?.content || DEFAULT_SCENE_FILE;
}

// The config the file holds: the model's config, named for its structure, with the page's type map in its `types` (the map
// the page read the file with, which `gemmy compile` reads strictly, so every type the file uses must be named). The
// page's map wins over a `types` the config had.
function exportedConfig(model: StructureModel): SceneConfig {
  const config = model.config.peek();
  return { ...config, structure: model.fileName, types: { ...config.types, ...model.types } };
}

// A model's config as the file the export saves: the name `gemmy compile` matches it to the structure by, and the text.
// JSON cannot hold inf or nan: configToJson refuses them (a ConfigError), and TOML, which keeps them, is the export for that.
export function configFileOf(model: StructureModel, format: "toml" | "json"): { name: string; text: string } {
  const config = exportedConfig(model);
  const name = configNameFor(model.fileName, format);
  return { name, text: format === "toml" ? configToToml(config) : configToJson(config) };
}

// The shown structure's config, saved under the name `gemmy compile` matches it to the structure by. Its `structure` is
// the file's name.
function saveConfig(format: "toml" | "json") {
  const model = activeModel.peek();
  if (model === null) {
    note({ title: "Open a structure first", detail: "Its config is what the style panel edits.", kind: "warning" });
    return;
  }
  try {
    const { name, text } = configFileOf(model, format);
    saveFile(name, format === "toml" ? "application/toml" : "application/json", text);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    note({ title: "Could not save the config", detail: error.message, kind: "error" });
  }
}

// ---- the menu's actions ----
export type ExportAction =
  | "png"
  | "svg"
  | "scene"
  | "save-toml"
  | "save-json"
  | "copy-toml"
  | "copy-json"
  | "copy-command"
  | "save-config-toml"
  | "save-config-json"
  | "render-view";

// Runs one action of the menu. The PNG takes whether its background is transparent.
export function runExport(action: ExportAction, options: { transparent?: boolean } = {}): void {
  switch (action) {
    case "png":
      void exportPng(options.transparent ?? true);
      return;
    case "svg":
      exportSvg();
      return;
    case "scene":
      saveScene();
      return;
    case "save-toml":
      saveFile("render-settings.toml", "application/toml", settingsToml(currentView()));
      return;
    case "save-json":
      saveFile("render-settings.json", "application/json", settingsJson(currentView()));
      return;
    case "copy-toml":
      copyText(settingsToml(currentView()), "the TOML settings");
      return;
    case "copy-json":
      copyText(settingsJson(currentView()), "the JSON settings");
      return;
    case "copy-command":
      copyText(renderCommand(currentView(), sceneFileName()), "the command");
      return;
    case "save-config-toml":
      saveConfig("toml");
      return;
    case "save-config-json":
      saveConfig("json");
      return;
    case "render-view":
      renderView.peek()?.();
      return;
  }
}
