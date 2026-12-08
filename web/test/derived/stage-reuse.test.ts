import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { parseSceneConfig } from "@/build/config/config";
import { initStructureReader } from "@/read/structure/fastatoms";
import { commitSample } from "@/view/draw-data/committed-sample";
import { fragmentWorld } from "../support/edit-fragments";
import { BASE, PAINTED, SHOWN } from "../support/edit-replay";

beforeAll(initStructureReader);
beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 0));
});
afterEach(() => vi.unstubAllGlobals());

it("restyles a settled page range with its original coordinates and topology", async () => {
  const world = await fragmentWorld({ frameCount: 14, shownFrame: SHOWN });
  await world.settle();
  const { store, topologyRevision } = world.shown();
  const count = world.ranges.length;
  expect(world.edit(PAINTED)).toBeNull();
  await vi.waitFor(() => expect(world.shown().styleRevision).toBe(2));
  expect(world.shown()).toMatchObject({ topologyRevision });
  const painted = world.shown().store;
  expect(painted).not.toBe(store);
  expect(painted.frames).toBe(store.frames);
  expect(painted.metadata.lattice).toBe(store.metadata.lattice);
  expect(painted.sampled(SHOWN).points).toEqual(store.sampled(SHOWN).points);
  expect(world.ranges).toHaveLength(count);
  await world.compare(PAINTED);
});

it("applies the hull style cascade and coverage against the held page layout", async () => {
  const config = parseSceneConfig({
    bonds: [{ a: "Al", b: "O", min: 0, max: 2.4 }],
    polyhedra: [{ center: "Al", ligands: ["O"], min: 1.8, max: 2.4 }],
    cells: BASE.cell,
    motion: BASE.motion,
  });
  const world = await fragmentWorld({ config, frameCount: 14, shownFrame: SHOWN });
  await world.settle();
  const { layout, store } = world.shown();
  const count = world.ranges.length;
  const covered = structuredClone(config);
  covered.polyhedron_styles = [
    { ...config.polyhedra[0], min_distance: null, max_distance: null, hide_covered_bonds: true },
  ];
  expect(world.edit(covered)).toBeNull();
  expect(world.shown().layout).toBe(layout);
  await world.compare(covered);
  const coveredLayout = world.shown().layout;

  const hidden = structuredClone(covered);
  hidden.polyhedron_styles[0].visible = false;
  expect(world.edit(hidden)).toBeNull();
  expect(world.shown().layout).toBe(coveredLayout);
  await world.compare(hidden);
  expect(world.shown().store).toBe(store);
  expect(world.ranges).toHaveLength(count);
});

it.each(["polyhedron window", "bond cutoff", "hull visible", "bond color"] as const)(
  "measures first change and completion on a 120-frame edit fixture: %s",
  async (edit) => {
    const world = await fragmentWorld({ frameCount: 120, shownFrame: SHOWN });
    await world.settle();
    const doc = () => {
      const pose = world.sample(SHOWN);
      return commitSample(world.shown(), pose).document;
    };
    const current = doc();
    const next = structuredClone(edit === "bond color" ? PAINTED : BASE);
    if (edit === "polyhedron window") next.polyhedra[0].min_distance = 2.08;
    if (edit === "bond cutoff") next.bonds[0].max_distance = 1.3;
    if (edit === "hull visible") {
      next.polyhedron_styles = [{ ...next.polyhedra[0], min_distance: null, max_distance: null, visible: false }];
    }
    const signature = (value: typeof current) => JSON.stringify([value.bonds, value.polyhedra, value.materials]);
    const original = signature(current);
    const start = performance.now();
    const sent = world.edit(next);
    let change = performance.now();
    if (signature(doc()) === original) {
      await vi.waitFor(
        () => {
          expect(signature(doc())).not.toBe(original);
          change = performance.now();
        },
        { interval: 1 },
      );
    }
    if (sent !== null) {
      await vi.waitFor(
        () => {
          expect(
            world.replies.some(
              (reply) => reply.kind === "run-edited" && reply.tags.configRevision === sent.configRevision,
            ),
          ).toBe(true);
          world.sample(119);
          expect(world.shown().configRevision).toBe(sent.configRevision);
          expect(world.shown().exactSample?.(119)).toEqual({ k: 119, interpolate: false });
        },
        { interval: 1 },
      );
    }
    const done = performance.now();
    if (process.env.STAGE_EDIT_TIMINGS === "1")
      process.stdout.write(`${JSON.stringify({ edit, firstChangeMs: change - start, editDoneMs: done - start })}\n`);
    else await world.compare(next);
  },
);
