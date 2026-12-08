// The dump reader's unwrap (web/src/read/structure/normalize/unwrap.ts unwrapStep, R17): a periodic step moves by its minimum image,
// so a value that crosses a face carries a whole-cell image with it. Hand-written dumps, read by the page's reader, with
// the edge cases worked out here. The reader's general unwrap is covered by trajectory.test.ts.
import { beforeAll, describe, expect, it } from "vitest";
import { initStructureReader } from "@/read/structure/fastatoms";
import { readTrajectoryPlain } from "../support/trajectory-read";

const COORDS = 3;
const OPTIONS = { fileName: "traj.dump", configTypes: { "1": "Fe1", "2": "O1" } };

// A dump of hand-written frames: one row per atom (ids 1..n in file order), the cell 4 x 4 x 4 with no tilt.
function handDump(frames: number[][]): string {
  return frames
    .map((values, frame) => {
      const atoms = values.length / COORDS;
      const rows = Array.from({ length: atoms }, (_, atom) =>
        [atom + 1, 1, ...Array.from({ length: COORDS }, (_, axis) => String(values[atom * COORDS + axis]))].join(" "),
      ).join("\n");
      return (
        `ITEM: TIMESTEP\n${frame}\nITEM: NUMBER OF ATOMS\n${atoms}\n` +
        "ITEM: BOX BOUNDS xy xz yz pp pp pp\n0.0 4.0 0.0\n0.0 4.0 0.0\n0.0 4.0 0.0\n" +
        `ITEM: ATOMS id type xs ys zs\n${rows}\n`
      );
    })
    .join("");
}

async function unwrappedX(frames: number[][]): Promise<number[]> {
  return (await readTrajectoryPlain(handDump(frames), OPTIONS)).frames.map((frame) => frame.fractional[0]);
}

function expectClose(actual: number[], expected: number[]) {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((value, index) => {
    expect(Math.abs(value - expected[index])).toBeLessThanOrEqual(1e-6);
  });
}

beforeAll(async () => {
  await initStructureReader();
});

describe("dump unwrap", () => {
  it("a step of exactly half a cell is moved the way R17 says", async () => {
    // x goes 0.25 -> 0.75 -> 0.25. Step 1 is exactly +0.5: its minimum image is -0.5 (R17's [-0.5, 0.5)), so the atom is
    // unwrapped to 0.75 - 1 = -0.25. Step 2 is -0.5, whose minimum image is -0.5 again, so the image is kept: -0.25 - 0.5 = -0.75.
    const frames = [
      [0.25, 0.5, 0.5],
      [0.75, 0.5, 0.5],
      [0.25, 0.5, 0.5],
    ];
    expectClose(await unwrappedX(frames), [0.25, -0.25, -0.75]);
  });

  it("a single crossing shifts the image once and the steps after it are kept", async () => {
    // x crosses once, from 0.9 to 0.1 (step -0.8, minimum image +0.2, so the image moves by +1 at frame 1). The steps
    // after it are small, so the unwrapped value follows them.
    const frames = [
      [0.9, 0.5, 0.5],
      [0.1, 0.5, 0.5],
      [0.15, 0.5, 0.5],
      [0.2, 0.5, 0.5],
    ];
    expectClose(await unwrappedX(frames), [0.9, 1.1, 1.15, 1.2]);
  });
});
