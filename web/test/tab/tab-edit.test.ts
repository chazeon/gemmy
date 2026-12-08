// The tab runtime's edit handler (web/src/app/tab/tab-runtime.ts, TabRuntime.edit and leave): an edit on the shown structure moves
// the slices of its config in the tab's graph, which compiles once; a tab left or closed with an edit pending drops it, and
// shows nothing; a run of edits compiles its last config. The model is a stand-in built the way the page builds one
// (session-stories.ts modelOf).

import { signal } from "@preact/signals-core";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { compiling, type StructureModel } from "@/app/tab/structure-model";
import { editShown, TabRuntime } from "@/app/tab/tab-runtime";
import { type StructureCompile } from "@/build/compiler/entry";
import { parseSceneConfig, type SceneConfig } from "@/build/config/config";
import { setDetectionTolerance } from "@/build/config/config-edit-detection";
import { setElementColor } from "@/build/config/config-edit-elements";
import { MapFileSource } from "@/build/config/files";
import { compileStructureFrame } from "@/build/engine/assemble-frame";
import { initStructureReader } from "@/read/structure/fastatoms";
import { neighborSource } from "@/read/structure/neighbors";
import { note } from "@/view/page/message";
import { noRead } from "../support/no-read";
import { storyRead } from "../support/story-read";
import { extxyzFractional } from "../support/trajectory-text";

// The page's scene is not drawn here: the stage's update is a no-op.
vi.mock("@/app/stage/stage", () => ({ updateScene: () => undefined }));
vi.mock("@/view/page/message", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/view/page/message")>();
  return { ...real, note: vi.fn(real.note) };
});

const CUBE = [
  [10.0, 0.0, 0.0],
  [0.0, 10.0, 0.0],
  [0.0, 0.0, 10.0],
];
const ALL = [true, true, true];

// Two frames of one Fe and one O, as the routing stories use them.
const FRAMES: [string, number[]][][] = [
  [
    ["Fe", [0.1, 0.5, 0.5]],
    ["O", [0.25, 0.5, 0.5]],
  ],
  [
    ["Fe", [0.1, 0.5, 0.5]],
    ["O", [0.27, 0.5, 0.5]],
  ],
];
const TEXT = FRAMES.map((atoms) => extxyzFractional(CUBE, ALL, atoms)).join("");

// The config as the file writes it: one bond rule of the given radius and length.
function rawConfig(radius: number, max = 2.0): Record<string, unknown> {
  return {
    cell: { periodic: ALL },
    bonds: [{ a: "Fe", b: "O", min: 0.0, max, radius, material: "bond" }],
    polyhedra: [{ center: "Fe", ligands: ["O"], min: 0.0, max: 2.0, material: "polyhedron", image_centers: false }],
    motion: { hysteresis: 0.05, debounce: 3 },
  };
}

const configOf = (radius: number, max?: number): SceneConfig => parseSceneConfig(rawConfig(radius, max));

// Counts the compiles the handler runs (the stand-in's compiler is the real one, so the scenes are real).
let compiles = 0;

// A structure's model at radius 0.1, compiled the way the page compiles frame 1 (its frame and neighbor source).
async function structureModel(): Promise<StructureModel> {
  const raw = rawConfig(0.1);
  const compiled = await storyRead("traj.xyz", TEXT, "config.json", JSON.stringify(raw));
  const inputs = { vectors: undefined, labels: {} };
  const compiler = {
    compileStructure: ({ structure, source, config, warnings }: StructureCompile) => {
      compiles += 1;
      return compileStructureFrame(structure, source, config, inputs, warnings);
    },
    runFiles: () => inputs,
  };
  const source = neighborSource(compiled.trajectory.structure, compiled.config.cell.periodic);
  return {
    fileName: "traj.xyz",
    structure: compiled.trajectory.structure,
    neighbors: source,
    files: new MapFileSource({}),
    config: signal<SceneConfig>(parseSceneConfig(raw)),
    types: undefined,
    compiler,
    trajectory: false,
    compiled: compileStructureFrame(compiled.trajectory.structure, source, compiled.config, inputs),
  } as unknown as StructureModel;
}

let runtime: TabRuntime | null = null;

// Shows the model on a new tab; returns the scenes its config compiles to.
function present(model: StructureModel): unknown[] {
  const setDoc: unknown[] = [];
  runtime = new TabRuntime({ kind: "home" }, noRead);
  runtime.presentModel(
    model,
    (doc) => setDoc.push(doc),
    () => undefined,
  );
  return setDoc;
}

// Waits (a few timer ticks) until `done` holds, then checks it held.
async function until(done: () => boolean): Promise<void> {
  for (let k = 0; k < 400 && !done(); k++) await new Promise((resolve) => setTimeout(resolve, 5));
  expect(done()).toBe(true);
}

// Lets the edit's timer run (and any compile it would start).
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 30));
}

beforeAll(async () => {
  await initStructureReader();
});

beforeEach(() => {
  compiles = 0;
  vi.mocked(note).mockClear();
});

afterEach(() => {
  runtime?.leave();
  runtime = null;
});

describe("the tab runtime's edit handler", () => {
  it("an edit on the shown tab compiles once, and an edit that needs no compile does not", async () => {
    const model = await structureModel();
    const setDoc = present(model);
    editShown({ config: configOf(0.2), changes: [] });
    await until(() => setDoc.length === 1);
    expect(compiles).toBe(1);
    editShown({ config: setDetectionTolerance(model.config.peek(), 0.3), changes: [] });
    await until(() => !compiling.value);
    expect(compiles).toBe(1);
    expect(setDoc.length).toBe(1);
  });

  it("an edit and a tab switch before its compile runs drop the compile and show no note", async () => {
    const model = await structureModel();
    present(model);
    const edited = configOf(0.2);
    editShown({ config: edited, changes: [] });
    expect(compiling.value).toBe(true);
    // Another tab is shown: this one is left with its compile pending.
    runtime!.leave();
    await settle();
    // The edit is the user's choice: it stays in the left tab's config, but is not compiled while the tab is away.
    expect(model.config.peek()).toBe(edited);
    expect(compiles).toBe(0);
    expect(compiling.value).toBe(false);
    expect(note).not.toHaveBeenCalled();
    // Shown again, the tab compiles its kept config (the scene is the one the edit made), with no note.
    const setDoc: unknown[] = [];
    runtime!.presentModel(
      model,
      (doc) => setDoc.push(doc),
      () => undefined,
    );
    await until(() => setDoc.length === 1);
    expect(compiles).toBe(1);
    expect(model.config.peek()).toBe(edited);
    expect(note).not.toHaveBeenCalled();
  });

  it("two edits back to back compile the last one once", async () => {
    const model = await structureModel();
    const setDoc = present(model);
    editShown({ config: configOf(0.2), changes: [] });
    const last = configOf(0.3);
    editShown({ config: last, changes: [] });
    await until(() => setDoc.length === 1);
    await settle();
    expect(compiles).toBe(1);
    expect(model.config.peek()).toBe(last);
  });

  it("an edit to a closed tab does nothing", async () => {
    const model = await structureModel();
    const setDoc = present(model);
    const before = model.config.peek();
    runtime!.close();
    editShown({ config: configOf(0.2), changes: [] });
    await settle();
    expect(compiles).toBe(0);
    expect(setDoc.length).toBe(0);
    expect(model.config.peek()).toBe(before);
    expect(note).not.toHaveBeenCalled();
  });
});

describe("the tab runtime's undo and redo", () => {
  const RED: [number, number, number, number] = [1, 0, 0, 1];

  it("undo of a color edit restores the config and redo sets it again", async () => {
    const model = await structureModel();
    const setDoc = present(model);
    const opened = model.config.peek();
    const colored = setElementColor(opened, "O", RED);
    editShown({ config: colored, changes: [] });
    await until(() => setDoc.length === 1);
    runtime!.undo();
    await until(() => setDoc.length === 2);
    expect(model.config.peek()).toBe(opened);
    runtime!.redo();
    await until(() => setDoc.length === 3);
    expect(model.config.peek()).toBe(colored);
  });

  it("undo of a window edit restores its previous bounds", async () => {
    const model = await structureModel();
    const setDoc = present(model);
    const opened = model.config.peek();
    editShown({ config: configOf(0.1, 2.5), changes: [] });
    await until(() => setDoc.length === 1);
    runtime!.undo();
    await until(() => setDoc.length === 2);
    expect(model.config.peek()).toBe(opened);
  });

  it("a drag is one step: the panel commits its end, so one undo returns to the config as opened and no further", async () => {
    const model = await structureModel();
    const setDoc = present(model);
    const opened = model.config.peek();
    editShown({ config: configOf(0.4), changes: [] });
    await until(() => setDoc.length === 1);
    runtime!.undo();
    await until(() => setDoc.length === 2);
    expect(model.config.peek()).toBe(opened);
    runtime!.undo();
    await settle();
    expect(model.config.peek()).toBe(opened);
  });

  it("an undo or redo with nothing to step to changes nothing", async () => {
    const model = await structureModel();
    present(model);
    const opened = model.config.peek();
    runtime!.undo();
    runtime!.redo();
    await settle();
    expect(model.config.peek()).toBe(opened);
    expect(compiles).toBe(0);
    expect(compiling.value).toBe(false);
  });

  it("undo after an answer that re-read the file stops at the config the new load opens with", async () => {
    const model = await structureModel();
    const setDoc = present(model);
    editShown({ config: configOf(0.2), changes: [] });
    await until(() => setDoc.length === 1);
    // The answer re-reads the file: the tab is left and shows a new model, opened with its own config.
    const reread = await structureModel();
    const rereadDocs: unknown[] = [];
    runtime!.leave();
    runtime!.presentModel(
      reread,
      (doc) => rereadDocs.push(doc),
      () => undefined,
    );
    const opened = reread.config.peek();
    runtime!.undo();
    await settle();
    expect(reread.config.peek()).toBe(opened);
    expect(compiles).toBe(1);
    expect(rereadDocs.length).toBe(0);
  });

  it("an edit undone before its compile runs, then redone, compiles once and its dropped job shows nothing", async () => {
    const model = await structureModel();
    const setDoc = present(model);
    const colored = setElementColor(model.config.peek(), "O", RED);
    editShown({ config: colored, changes: [] });
    runtime!.undo();
    runtime!.redo();
    await until(() => setDoc.length === 1);
    await settle();
    expect(compiles).toBe(1);
    expect(setDoc.length).toBe(1);
    expect(model.config.peek()).toBe(colored);
  });
});
