// The streaming compile (phase-4 contract R26, R27.1, R27.4, R28.1, R30.2): for any split of a fixture's frames into pushes, the
// header and the deltas applied in order equal compileRun with history off on the frames so far, the whole result (header arrays,
// material union, warning order, record order). Each frame is searched once, a frame whose reference is all far carries t(k-1),
// and the header comes with the first delta.
import { describe, expect, it } from "vitest";
import { parseSceneConfig } from "@/build/config/config";
import { type RunScene, runOf } from "@/build/engine/run-types";
import { applyDelta } from "../support/apply-delta";
import { compileRun, type RunSource } from "../support/oracle/compile-run";
import { openRunStream } from "../support/oracle/run-stream";
import { closeOpen } from "../support/run-clip";
import { countingSearch, driftConfig, driftSource, farRuleSearch, farSource } from "../support/run-drift";
import { runSourceOf } from "../support/run-frames";

const PLAIN = { hysteresis: 0, debounce: 0, history: false };

// The run after the opening and each push of the splits (sizes of the pushes after frame 1), checking every prefix on the way.
function check(source: RunSource, splits: number[]): RunScene {
  const [first, ...rest] = source.frames;
  const { stream, header, delta } = openRunStream(source, first);
  let run = applyDelta(runOf(header), delta);
  let count = 1;
  const expectPrefix = () =>
    expect(closeOpen(run)).toEqual(compileRun({ ...source, frames: source.frames.slice(0, count) }, PLAIN));
  expectPrefix();
  let at = 0;
  for (const size of splits) {
    run = applyDelta(run, stream.push(rest.slice(at, at + size)));
    at += size;
    count += size;
    expectPrefix();
  }
  expect(count).toBe(source.frames.length);
  return run;
}

const SPLITS = [[7], [1, 1, 1, 1, 1, 1, 1], [2, 3, 2], [1, 6], [4, 3]];

describe("the streaming compile", () => {
  for (const splits of SPLITS) {
    it(`equals the history-off run on every prefix of the drifting case, pushed as ${splits.join("+")}`, () => {
      const run = check(driftSource([0, 1, 2, 3, 4, 5, 6, 7]), splits);
      expect(run.frameCount).toBe(8);
    });

    it(`with whole molecules and no centering, pushed as ${splits.join("+")}`, () => {
      const config = driftConfig({ cells: { whole_molecules: true }, motion: { keep_centered: false } });
      check(driftSource([0, 1, 2, 3, 4, 5, 6, 7], config), splits);
    });
  }

  const FAR_SPLITS = [[4], [1, 1, 1, 1], [1, 3], [2, 2], [1, 2, 1]];
  for (const splits of FAR_SPLITS) {
    it(`carries t(k-1) over a frame whose reference is all far, and a new or returning key after it (${splits.join("+")})`, () => {
      const source = farSource(5);
      const run = check(source, splits);
      // The reference is far on frame 3 (index 2): its translation is the frame before's.
      expect([...run.translation.slice(6, 9)]).toEqual([...run.translation.slice(3, 6)]);
      expect(run.translation[9]).not.toBe(run.translation[6]);
      // The H-O bond is new on frame 4 (index 3), and the H-H bond returns after its gap.
      expect(run.bonds.some((bond) => bond.segments[0].run.start === 3)).toBe(true);
      expect(run.bonds.some((bond) => bond.segments.length === 2)).toBe(true);
    });
  }

  for (const splits of FAR_SPLITS) {
    it(`raises a far-atom warning on the first frame an atom is far, none for an atom far on frame 1, in the stream and in the settled run alike (${splits.join("+")})`, () => {
      const source = farSource(5);
      const run = check(source, splits);
      // The O is far on frame 1 and stays out for good; the pair comes apart on frame 3 (index 2), so each H is noted there.
      expect(run.warnings).toEqual([
        "Atom 0 is far outside the cell from frame 3.",
        "Atom 1 is far outside the cell from frame 3.",
      ]);
      const settled = compileRun(source, { hysteresis: 0.2, debounce: 2, history: true });
      expect(settled.warnings).toEqual(run.warnings);
    });
  }

  it("searches each frame once, the opening frame included", () => {
    const search = countingSearch(farRuleSearch());
    const source = farSource(5, search);
    const [first, ...rest] = source.frames;
    const { stream } = openRunStream(source, first);
    expect(search.searches()).toBe(1);
    stream.push(rest.slice(0, 2));
    expect(search.searches()).toBe(3);
    stream.push(rest.slice(2));
    expect(search.searches()).toBe(5);
  });

  it("returns the header with the opening frame's delta, and later deltas carry only what is new", () => {
    const source = driftSource([0, 1, 2, 3]);
    const [first, ...rest] = source.frames;
    const { stream, header, delta } = openRunStream(source, first);
    expect(header.window).toEqual(compileRun(driftSource([0]), PLAIN).window);
    expect(delta.frameCount).toBe(1);
    expect(delta.lattice).toHaveLength(9);
    const later = stream.push(rest);
    expect(later.frameCount).toBe(4);
    expect(later.lattice).toHaveLength(27);
    expect(later.translation).toHaveLength(9);
    // A material the opening delta defined is not defined again.
    for (const id of Object.keys(delta.materials)) expect(later.materials).not.toHaveProperty(id);
    // A record the opening delta created is not new again, and one that is new was not in the run before.
    const opened = new Set(delta.atoms.map((record) => (record.record as { key: string }).key));
    for (const record of later.atoms) {
      expect(record.isNew).toBe(!opened.has((record.record as { key: string }).key));
    }
  });

  it("raises each warning once, in the order it was first raised", () => {
    // Three atoms on one line make a molecule cluster with a warning on every frame.
    const config = parseSceneConfig({
      cells: { whole_molecules: false },
      motion: { keep_centered: false },
      clusters: [
        { kind: "molecule", atoms: ["C"], match: "elements", min: 0.5, max: 1.6, min_size: 3, max_size: null },
      ],
    });
    const frame = (x: number): [number, number, number][] => [
      [0.2, 0.2, 0.2],
      [0.2 + x, 0.2, 0.2],
      [0.2 + 2 * x, 0.2, 0.2],
    ];
    const source = runSourceOf(config, ["C", "C", "C"], [0.1, 0.11, 0.12, 0.13].map(frame));
    const run = check(source, [1, 2]);
    expect(run.warnings.length).toBeGreaterThan(0);
    expect(new Set(run.warnings).size).toBe(run.warnings.length);
  });
});

describe("a restyle of the stream", () => {
  const drift = [0, 1, 2, 3, 4, 5, 6, 7];
  const painted = driftConfig({ elements: { Fe: { color: [0.9, 0.1, 0.1] } } });

  it("searches nothing, and the pushes after it fold to the history-off run under the new config on every prefix", () => {
    const search = countingSearch();
    const source = driftSource(drift, driftConfig(), search);
    const [first, ...rest] = source.frames;
    const { stream, header, delta } = openRunStream(source, first);
    let run = applyDelta(runOf(header), delta);
    run = applyDelta(run, stream.push(rest.slice(0, 2)));
    const before = search.searches();
    run = stream.restyle(painted);
    expect(search.searches()).toBe(before);
    expect(closeOpen(run)).toEqual(
      compileRun({ ...source, config: painted, frames: source.frames.slice(0, 3) }, PLAIN),
    );
    let count = 3;
    for (const size of [1, 2, 2]) {
      const searched = search.searches();
      run = applyDelta(run, stream.push(source.frames.slice(count, count + size)));
      count += size;
      expect(search.searches()).toBe(searched + size);
      expect(closeOpen(run)).toEqual(
        compileRun({ ...source, config: painted, frames: source.frames.slice(0, count) }, PLAIN),
      );
    }
  });
});
