// biome-ignore-all lint/complexity/useLiteralKeys: Inspect the full compile’s stage state without exporting test hooks.
import { expect, it } from "vitest";
import { setPolyhedronWindow } from "@/build/config/config-edit-polyhedra";
import { BlockCheckpoint, type CheckpointData, heldAt } from "@/build/engine/block-checkpoint";
import { type CompiledRange, openRange, rangeCandidates } from "@/build/engine/compile-range";
import { ImageIds } from "@/build/engine/interval-ids";
import { sampleRun } from "@/build/engine/sample";
import { compileProvisional } from "@/build/motion/compile-pool";
import { type PreviewSeed } from "@/build/motion/run-protocol";
import { bondCutoff } from "@/build/rules/bonds";
import { type Vec3 } from "@/core/model/ids";
import { type Scene } from "@/core/model/scene";
import { ExactStore } from "@/view/draw-data/exact-store";
import { DrawingStore } from "../support/drawing-store";
import { frameIn, type RunSpec, sourceOf } from "../support/run-oracle-fixtures";

const focus = 3985;
const width = 64;
const nominal = 1.99 + 0.3;

function lastFrames(spec: Omit<RunSpec, "frames">, before: Vec3[], after: Vec3[]) {
  const {
    frames: [head],
    ...source
  } = sourceOf({ ...spec, frames: [before] });
  const rows = source.structure.lattice;
  const periodic = source.structure.pbc;
  const frames = Array.from({ length: width * 2 + 4 }, (_, k) => {
    const index = focus - width * 2 + k;
    return frameIn(index, index < focus ? before : after, rows, periodic);
  });
  return { source, head, frames, frame: frames[width * 2] };
}

function documentOf(range: CompiledRange, frame: ReturnType<typeof frameIn>): Scene {
  const store = new ExactStore(range.header, new DrawingStore());
  store.adopt(range);
  return sampleRun(
    store.sampled(frame.index),
    { at: () => frame },
    {
      k: frame.index,
      alphaEff: 0,
      topologyRevision: 0,
      styleRevision: 0,
    },
  );
}

async function preview({ source, head, frame }: ReturnType<typeof lastFrames>, held?: PreviewSeed) {
  const options = { history: true, hysteresis: 0.05, debounce: 3 };
  return documentOf(
    await compileProvisional({ source, head, options, held }, { frames: [frame] }, source.search),
    frame,
  );
}

function exact({ source, head, frames, frame }: ReturnType<typeof lastFrames>, hysteresis: number) {
  const from = frame.index;
  const to = from + 1;
  const options = { history: true, hysteresis, debounce: hysteresis === 0 ? 0 : 3, drawing: false };
  const { stream, header } = openRange({ source, head, options }, frames[0], { from, to });
  stream.push(frames.slice(1));
  stream.finish();
  return documentOf({ ...stream.range(from, to), header, from, to, publisher: from }, frame);
}

function checkpointOf({ source, head, frames, frame }: ReturnType<typeof lastFrames>, captureHeld: boolean) {
  const { index: focus } = frame;
  const from = captureHeld ? focus - 2 : 0;
  const to = focus + 1;
  const options = {
    history: true,
    hysteresis: 0.05,
    debounce: 3,
    drawing: false,
    captureHeld: captureHeld ? (frame: number) => frame === from : undefined,
  };
  const setup = { source, head, options };
  const first = captureHeld ? frames[0] : head;
  const { stream } = openRange(setup, first, { from, to });
  if (!captureHeld) {
    // These rows have identical coordinates until the indexed lead-in. Reuse the candidate row to test the entire prefix.
    const [row] = rangeCandidates(setup)([head]);
    for (let index = 1; index < frames[0].index; index += 64) {
      stream.push(
        Array.from({ length: Math.min(64, frames[0].index - index) }, (_, k) => ({ ...row, index: index + k })),
      );
    }
  }
  stream.push(captureHeld ? frames.slice(1) : frames);
  let result!: { block?: CheckpointData; state: unknown };
  stream.finish(() => {
    const { model } = stream["core"];
    const mirror = model.mirror;
    const rules = source.config.polyhedra.length;
    const block = captureHeld ? stream.range(from, to).delta.held : undefined;
    if (captureHeld) {
      const state = heldAt(block!, { frame: focus, ruleCount: rules, images: model.images });
      result = {
        block,
        state: {
          images: state.placed.map(({ site, copy }) => [model.images.key(site), copy]).sort(),
          bonds: state.bonds.map(({ i, j, S, rule }) => ({ i, j, S, rule })),
          clusters: state.clusters.map(({ i, j, S, rule }) => ({ i, j, S, rule })),
          hulls: state.occurrences.map(({ center, rule, occurrence }) => [center, rule, occurrence!.faces]).sort(),
        },
      };
    } else {
      const edges = (edges: (typeof mirror.bonds)["edges"]) =>
        edges.filter((edge) => edge.on).map(({ i, j, S, rule }) => ({ i, j, S, rule }));
      result = {
        state: {
          images: mirror.placedByAtom
            .flatMap((sites) => [...sites].map((site) => [model.images.key(site), mirror.isCopy(site)]))
            .sort(),
          bonds: edges(mirror.bonds.edges),
          clusters: edges(mirror.clusters.edges),
          hulls: Array.from(mirror.far)
            .flatMap((_, center) =>
              source.config.polyhedra.flatMap((_, rule) => {
                const occurrence = mirror.occurrenceOf(center, rule);
                return occurrence ? [[center, rule, occurrence.faces]] : [];
              }),
            )
            .sort(),
        },
      };
    }
  });
  return result;
}

function hullRows(scene: Scene) {
  const points = new Map(scene.topologies.map(({ key, points }) => [key, [...points].sort()]));
  return scene.polyhedra
    .map(({ center, rule, topology }) => ({ center, rule, points: points.get(topology)! }))
    .sort((a, b) => a.center.localeCompare(b.center));
}

function atomsOf(scene: Scene) {
  return scene.atoms.map(({ point }) => point).sort();
}

it.each([false, true])("retains image and ligand holds when widening crosses the shared reach: %s", async (crosses) => {
  const cell: RunSpec["cell"] = [
    [10, 0, 0],
    [0, 70, 0],
    [0, 0, 12],
  ];
  function coordinates(after: boolean): Vec3[] {
    return Array.from({ length: 10 }, (_, center): Vec3[] => {
      const x = center === 0 ? (after ? 10.2 : 9.8) : 5;
      const y = 3.5 + 7 * center;
      const r = (center === 1 || center === 2) && after ? 2.36 : 2;
      // The long ligand has a nearby oxygen, so the far mask stays empty even as it leaves the nominal rule band.
      const dy = crosses && r > 2 ? 1.6 : 0;
      return [
        [x, y, 6],
        [x, y + 2, 6],
        [x, y - 2, 6],
        [x, y, 8],
        [x, y + dy, 6 - Math.sqrt(r * r - dy * dy)],
      ];
    }).flat();
  }
  const motion = lastFrames(
    {
      cell,
      // Only the a-axis crosses a seam. The other axes separate hulls without adding periodic search images.
      periodic: [true, false, false],
      far: crosses,
      elements: Array.from({ length: 10 }, (_, i) => [i === 1 ? "Ti" : "Fe", "O", "O", "O", "O"]).flat(),
      config: {
        cell: { whole_molecules: false },
        motion: { keep_centered: false, window: width },
        polyhedra: ["Fe", "Ti"].map((center) => ({
          center,
          ligands: ["O"],
          min: 1.5,
          max: center === "Fe" ? 1.99 : crosses ? 2.26 : nominal,
          min_coordination: 4,
          image_centers: true,
        })),
      },
    },
    coordinates(false),
    coordinates(true),
  );
  const narrow = exact(motion, 0.05);
  const widened = setPolyhedronWindow(motion.source.config, 0, { min: 1.5, max: nominal });
  expect(bondCutoff(widened.config) > bondCutoff(motion.source.config)).toBe(crosses);
  const edited = { ...motion, source: { ...motion.source, config: widened.config } };
  const provisional = await preview(edited);
  const current = exact(edited, 0);
  const held = exact(edited, 0.05);
  expect(narrow.polyhedra.map(({ rule }) => rule)).toEqual([1]);
  expect(provisional.atoms).toHaveLength(50);
  expect(provisional.polyhedra).toHaveLength(8);
  expect(held.atoms).toHaveLength(55);
  expect(held.polyhedra).toHaveLength(11);
  expect(atomsOf(provisional)).toEqual(atomsOf(current));
  expect(hullRows(provisional)).toEqual(hullRows(current));
  expect(atomsOf(held).filter((point) => !atomsOf(provisional).includes(point))).toEqual([
    "0@0,0,0",
    "1@0,0,0",
    "2@0,0,0",
    "3@0,0,0",
    "4@0,0,0",
  ]);
  expect(
    hullRows(held)
      .filter(({ center, rule }) => !hullRows(provisional).some((row) => row.center === center && row.rule === rule))
      .map(({ rule }) => rule),
  ).toEqual([0, 0, 1]);
  const saved = checkpointOf(motion, true);
  expect(saved.state).toEqual(checkpointOf(motion, false).state);
  const seeded = await preview(edited, {
    checkpoint: { block: saved.block!, translation: [0, 0, 0] },
    previous: motion.source,
  });
  expect(atomsOf(seeded)).toEqual(atomsOf(held));
  expect(hullRows(seeded)).toEqual(hullRows(held).filter(({ center }) => center !== "10@0,0,0"));
  expect(seeded.polyhedra.map(({ key }) => key).sort()).toEqual(
    held.polyhedra
      .filter(({ center }) => center !== "10@0,0,0")
      .map(({ key }) => key)
      .sort(),
  );
  expect(hullRows(seeded).filter(({ rule }) => rule === 1)).toHaveLength(1);
});

it("places newly reachable atoms when the old cutoff marked them as far", async () => {
  const positions: Vec3[] = [
    [4, 5, 5],
    [6.35, 5, 5],
  ];
  const motion = lastFrames(
    {
      elements: ["H", "O"],
      far: true,
      config: {
        motion: { keep_centered: false, window: width },
        polyhedra: [{ center: "Fe", ligands: ["O"], min: 1.5, max: 2.15, min_coordination: 4 }],
      },
    },
    positions,
    positions,
  );
  const widened = setPolyhedronWindow(motion.source.config, 0, { min: 1.5, max: 2.45 });
  const seeded = await preview(
    { ...motion, source: { ...motion.source, config: widened.config } },
    { checkpoint: { block: checkpointOf(motion, true).block!, translation: [0, 0, 0] }, previous: motion.source },
  );
  expect(atomsOf(exact(motion, 0.05))).toEqual([]);
  expect(atomsOf(seeded)).toEqual(["0@0,0,0", "1@0,0,0"]);
});

it("preserves wide image shifts through an anchor and subsequent transitions", () => {
  const images = new ImageIds();
  const checkpoint = new BlockCheckpoint({ images, farClear: () => true });
  const shift: Vec3 = [2 ** 32, -(2 ** 31), 0];
  const site = images.intern(0, shift);
  checkpoint.add(60, { far: [], placed: [{ site, copy: false }], bonds: [], clusters: [], occurrences: [] }, true);
  checkpoint.add(62, { far: [], placed: [{ site, copy: true }], bonds: [], clusters: [], occurrences: [] }, false);
  const packet = checkpoint.take(60)!;
  expect(packet).toBeInstanceOf(Float64Array);
  const restored = new ImageIds();
  const anchor = heldAt(packet, { frame: 60, ruleCount: 0, images: restored });
  const latest = heldAt(packet, { frame: 62, ruleCount: 0, images: restored });
  expect(anchor.placed).toEqual([{ site: 0, copy: false }]);
  expect(latest.placed).toEqual([{ site: 0, copy: true }]);
  expect(restored.at(0).n).toEqual(shift);
});

it("reuses compact image identities across blocks and preserves all three placement states", () => {
  const images = new ImageIds();
  const checkpoint = new BlockCheckpoint({ images, farClear: () => true });
  const n: Vec3 = [-8, 7, -1];
  const site = images.intern(131071, n);
  const record = (frame: number, copy: boolean | null) =>
    checkpoint.add(frame, { far: [], placed: [{ site, copy }], bonds: [], clusters: [], occurrences: [] }, frame < 2);
  record(0, false);
  record(1, true);
  record(2, null);
  const first = checkpoint.take(0)!;
  const second = checkpoint.take(1)!;
  const restored = new ImageIds();
  const at = (data: CheckpointData, frame: number) => heldAt(data, { frame, ruleCount: 0, images: restored }).placed;
  expect(first).toBeInstanceOf(Int32Array);
  expect(at(first, 0)).toEqual([{ site: 0, copy: false }]);
  expect(at(second, 1)).toEqual([{ site: 0, copy: true }]);
  expect(at(second, 2)).toEqual([]);
  expect(restored.at(0)).toEqual({ atom: 131071, n });
});

it.each([true, false])(
  "keeps file-head molecule membership across the periodic seam with bond visibility %s",
  async (visible) => {
    const motion = lastFrames(
      {
        elements: ["Fe", "O", "O", "O", "O"],
        config: {
          cell: { whole_molecules: true },
          motion: { keep_centered: false, window: width },
          bonds: [{ a: "Fe", b: "O", min: 0, max: 2 }],
          polyhedra: [{ center: "Fe", ligands: ["O"], min: 0, max: 2.3, min_coordination: 4 }],
        },
      },
      [
        [9.8, 5, 5],
        [5, 5, 5],
        [9.8, 6, 5],
        [9.8, 5, 6],
        [9.8, 4, 5],
      ],
      [
        [9.8, 5, 5],
        [0.8, 5, 5],
        [9.8, 6, 5],
        [9.8, 5, 6],
        [9.8, 4, 5],
      ],
    );
    const current = exact(motion, 0);
    const held = exact(motion, 0.05);
    const { config } = motion.source;
    const provisional = await preview({
      ...motion,
      source: { ...motion.source, config: { ...config, bonds: config.bonds.map((rule) => ({ ...rule, visible })) } },
    });
    expect(atomsOf(held)).toEqual(atomsOf(current));
    expect(atomsOf(provisional)).toEqual(atomsOf(current));
    expect(hullRows(provisional)).toEqual(hullRows(current));
    expect(provisional.bonds).toHaveLength(visible ? current.bonds.length : 0);

    const block = checkpointOf(motion, true).block!;
    const { skin } = motion.source.search;
    let searches = 0;
    const search = {
      ...motion.source.search,
      skin(...args: Parameters<NonNullable<typeof skin>>) {
        searches++;
        return skin!(...args);
      },
    };
    const seeded = await preview(
      { ...motion, source: { ...motion.source, search } },
      { checkpoint: { block, translation: [0, 0, 0] }, previous: motion.source },
    );
    expect(searches).toBe(1);
    expect(atomsOf(seeded)).toEqual(atomsOf(held));
    expect(hullRows(seeded)).toEqual(hullRows(held));
  },
);

it("retains the selected shell, its completing bond and an independent ring without history", async () => {
  const positions: Vec3[] = [
    [5.4, 3, 3],
    [6.9, 4, 4],
    [6.9, 4, 2],
    [6.9, 2, 4],
    [6.9, 2, 2],
    [7.7, 4, 4],
    [2, 3, 3],
    [3.4, 3, 3],
    [3.4, 4.4, 3],
    [2, 4.4, 3],
  ];
  const motion = lastFrames(
    {
      elements: ["Fe", "O", "O", "O", "O", "H", "C", "C", "C", "C"],
      config: {
        cell: { whole_molecules: false, box: { a: [0, 0.6] } },
        motion: { keep_centered: false, window: width },
        elements: { Fe: { visible: false } },
        select: { labels: ["C"], shell_of: "0" },
        bonds: [{ a: "O", b: "H", min: 0, max: 1.1, complete: "polyhedra" }],
        polyhedra: [{ center: "Fe", ligands: ["O"], min: 1.9, max: 2.3, min_coordination: 4 }],
        clusters: [{ kind: "ring", atoms: ["C"], min: 1.3, max: 1.6, min_size: 4, max_size: 4 }],
      },
    },
    positions,
    positions,
  );
  const provisional = await preview(motion);
  const current = exact(motion, 0);
  expect(atomsOf(provisional)).toEqual(atomsOf(current));
  expect(atomsOf(provisional)).toContain("5@0,0,0");
  expect(atomsOf(provisional)).not.toContain("0@0,0,0");
  expect(hullRows(provisional)).toEqual(hullRows(current));
  expect(provisional.polyhedra).toHaveLength(1);
  expect(provisional.bonds.map(({ points }) => points)).toEqual(current.bonds.map(({ points }) => points));
  expect(provisional.bonds).toHaveLength(1);
  expect(provisional.clusters.map(({ members }) => members)).toEqual(current.clusters.map(({ members }) => members));
  expect(provisional.clusters).toHaveLength(1);
  const rebuilt = checkpointOf(motion, true);
  expect(rebuilt.state).toEqual(checkpointOf(motion, false).state);
  expect(rebuilt.state).toMatchObject({
    bonds: [expect.any(Object)],
    clusters: expect.arrayContaining([expect.any(Object)]),
  });
});

it("recomputes a dotted anchor when a cutoff changes which residue members place the bond", async () => {
  const source = sourceOf({
    config: {
      cells: { whole_molecules: true, box: { a: [0.4, 0.8] } },
      motion: { window: 8, keep_centered: false },
      bonds: [{ a: "H", b: "H", min_distance: 0, max_distance: 1.5, style: "dotted", complete: "none" }],
      polyhedra: [{ center: "O", ligands: ["O"], min_distance: 0, max_distance: 1.5 }],
    },
    elements: ["H", "H", "O"],
    far: true,
    frames: [
      [
        [3, 5, 5],
        [5, 5, 5],
        [7, 5, 5],
      ],
      [
        [3, 5, 5],
        [4, 5, 5],
        [6, 5, 5],
      ],
      [
        [4.2, 5, 5],
        [5.4, 5, 5],
        [7.4, 5, 5],
      ],
      [
        [4.2, 5, 5],
        [5.2, 5, 5],
        [7.2, 5, 5],
      ],
    ],
  });
  source.structure.atoms.forEach((atom) => {
    atom.residue = 0;
  });
  const config = {
    ...source.config,
    polyhedra: source.config.polyhedra.map((rule) => ({ ...rule, max_distance: 3 })),
  };
  const edited = { ...source, config };
  const options = { history: true, hysteresis: 0, debounce: 0, drawing: false };
  const [head, ...rest] = source.frames;
  const frame = rest.at(-1)!;
  const key = "0@0,0,0|1@0,0,0|0";
  const compiled = (input: typeof source) => {
    const { stream, header } = openRange({ source: input, head, options }, head, { from: 0, to: 4 });
    stream.push(rest);
    stream.finish();
    return { ...stream.range(0, 4), header, from: 0, to: 4, publisher: 0 };
  };
  const anchor = (range: CompiledRange, k: number) => {
    const store = new ExactStore(range.header, new DrawingStore());
    store.adopt(range);
    return store.segment("bonds", key, k)?.run.firstLength;
  };
  const old = compiled(source);
  const next = compiled(edited);
  expect(anchor(old, 1)).toBeUndefined();
  expect(anchor(next, 1)).toBeCloseTo(1);
  expect(anchor(old, frame.index)).toBeCloseTo(1.2);
  const held = {
    previous: source,
    bondLengths: [{ key, rule: 0, length: anchor(old, frame.index)! }],
  };
  const provisional = await compileProvisional(
    { source: edited, head, options, held },
    { frames: [frame] },
    source.search,
  );
  expect(anchor(provisional, frame.index)).toBeCloseTo(anchor(next, frame.index)!);
});
