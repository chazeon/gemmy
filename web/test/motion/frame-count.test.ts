// The streaming frame count (src/build/motion/frame-count.ts): the count a trajectory shows while its file is read. The numbers
// are worked out beside each case. The byte share runs ahead of the parsing, so the share alone would move; the bytes per
// frame do not.
import { describe, expect, it } from "vitest";
import { estimateFrameCount } from "@/build/motion/frame-count";

function estimate(arrived: number, consumed: number | null, fileSize: number, share: number): number {
  return estimateFrameCount({ arrived, consumed, fileSize, share });
}

describe("the streaming frame count", () => {
  it("is steady when the byte share runs ahead of the frames", () => {
    // A 1000-byte file of 10-byte frames. The read has taken 900 bytes (share 0.9), but the frames parsed so far end at
    // byte 500: 50 frames. Bytes per frame are 10, so the file holds 1000 / 10 = 100 frames. The share alone would say
    // 50 / 0.9, about 56.
    expect(estimate(50, 500, 1000, 0.9)).toBe(100);
  });

  it("gives the same count for the same bytes per frame later", () => {
    // 80 frames parsed, ending at byte 800: still 1000 / 10 = 100, with the share at 0.95.
    expect(estimate(80, 800, 1000, 0.95)).toBe(100);
  });

  it("is never below the frames here", () => {
    // Inconsistent numbers (the parsed bytes say 6 frames for a 100-byte file that already gave 30): the frames here
    // stand.
    expect(estimate(30, 500, 100, 1.0)).toBe(30);
  });

  it("uses the share of the file read for a gzip file", () => {
    // No byte count to compare with the file's size: 50 frames at a share of 0.5 give 100.
    expect(estimate(50, null, 1000, 0.5)).toBe(100);
  });

  it("gives no count when there are no frames", () => {
    expect(estimate(0, 0, 1000, 0.0)).toBe(0);
  });
});
